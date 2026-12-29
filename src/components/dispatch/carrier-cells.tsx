"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { RefPickCell } from "@/components/shipments/quick-cells";
import { setShipment3plDriver, setShipmentCarrier3pl } from "@/app/(app)/dieu-phoi/actions";
import { ASSIGNABLE_STATUSES } from "@/lib/status";
import type { ShipmentListRow } from "@/lib/shipments";
import { cn } from "@/lib/utils";

/**
 * Ô Nhà xe 3PL trên dòng Điều phối: bấm để chọn nhà xe trong danh mục Nhà cung cấp.
 * Chưa có xe: chỉ lưu nhà xe, số xe gõ sau ở ô Số xe. Đang có số xe / tài xế 3PL: giữ lại, chuyển sang nhà xe mới.
 */
export function Carrier3plCell({ r, editable }: { r: ShipmentListRow; editable: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const display = r.carrier_name ? (
    <span className="font-medium text-violet-700 dark:text-violet-300">{r.carrier_name}</span>
  ) : (
    <span className="text-xs text-muted-foreground">Chọn 3PL</span>
  );
  const can = editable && ASSIGNABLE_STATUSES.includes(r.status);
  if (!can) return r.carrier_name ? <div className="truncate font-medium text-violet-700 dark:text-violet-300" title={r.carrier_name}>{r.carrier_name}</div> : null;
  return (
    <RefPickCell
      refKey="suppliers"
      value={r.carrier_supplier_id ?? ""}
      display={display}
      editable
      pending={pending}
      title={`Bấm để chọn nhà xe 3PL cho chuyến ${r.shipment_code}`}
      hint="Chọn nhà xe trước, số xe và tài xế 3PL gõ sau ở ô Xe / Tài xế. Chuyến đang chạy xe công ty sẽ được gỡ xe, tài xế nội bộ."
      onPick={(id, label) => {
        if (!id) return;
        if (r.vehicle_id && !r.carrier_supplier_id && !window.confirm(`Chuyến ${r.shipment_code} đang giao xe ${r.plate_number ?? ""} của công ty. Giao cho 3PL ${label} sẽ gỡ xe, tài xế nội bộ. Tiếp tục?`)) return;
        start(async () => {
          const res = await setShipmentCarrier3pl({ shipmentId: r.id, supplierId: id });
          if (!res.ok) return void toast.error(`${r.shipment_code}: ${res.error}`);
          toast.success(`${r.shipment_code}: đã chọn 3PL ${label}. Gõ số xe ở ô Xe / Tài xế.`);
          router.refresh();
        });
      }}
    />
  );
}

/** Ô tên tài xế 3PL: bấm để gõ tên tài xế nhà xe 3PL cấp, Enter để lưu (giữ nhà xe, số xe) */
export function Driver3plCell({ r, editable, className }: { r: ShipmentListRow; editable: boolean; className?: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();
  const can = editable && Boolean(r.carrier_supplier_id) && ASSIGNABLE_STATUSES.includes(r.status);
  if (!can) return r.driver_name ? <div className={cn("truncate", className)}>{r.driver_name}</div> : null;
  const cur = r.driver_name ?? "";

  function save(text: string) {
    setEditing(false);
    const v = text.trim().replace(/\s+/g, " ");
    if (v === cur) return;
    start(async () => {
      const res = await setShipment3plDriver({ shipmentId: r.id, driverName: v });
      if (!res.ok) return void toast.error(`${r.shipment_code}: ${res.error}`);
      toast.success(`${r.shipment_code}: ${v ? `đã lưu tài xế 3PL ${v}` : "đã bỏ tên tài xế 3PL"}.`);
      router.refresh();
    });
  }

  if (editing)
    return (
      <input
        autoFocus
        aria-label={`Tên tài xế 3PL chuyến ${r.shipment_code}`}
        defaultValue={cur}
        maxLength={150}
        placeholder="Tên tài xế 3PL"
        className="h-7 w-full min-w-0 rounded border border-ring bg-background px-1.5 text-sm outline-none"
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key === "Escape") setEditing(false);
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        onBlur={(e) => save(e.currentTarget.value)}
      />
    );
  return (
    <button
      type="button"
      disabled={pending}
      title={`Bấm để gõ tên tài xế 3PL chuyến ${r.shipment_code}`}
      onClick={() => setEditing(true)}
      className={cn("flex h-6 w-full min-w-0 items-center rounded border border-dashed border-transparent px-1 text-left hover:border-muted-foreground/50 hover:bg-background", className)}
    >
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : <span className="truncate">{cur || <span className="opacity-70">Gõ tên tài xế 3PL</span>}</span>}
    </button>
  );
}
