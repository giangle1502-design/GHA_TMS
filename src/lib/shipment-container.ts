import type { createClient } from "@/lib/supabase/server";
import type { ShipmentListRow } from "@/lib/shipments";
import { attachDriverPay } from "@/lib/driver-pay";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * Gắn Số cont (shipments.container_no) vào các dòng chuyến đang xem, để hiện và sửa nhanh trên bảng
 * Điều phối / Quản lý chuyến. View shipment_list chưa có cột này nên đọc thẳng bảng shipments (theo lô).
 * Lỗi thì bỏ qua, bảng vẫn hiện bình thường (ô Số cont để trống).
 */
export async function attachContainerNo<T extends ShipmentListRow>(supabase: Supabase, rows: T[]): Promise<T[]> {
  if (!rows.length) return rows;
  const ids = [...new Set(rows.map((r) => r.id))];
  type Extra = { container_no: string | null; container_order_no?: string | null; requires_loading?: boolean; requires_pass_through?: boolean };
  const m = new Map<string, Extra>();
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 150) chunks.push(ids.slice(i, i + 150));
  // Kèm tick "Có chi phí bốc xếp", "Có chi hộ" để tick ngay trên dòng; CSDL chưa có cột (chưa chạy 9033/9034) thì chỉ đọc số cont
  const read = (cols: string) => Promise.all(chunks.map((c) => supabase.from("shipments").select(cols).in("id", c)));
  // Lệnh lấy cont: cột của SQL 9069
  let results = await read("id, container_no, container_order_no, requires_loading, requires_pass_through");
  if (results.some((x) => x.error)) results = await read("id, container_no, requires_loading, requires_pass_through");
  if (results.some((x) => x.error)) results = await read("id, container_no");
  for (const { data, error } of results) {
    if (error) return rows;
    for (const s of (data ?? []) as unknown as (Extra & { id: string })[]) {
      const { id, ...rest } = s;
      m.set(id, { ...rest, container_no: rest.container_no ?? null });
    }
  }
  return rows.map((r) => (m.has(r.id) ? { ...r, ...m.get(r.id) } : r));
}

/** Chuẩn hóa số cont người dùng gõ: bỏ khoảng trắng, dấu gạch, chấm; viết hoa */
export function normalizeContainerNo(v: string) {
  return v.toUpperCase().replace(/[\s\-._/]/g, "");
}

/**
 * Gắn cùng lúc lương chuyến tài xế và Số cont (hai truy vấn chạy song song thay vì nối tiếp).
 * Cả hai hàm giữ nguyên thứ tự và số dòng nên ghép theo vị trí.
 */
export async function attachPayAndContainer<T extends ShipmentListRow>(supabase: Supabase, rows: T[]): Promise<T[]> {
  if (!rows.length) return rows;
  const [paid, withCont] = await Promise.all([attachDriverPay(supabase, rows), attachContainerNo(supabase, rows)]);
  return paid.map((r, i) => {
    const c = withCont[i];
    return c && c.id === r.id && "container_no" in c
      ? { ...r, container_no: c.container_no, container_order_no: c.container_order_no, requires_loading: c.requires_loading, requires_pass_through: c.requires_pass_through }
      : r;
  });
}
