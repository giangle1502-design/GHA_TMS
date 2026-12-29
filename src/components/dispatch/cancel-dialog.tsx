"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Ban, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Label, Textarea } from "@/components/ui/input";
import { cancelShipment, deleteCancelledShipments, purgeShipments, purgeShipmentsPreview, restoreShipment, type PurgePreviewRow } from "@/app/(app)/dieu-phoi/actions";
import { SHIPMENT_STATUS } from "@/lib/status";

export function CancelDialog({ shipmentId, shipmentCode, compact }: { shipmentId: string; shipmentCode: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className={compact ? "h-7 px-2 text-destructive" : "text-destructive"}
        onClick={() => setOpen(true)}
        aria-label="Hủy chuyến"
        title="Hủy chuyến"
      >
        <Ban />
        {compact ? null : " Hủy chuyến"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Hủy chuyến {shipmentCode}</DialogTitle>
            <DialogDescription>Chuyến không bị xóa mà chuyển sang trạng thái Đã hủy, lý do được lưu vào lịch sử. Phân công hiện tại sẽ bị gỡ.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor={`cancel-${shipmentId}`}>Lý do hủy</Label>
            <Textarea id={`cancel-${shipmentId}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Đóng
            </Button>
            <Button
              variant="destructive"
              disabled={pending || reason.trim().length < 3}
              onClick={() =>
                start(async () => {
                  const r = await cancelShipment({ shipmentId, reason });
                  if (!r.ok) return void toast.error(r.error);
                  toast.success(r.message);
                  setOpen(false);
                  router.refresh();
                })
              }
            >
              {pending ? <Loader2 className="animate-spin" /> : null} Xác nhận hủy
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Khôi phục chuyến đã hủy về "Chưa phân công" */
export function RestoreShipmentButton({ shipmentId, shipmentCode, compact }: { shipmentId: string; shipmentCode: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <>
      <Button variant="outline" size="sm" className={compact ? "h-7 px-2" : undefined} onClick={() => setOpen(true)} title="Khôi phục chuyến đã hủy">
        <RotateCcw /> Khôi phục
      </Button>
      <Dialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Khôi phục chuyến {shipmentCode}</DialogTitle>
            <DialogDescription>
              Chuyến trở về trạng thái Chưa phân công (giữ nguyên giá, điểm nhận/giao). Đơn hàng đã hủy được mở lại. Nếu cont đã trở về Lập kế hoạch thì được lấy lại khỏi
              kế hoạch. Sau đó phân công lại xe, tài xế.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Đóng
            </Button>
            <Button
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await restoreShipment({ shipmentId });
                  if (!r.ok) return void toast.error(r.error);
                  toast.success(r.message);
                  setOpen(false);
                  router.refresh();
                })
              }
            >
              {pending ? <Loader2 className="animate-spin" /> : <RotateCcw />} Khôi phục
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Xóa vĩnh viễn chuyến đã hủy: một chuyến (compact, trên dòng) hoặc nhiều chuyến (nút trên đầu danh sách) */
export function DeleteCancelledButton({ ids, label, compact }: { ids: string[]; label: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  if (ids.length === 0) return null;
  return (
    <>
      <Button
        variant={compact ? "ghost" : "outline"}
        size="sm"
        className={compact ? "h-7 px-2 text-destructive" : "text-destructive"}
        onClick={() => {
          setConfirm("");
          setOpen(true);
        }}
        title={`Xóa vĩnh viễn ${label}`}
        aria-label={`Xóa vĩnh viễn ${label}`}
      >
        <Trash2 />
        {compact ? null : ` Xóa ${ids.length} chuyến đang lọc`}
      </Button>
      <Dialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Xóa vĩnh viễn {label}</DialogTitle>
            <DialogDescription>
              Chuyến bị xóa hẳn khỏi phần mềm, không khôi phục lại được. Đơn hàng không còn chuyến nào cũng bị xóa. Chuyến đã có chi phí tài xế, tạm ứng, thanh toán hoặc
              công nợ được giữ lại để đối chiếu. Nhật ký hệ thống vẫn lưu nội dung chuyến đã xóa.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor={`del-${ids[0]}`}>
              Gõ <b>XOA</b> để xác nhận
            </Label>
            <Input id={`del-${ids[0]}`} value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="XOA" autoComplete="off" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Đóng
            </Button>
            <Button
              variant="destructive"
              disabled={pending || confirm.trim().toUpperCase() !== "XOA"}
              onClick={() =>
                start(async () => {
                  const r = await deleteCancelledShipments({ ids, confirm });
                  if (!r.ok) return void toast.error(r.error);
                  const d = r.data!;
                  const kept = d.skipped.length
                    ? ` Giữ lại ${d.skipped.length} chuyến: ${d.skipped.slice(0, 5).map((x) => `${x.code} (${x.reason})`).join(", ")}${d.skipped.length > 5 ? "…" : ""}.`
                    : "";
                  (d.deleted ? toast.success : toast.warning)(`Đã xóa ${d.deleted} chuyến${d.orders_deleted ? `, ${d.orders_deleted} đơn hàng` : ""}.${kept}`, { duration: kept ? 10000 : 4000 });
                  setOpen(false);
                  router.refresh();
                })
              }
            >
              {pending ? <Loader2 className="animate-spin" /> : <Trash2 />} Xóa vĩnh viễn
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * Xóa hẳn chuyến tạo nhầm / trùng ở mọi trạng thái, kể cả đã hoàn thành (SQL 9062): xem trước chuyến nào xóa được,
 * nhập lý do + gõ XOA. Xóa kèm phí, chi phí 3PL, công nợ nhà xe chưa trả, phiếu kho tự động, chi phí tài xế chưa duyệt.
 * afterHref: trang chuyển tới sau khi xóa (trang chi tiết chuyến không còn).
 */
export function PurgeShipmentButton({ ids, label, compact, afterHref }: { ids: string[]; label: string; compact?: boolean; afterHref?: string }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<PurgePreviewRow[] | null>(null);
  const [loading, startLoad] = useTransition();
  const [pending, start] = useTransition();
  const router = useRouter();
  if (ids.length === 0) return null;
  const ok = (preview ?? []).filter((p) => !p.reason);
  const kept = (preview ?? []).filter((p) => p.reason);
  const statusLabel = (v: string) => SHIPMENT_STATUS.find((s) => s.value === v)?.label ?? v;
  return (
    <>
      <Button
        variant={compact ? "ghost" : "outline"}
        size="sm"
        className={compact ? "h-7 px-2 text-destructive" : "text-destructive"}
        onClick={() => {
          setConfirm("");
          setReason("");
          setPreview(null);
          setOpen(true);
          startLoad(async () => {
            const r = await purgeShipmentsPreview(ids);
            if (!r.ok) {
              toast.error(r.error);
              setOpen(false);
              return;
            }
            setPreview(r.data ?? []);
          });
        }}
        title={`Xóa hẳn ${label} (tạo nhầm / trùng)`}
        aria-label={`Xóa hẳn ${label}`}
      >
        <Trash2 />
        {compact ? null : " Xóa chuyến"}
      </Button>
      <Dialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Xóa hẳn {label}</DialogTitle>
            <DialogDescription>
              Dùng cho chuyến tạo nhầm hoặc trùng. Chuyến bị xóa khỏi phần mềm cùng phí thu khách, chi phí 3PL, công nợ nhà xe chưa trả, phiếu kho tự động,
              chi phí tài xế chưa duyệt và chứng từ. Đơn hàng không còn chuyến nào cũng bị xóa. Không khôi phục được, nhật ký hệ thống vẫn lưu nội dung đã xóa.
              Chuyến lỗi do GHA mà vẫn phải trả 3PL thì không xóa: dùng nút Không tính tiền khách.
            </DialogDescription>
          </DialogHeader>
          {loading || !preview ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Đang kiểm tra chuyến…
            </p>
          ) : (
            <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border p-2 text-sm">
              {preview.map((p) => (
                <div key={p.id} className={p.reason ? "text-destructive" : undefined}>
                  <b>{p.code}</b> ({statusLabel(p.status)}):{" "}
                  {p.reason
                    ? `giữ lại vì ${p.reason}`
                    : [
                        p.fees ? `${p.fees} dòng phí` : null,
                        p.carrier_costs ? `${p.carrier_costs} dòng chi phí 3PL` : null,
                        p.payables ? `${p.payables} công nợ nhà xe` : null,
                        p.expenses ? `${p.expenses} chi phí tài xế` : null,
                        p.stock ? `${p.stock} dòng phiếu kho` : null,
                      ]
                        .filter(Boolean)
                        .join(", ") || "xóa được"}
                </div>
              ))}
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`purge-r-${ids[0]}`}>Lý do xóa</Label>
            <Textarea id={`purge-r-${ids[0]}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="VD: tạo trùng với chuyến SHD-000123" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`purge-c-${ids[0]}`}>
              Gõ <b>XOA</b> để xác nhận
            </Label>
            <Input id={`purge-c-${ids[0]}`} value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="XOA" autoComplete="off" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Đóng
            </Button>
            <Button
              variant="destructive"
              disabled={pending || loading || !ok.length || reason.trim().length < 3 || confirm.trim().toUpperCase() !== "XOA"}
              onClick={() =>
                start(async () => {
                  const r = await purgeShipments({ ids: ok.map((p) => p.id), reason, confirm });
                  if (!r.ok) return void toast.error(r.error);
                  const d = r.data!;
                  const skipped = [...d.skipped, ...kept.map((k) => ({ code: k.code, reason: k.reason! }))];
                  const keptText = skipped.length
                    ? ` Giữ lại ${skipped.length} chuyến: ${skipped.slice(0, 5).map((x) => `${x.code} (${x.reason})`).join(", ")}${skipped.length > 5 ? "…" : ""}.`
                    : "";
                  (d.deleted ? toast.success : toast.warning)(`Đã xóa ${d.deleted} chuyến${d.orders_deleted ? `, ${d.orders_deleted} đơn hàng` : ""}.${keptText}`, {
                    duration: keptText ? 10000 : 4000,
                  });
                  setOpen(false);
                  if (d.deleted && afterHref) router.push(afterHref);
                  else router.refresh();
                })
              }
            >
              {pending ? <Loader2 className="animate-spin" /> : <Trash2 />} Xóa vĩnh viễn{ok.length > 1 ? ` ${ok.length} chuyến` : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
