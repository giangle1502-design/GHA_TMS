"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/input";
import { DeliveryPointFields } from "@/components/entities/delivery-point-fields";
import { ExtraPickupFields } from "@/components/entities/extra-pickup-fields";
import { ReferenceSelect } from "@/components/entities/reference-select";
import { updateShipmentRoute } from "@/app/(app)/dieu-phoi/actions";
import type { ShipmentListRow } from "@/lib/shipments";

type Point = { id: string; label: string };

/**
 * Bút chì ở ô Tuyến đường (Quản lý chuyến): sửa điểm nhận, điểm giao, mã giao hàng, điểm hạ rỗng trong một hộp.
 * Mỗi ô có nút thêm mới / sửa / xóa địa điểm tại chỗ. Xe ghép cùng tuyến: lưu cho mọi chuyến của dòng.
 */
export function RouteEditButton({ members, code }: { members: ShipmentListRow[]; code: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        title={`Sửa tuyến đường chuyến ${code}: điểm nhận, điểm giao, mã giao hàng, điểm hạ rỗng`}
        aria-label={`Sửa tuyến đường chuyến ${code}`}
        className="inline-flex size-5 items-center justify-center rounded align-text-bottom text-primary hover:bg-primary/10"
        onClick={() => setOpen(true)}
      >
        <Pencil className="size-3.5" />
      </button>
      {open ? <RouteEditDialog members={members} code={code} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function RouteEditDialog({ members, code, onClose }: { members: ShipmentListRow[]; code: string; onClose: () => void }) {
  const s = members[0];
  const router = useRouter();
  const [pending, start] = useTransition();
  const [pickup, setPickup] = useState<Point>({ id: s.pickup_location_id, label: s.pickup_name ?? "" });
  const [more, setMore] = useState<string[]>(s.extra_pickup_ids ?? []);
  const [delivery, setDelivery] = useState<Point>({ id: s.delivery_location_id, label: s.delivery_name ?? "" });
  const [emptyReturn, setEmptyReturn] = useState<Point>({ id: s.empty_return_location_id ?? "", label: s.empty_return_name ?? "" });
  const [offroute, setOffroute] = useState<Point>({ id: s.offroute_return_location_id ?? "", label: s.offroute_return_name ?? "" });

  function submit() {
    if (!pickup.id) return void toast.error("Chọn điểm nhận.");
    if (!delivery.id) return void toast.error("Chọn điểm giao.");
    const extra = more.filter(Boolean);
    // Chỉ gửi ô có đổi
    const changed = {
      ...(pickup.id !== s.pickup_location_id ? { pickupLocationId: pickup.id } : {}),
      ...(extra.join() !== (s.extra_pickup_ids ?? []).join() ? { extraPickupIds: extra } : {}),
      ...(delivery.id !== s.delivery_location_id ? { deliveryLocationId: delivery.id } : {}),
      ...(emptyReturn.id !== (s.empty_return_location_id ?? "") ? { emptyReturnLocationId: emptyReturn.id } : {}),
      ...(offroute.id !== (s.offroute_return_location_id ?? "") ? { offrouteReturnLocationId: offroute.id } : {}),
    };
    // Tên địa điểm có thể vừa sửa ngay trong ô chọn: vẫn tải lại bảng
    if (!Object.keys(changed).length) {
      router.refresh();
      return onClose();
    }
    start(async () => {
      const res = await updateShipmentRoute({ shipments: members.map((m) => ({ id: m.id, version: m.version })), ...changed });
      if (!res.ok) return void toast.error(`${code}: ${res.error}`);
      if (res.data?.note) toast.warning(`${code}: đã lưu tuyến đường. ${res.data.note}`, { duration: 10000 });
      else toast.success(`${code}: đã lưu tuyến đường.`);
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto whitespace-normal">
        <DialogHeader>
          <DialogTitle>Sửa tuyến đường {code}</DialogTitle>
          <DialogDescription>
            {members.length > 1 ? `Xe ghép: lưu cho cả ${members.length} chuyến. ` : ""}Bấm + để thêm địa điểm mới, bút chì để sửa địa điểm đang chọn. Đổi điểm nhận hoặc địa điểm giao thì hệ thống tìm lại bảng giá.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="re-pickup">Điểm nhận *</Label>
            <ReferenceSelect id="re-pickup" refKey="locations" value={pickup.id} initialLabel={pickup.label} onChange={(id, label) => setPickup({ id, label })} />
            <ExtraPickupFields idPrefix="re-pickup" value={more} onChange={setMore} />
          </div>
          <DeliveryPointFields
            idPrefix="re-delivery"
            customerId={s.customer_id ?? ""}
            value={delivery.id}
            initialLabel={delivery.label}
            onChange={(id, label) => setDelivery({ id, label })}
            label={<Label htmlFor="re-delivery">Điểm giao *</Label>}
            codeClassName="space-y-1.5"
            className="space-y-1.5"
          />
          <div className="space-y-1.5">
            <Label htmlFor="re-empty">Điểm hạ rỗng</Label>
            <ReferenceSelect id="re-empty" refKey="locations_depot" value={emptyReturn.id} initialLabel={emptyReturn.label} onChange={(id, label) => setEmptyReturn({ id, label })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="re-offroute">Hạ rỗng trái tuyến</Label>
            <ReferenceSelect id="re-offroute" refKey="locations_depot" value={offroute.id} initialLabel={offroute.label} onChange={(id, label) => setOffroute({ id, label })} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            Đóng
          </Button>
          <Button disabled={pending} onClick={submit}>
            {pending ? <Loader2 className="animate-spin" /> : null} Lưu tuyến đường
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
