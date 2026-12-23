// Phí hạ, phí nâng, phí cược và số hóa đơn từng phí hiện thành cột ở Quản lý chuyến (LE 23/12/2026).
// Dùng chung cho máy chủ và trình duyệt nên KHÔNG đặt "use client" / "server-only" ở đây.
import type { SupabaseClient } from "@supabase/supabase-js";

export type FeeKind = "ha" | "nang" | "cuoc";
export const FEE_KINDS: { kind: FeeKind; label: string; short: string }[] = [
  { kind: "ha", label: "Phí hạ", short: "hạ" },
  { kind: "nang", label: "Phí nâng", short: "nâng" },
  { kind: "cuoc", label: "Phí cược", short: "cược" },
];

/** Phí của một chuyến: typeId = loại phí của dòng; multi = nhiều dòng cùng loại (sửa ở khung Nhập cước) */
export type FeeCell = { typeId: string; amount: number; ref: string; multi?: boolean };
export type FeeCells = Partial<Record<FeeKind, FeeCell>>;
/** Loại phí dùng khi nhập phí mới cho chuyến chưa có */
export type FeeKindTypes = Partial<Record<FeeKind, string>>;

export type FeeTypeRow = { id: string; name: string; fee_kind: string | null; is_loading: boolean | null; is_active: boolean | null };
export type FeeLineRow = { shipment_id: string; fee_type_id: string | null; amount: number | string; ref_no: string | null };

/** Loại phí chi hộ thuộc cột nào; bỏ bốc xếp ("Phí nâng hạ") và phụ thu hạ rỗng xa / trái tuyến (tính vào cước) */
export function feeKindOf(t: Pick<FeeTypeRow, "name" | "fee_kind" | "is_loading">): FeeKind | null {
  if (t.fee_kind !== "pass_through" || t.is_loading) return null;
  const n = ` ${t.name.normalize("NFC").toLowerCase()} `;
  const ha = /\shạ\s/.test(n);
  const nang = /\snâng\s/.test(n);
  if (/\scược\s/.test(n)) return "cuoc";
  if (ha && nang) return null;
  if (nang) return "nang";
  return ha && !/\s(xa|trái tuyến)\s/.test(n) ? "ha" : null;
}

/** Loại phí để nhập mới của mỗi cột: loại đang dùng đầu tiên (danh sách đã xếp theo thứ tự danh mục) */
export function feeKindTypes(types: FeeTypeRow[]): FeeKindTypes {
  const out: FeeKindTypes = {};
  for (const t of types) {
    const k = feeKindOf(t);
    if (k && t.is_active !== false && !out[k]) out[k] = t.id;
  }
  return out;
}

/** Cộng các dòng phí theo chuyến và cột; số hóa đơn khác nhau thì nối bằng dấu phẩy */
export function buildFeeCells(types: FeeTypeRow[], lines: FeeLineRow[]): Map<string, FeeCells> {
  const kindOf = new Map(types.map((t) => [t.id, feeKindOf(t)]));
  const out = new Map<string, FeeCells>();
  for (const l of lines) {
    const kind = l.fee_type_id ? kindOf.get(l.fee_type_id) : null;
    if (!kind) continue;
    const cells = out.get(l.shipment_id) ?? {};
    const ref = l.ref_no?.trim() ?? "";
    const c = cells[kind];
    if (!c) cells[kind] = { typeId: l.fee_type_id!, amount: Number(l.amount) || 0, ref };
    else {
      c.amount += Number(l.amount) || 0;
      c.multi = true;
      if (ref && !c.ref.split(", ").includes(ref)) c.ref = [c.ref, ref].filter(Boolean).join(", ");
    }
    out.set(l.shipment_id, cells);
  }
  return out;
}

/** Đọc phí hạ / nâng / cược của các chuyến (theo lô 150 chuyến, chạy song song) */
export async function loadFeeCells(supabase: SupabaseClient, ids: string[]): Promise<{ types: FeeKindTypes; cells: Map<string, FeeCells> }> {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 150) chunks.push(ids.slice(i, i + 150));
  const [typeRes, ...lineRes] = await Promise.all([
    supabase.from("fee_types").select("id, name, fee_kind, is_loading, is_active").order("sort_order").order("name"),
    ...chunks.map((c) => supabase.from("shipment_fees").select("shipment_id, fee_type_id, amount, ref_no").in("shipment_id", c).order("line_no")),
  ]);
  if (typeRes.error) throw typeRes.error;
  const lines: FeeLineRow[] = [];
  for (const r of lineRes) {
    if (r.error) throw r.error;
    lines.push(...((r.data ?? []) as FeeLineRow[]));
  }
  const types = (typeRes.data ?? []) as FeeTypeRow[];
  return { types: feeKindTypes(types), cells: buildFeeCells(types, lines) };
}
