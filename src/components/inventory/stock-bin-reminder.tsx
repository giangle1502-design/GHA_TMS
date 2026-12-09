import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

export type NeedBinTrip = {
  shipment_id: string;
  shipment_code: string;
  kind: string;
  place_name: string | null;
  is_completed: boolean;
};

/** Nhắc chọn GHA1 / GHA2 cho chuyến có điểm nhận / điểm giao là bãi xe GHA (SQL 9043, LE 30/11/2026) */
export function StockBinReminder({ rows }: { rows: NeedBinTrip[] }) {
  if (!rows.length) return null;
  const done = rows.filter((r) => r.is_completed).length;
  const shown = rows.slice(0, 8);
  return (
    <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          <b>{rows.length.toLocaleString("en-US")}</b> chuyến có điểm nhận / điểm giao là bãi xe GHA chưa chọn <b>GHA1 hoặc GHA2</b>
          {done ? (
            <>
              {" "}
              (<b>{done.toLocaleString("en-US")}</b> chuyến đã hoàn thành, chưa cộng / trừ tồn kho)
            </>
          ) : null}
          . Mở chuyến, chọn ô Kho GHA.
        </span>
        <Link href="/kho?tab=chuyen" className="font-medium text-primary hover:underline">
          Xem ở Kho GHA
        </Link>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {shown.map((r) => (
          <Link key={r.shipment_id} href={`/chuyen-xe/${r.shipment_id}`} className="hover:underline" title={r.place_name ?? undefined}>
            <b>{r.shipment_code}</b> · {r.kind === "receipt" ? "Nhập" : "Xuất"}
            {r.is_completed ? " · đã xong" : ""}
          </Link>
        ))}
        {rows.length > shown.length ? <span>… và {(rows.length - shown.length).toLocaleString("en-US")} chuyến khác</span> : null}
      </div>
    </div>
  );
}

/** Chuyến qua bãi GHA chưa chọn vị trí (rỗng khi không có quyền lập phiếu kho hoặc CSDL chưa chạy 9043) */
export async function loadNeedBinTrips(supabase: SupabaseClient, canStock: boolean): Promise<NeedBinTrip[]> {
  if (!canStock) return [];
  const { data, error } = await supabase.rpc("stock_trips_needing_bin", { p_limit: 200 });
  if (error) return [];
  return (data ?? []) as NeedBinTrip[];
}

/**
 * Nhắc GHA1 / GHA2 tải riêng (đặt trong <Suspense>): bảng chính hiện ngay, dòng nhắc hiện sau khi CSDL trả lời,
 * không bắt cả trang chờ (LE 9/12/2026: app chậm hơn Khánh Hà).
 */
export async function StockBinReminderAsync({ canStock }: { canStock: boolean }) {
  if (!canStock) return null;
  const rows = await loadNeedBinTrips(await createClient(), canStock);
  return <StockBinReminder rows={rows} />;
}
