import Link from "next/link";
import { createClient } from "@/lib/supabase/server";

/**
 * Nhắc ở Điều phối: tuyến chưa có giá lương chuyến + ngày công tài xế chờ xác nhận.
 * Hai hàm đếm này nặng (quét chấm công 31 ngày của mọi tài xế) nên tải riêng trong <Suspense>,
 * bảng điều phối hiện ngay không phải chờ (LE 9/12/2026). Lỗi (CSDL chưa nâng cấp) thì bỏ qua.
 */
export async function DispatchReminders() {
  const supabase = await createClient();
  const [routeGapRes, attPendingRes] = await Promise.all([supabase.rpc("route_pay_gap_count"), supabase.rpc("attendance_pending_count")]);
  const routeGaps = routeGapRes.error ? 0 : Number(routeGapRes.data ?? 0);
  const attPending = attPendingRes.error ? 0 : Number(attPendingRes.data ?? 0);
  if (!routeGaps && !attPending) return null;
  return (
    <>
      {routeGaps > 0 ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          <span>
            <b>{routeGaps}</b> tuyến mới (có chuyến trong 30 ngày) chưa có giá lương chuyến riêng, đang lấy giá mặc định hoặc chưa có giá.
          </span>
          <Link href="/dieu-phoi/tuyen-chua-gia" className="font-medium text-primary hover:underline">
            Điền giá lương chuyến
          </Link>
        </div>
      ) : null}
      {attPending > 0 ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          <span>
            <b>{attPending}</b> ngày công tài xế chờ xác nhận: tài xế không có chuyến và không có đơn xin nghỉ.
          </span>
          <Link href="/cham-cong" className="font-medium text-primary hover:underline">
            Mở Chấm công tài xế để xác nhận
          </Link>
        </div>
      ) : null}
    </>
  );
}
