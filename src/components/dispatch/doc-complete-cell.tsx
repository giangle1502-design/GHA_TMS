"use client";
import { useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { setShipmentDocComplete } from "@/app/(app)/dieu-phoi/quick-edit-actions";
import type { ShipmentListRow } from "@/lib/shipments";

/**
 * Ô tick "Đủ chứng từ" ngay trên dòng Quản lý chuyến: tick là lưu (shipments.document_status = verified).
 * onSaved nhận trạng thái chứng từ và phiên bản mới của chuyến để cập nhật dòng, không phải chờ tải lại bảng.
 */
export function DocCompleteCell({
  r,
  editable,
  onSaved,
}: {
  r: ShipmentListRow;
  editable: boolean;
  onSaved: (row: Pick<ShipmentListRow, "id" | "document_status" | "version">) => void;
}) {
  // Giá trị đang lưu: hiện ngay khi tick, xong thì theo dữ liệu của dòng
  const [saving, setSaving] = useState<boolean | null>(null);
  const checked = saving ?? r.document_status === "verified";
  const can = editable && r.status !== "cancelled";

  async function save(value: boolean) {
    setSaving(value);
    try {
      const res = await setShipmentDocComplete({ shipmentId: r.id, value });
      if (!res.ok || !res.data) return void toast.error(`${r.shipment_code}: ${res.ok ? "Không lưu được" : res.error}`);
      onSaved(res.data);
      toast.success(`${r.shipment_code}: ${res.message}`);
    } catch {
      toast.error(`${r.shipment_code}: Không lưu được, kiểm tra mạng rồi tick lại.`);
    } finally {
      setSaving(null);
    }
  }

  return (
    <label className="flex h-7 items-center justify-center gap-1" title={can ? `Tick khi chuyến ${r.shipment_code} đã đủ chứng từ (lưu ngay)` : "Đủ chứng từ"}>
      <input
        type="checkbox"
        className="size-4 accent-primary"
        aria-label={`Đủ chứng từ chuyến ${r.shipment_code}`}
        checked={checked}
        disabled={!can || saving !== null}
        onChange={(e) => save(e.target.checked)}
      />
      {saving !== null ? <Loader2 className="size-3 animate-spin text-muted-foreground" /> : null}
    </label>
  );
}
