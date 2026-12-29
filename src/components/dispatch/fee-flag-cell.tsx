"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { setShipmentFeeFlag } from "@/app/(app)/dieu-phoi/quick-edit-actions";
import type { ShipmentListRow } from "@/lib/shipments";

/**
 * Ô tick "Có chi hộ" / "Có chi phí bốc xếp" ngay trên dòng Điều phối, Quản lý chuyến: tick là lưu vào chuyến,
 * không phải mở Sửa đơn. Chuyến có tick mà chưa nhập phí hiện ở trang Phí bốc xếp, chi hộ chưa nhập.
 */
export function FeeFlagCell({ r, flag, editable }: { r: ShipmentListRow; flag: "loading" | "pass_through"; editable: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const cur = Boolean(flag === "loading" ? r.requires_loading : r.requires_pass_through);
  // Hiện ngay khi tick, không chờ tải lại trang
  const [local, setLocal] = useState<{ base: boolean; value: boolean } | null>(null);
  const checked = local && local.base === cur ? local.value : cur;
  const label = flag === "loading" ? "Có chi phí bốc xếp" : "Có chi hộ";
  const can = editable && r.status !== "cancelled";

  return (
    <label className="flex h-7 items-center justify-center gap-1" title={can ? `Tick nếu chuyến ${r.shipment_code} ${label.toLowerCase()} (lưu ngay)` : label}>
      <input
        type="checkbox"
        className="size-4 accent-primary"
        aria-label={`${label} chuyến ${r.shipment_code}`}
        checked={checked}
        disabled={!can || pending}
        onChange={(e) => {
          const value = e.target.checked;
          setLocal({ base: cur, value });
          start(async () => {
            const res = await setShipmentFeeFlag({ shipmentId: r.id, flag, value });
            if (!res.ok) {
              setLocal(null);
              return void toast.error(`${r.shipment_code}: ${res.error}`);
            }
            toast.success(`${r.shipment_code}: ${res.message}`);
            router.refresh();
          });
        }}
      />
      {pending ? <Loader2 className="size-3 animate-spin text-muted-foreground" /> : null}
    </label>
  );
}
