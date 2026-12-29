import Link from "next/link";
import { Receipt, Truck } from "lucide-react";

/**
 * Hai tab lớn ở đầu app tài xế (LE 13/12/2026):
 *  1. Nhận đơn: chuyến chưa xong (chờ nhận / đang chạy)
 *  2. Chi hộ: các cont có tick "Có chi hộ" để nhập phí chi hộ (kèm số chuyến chưa nhập)
 */
export function DriverTopTabs({ active, chiHoMissing }: { active: "nhan" | "chi-ho"; chiHoMissing?: number | null }) {
  const base = "flex h-14 items-center justify-center gap-2 rounded-xl text-base font-semibold";
  return (
    <div data-driver-tabs className="grid grid-cols-2 gap-1.5 rounded-2xl bg-card p-1.5 shadow-xs print:hidden" role="tablist">
      <Link href="/tx" role="tab" aria-selected={active === "nhan"} className={`${base} ${active === "nhan" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>
        <Truck className="size-5" /> Nhận đơn
      </Link>
      <Link href="/tx/chi-ho" role="tab" aria-selected={active === "chi-ho"} className={`${base} ${active === "chi-ho" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>
        <Receipt className="size-5" /> Chi hộ
        {chiHoMissing ? (
          <span data-chi-ho-count className="rounded-full bg-amber-500 px-2 py-0.5 text-sm font-bold text-white">
            {chiHoMissing}
          </span>
        ) : null}
      </Link>
    </div>
  );
}
