// Danh mục lưu tạm trên máy cho các ô chọn (LE 28/12/2026). Dùng chung máy chủ + trình duyệt, không đặt "use client" / "server-only".
import type { EntityDef } from "./types";
import { rowLabel } from "./record";

/** Một dòng trong ô chọn. group: nhóm hiển thị (VD "Điểm giao của khách" đứng đầu) */
export type RefOption = { value: string; label: string; group?: string; /** Mã giao hàng của điểm giao (GHA 9070) */ code?: string };
/** Đưa các dòng có cột = giá trị lên đầu danh sách, gắn nhãn nhóm */
export type RefPrefer = { col: string; value: string; label: string; otherLabel: string };

/**
 * Danh mục ít đổi được tải cả danh sách một lần rồi tìm ngay trên trình duyệt.
 *   "may"  = ghi vào bộ nhớ của máy, tải lại trang vẫn còn
 *   "phien" = chỉ giữ trong lúc trang đang mở (có xe / nhà xe 3PL, khách hàng, số điện thoại: không ghi xuống máy)
 * Chuyến, cước, tồn kho KHÔNG được thêm vào đây.
 */
export const REF_LISTS: Record<string, "may" | "phien"> = {
  locations: "may",
  locations_depot: "may",
  delivery_places: "may",
  products: "may",
  vehicle_types: "may",
  vehicles_internal: "may",
  vehicles: "phien",
  vehicles_3pl: "phien",
  customers: "phien",
  suppliers: "phien",
  drivers: "phien",
  drivers_internal: "phien",
};

/** Danh mục lớn hơn mức này thì tìm ở máy chủ như cũ */
export const REF_LIST_MAX = 5000;

/** Cột "ưu tiên" kèm theo danh sách (điểm giao của khách hàng đang chọn) */
const PREFER_COL: Record<string, string> = { locations: "customer_id" };

export function preferColOf(entity: EntityDef): string | null {
  return PREFER_COL[entity.table] ?? null;
}

/** Các cột tải về cho danh sách, theo đúng thứ tự trong mỗi dòng */
export function refListColumns(entity: EntityDef): string[] {
  const p = preferColOf(entity);
  return [...new Set(["id", ...entity.labelCols, ...entity.search, ...(p ? [p] : []), ...(entity.optionalSearch ?? [])])];
}

export type RefList = { version: string; rows: (string | null)[][] };

/** Loại bỏ ký tự có nghĩa đặc biệt trong bộ lọc PostgREST */
export function sanitizeSearch(q: string): string {
  return q.replace(/[%,()*\\:"']/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

const norm = (s: string) => s.normalize("NFC").toLowerCase();

/** Tìm trong danh sách đã tải: cùng quy tắc với searchReferences ở máy chủ (chứa từ khóa ở một trong các cột tìm kiếm, tối đa 30 dòng) */
export function filterRefList(entity: EntityDef, list: RefList, term: string, prefer?: RefPrefer): RefOption[] {
  const cols = refListColumns(entity);
  const searchIdx = [...(entity.search.length ? entity.search : entity.labelCols), ...(entity.optionalSearch ?? [])].map((c) => cols.indexOf(c));
  const t = norm(sanitizeSearch(term));
  const preferIdx = prefer?.value && prefer.col === preferColOf(entity) ? cols.indexOf(prefer.col) : -1;
  const main: (string | null)[][] = [];
  const pref: (string | null)[][] = [];
  for (const r of list.rows) {
    if (t && !searchIdx.some((i) => r[i] && norm(r[i]!).includes(t))) continue;
    if (preferIdx >= 0 && r[preferIdx] === prefer!.value && pref.length < 50) pref.push(r);
    if (main.length < 30) main.push(r);
    else if (preferIdx < 0) break;
  }
  const codeIdx = cols.indexOf("delivery_code");
  const opt = (r: (string | null)[], group?: string): RefOption => ({
    value: r[0]!,
    label: rowLabel(entity, Object.fromEntries(cols.map((c, i) => [c, r[i]]))),
    ...(group ? { group } : {}),
    ...(codeIdx > 0 && entity.optionalSearch && r[codeIdx] ? { code: r[codeIdx]! } : {}),
  });
  const ids = new Set(pref.map((r) => r[0]));
  return [...pref.map((r) => opt(r, prefer!.label)), ...main.filter((r) => !ids.has(r[0])).map((r) => opt(r, pref.length ? prefer!.otherLabel : undefined))];
}
