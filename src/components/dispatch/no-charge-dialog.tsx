"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BadgeX, Loader2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label, Textarea } from "@/components/ui/input";
import { setShipmentNoCharge } from "@/app/(app)/dieu-phoi/actions";

/**
 * Tick "Không tính tiền khách" (chuyến lỗi do GHA, SQL 9062): cước, phụ phí, dầu và phí thu khách về 0,
 * chi phí 3PL / tài xế / kho và phí chi hộ giữ nguyên. Bỏ tick: trả lại cước cũ.
 */
export function NoChargeButton({
  shipmentId,
  shipmentCode,
  on,
  reason,
  grouped,
  compact,
  onDone,
}: {
  shipmentId: string;
  shipmentCode: string;
  on: boolean;
  reason?: string | null;
  grouped?: boolean;
  compact?: boolean;
  /** Gọi sau khi lưu (mặc định tải lại trang) */
  onDone?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(reason ?? "");
  const [pending, start] = useTransition();
  const router = useRouter();
  const save = (next: boolean) =>
    start(async () => {
      const r = await setShipmentNoCharge({ shipmentId, on: next, reason: next ? text : undefined });
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.message);
      setOpen(false);
      if (onDone) onDone();
      else router.refresh();
    });
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={compact ? "h-7 px-2" : undefined}
        onClick={() => {
          setText(reason ?? "");
          setOpen(true);
        }}
        title={on ? "Chuyến đang không tính tiền khách: bấm để xem lý do hoặc tính tiền lại" : "Chuyến lỗi do GHA: không tính cước khách, vẫn trả 3PL"}
      >
        {on ? <Undo2 /> : <BadgeX />} {on ? "Tính tiền lại" : "Không tính tiền khách"}
      </Button>
      <Dialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{on ? `Tính tiền lại chuyến ${shipmentCode}` : `Không tính tiền khách: chuyến ${shipmentCode}`}</DialogTitle>
            <DialogDescription>
              {on
                ? "Bỏ đánh dấu: đơn giá, phụ phí, hỗ trợ dầu và phí thu khách trở lại như trước khi đánh dấu."
                : "Đơn giá, phụ phí, hỗ trợ dầu và phí thu khách (không phải chi hộ) của chuyến về 0. Chuyến vẫn hiện trên bảng kê với cước 0. Chi phí 3PL, bốc xếp, lương tài xế, kho và phí chi hộ giữ nguyên. Số cũ được lưu lại để tính tiền lại khi cần."}
              {grouped ? " Áp dụng cho cả các đơn ghép chung xe (cước tính theo mã chuyến)." : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor={`nc-${shipmentId}`}>Lý do không tính tiền</Label>
            <Textarea
              id={`nc-${shipmentId}`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={500}
              placeholder="VD: GHA giao trễ, khách không chịu cước"
              disabled={on}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Đóng
            </Button>
            {on ? (
              <Button onClick={() => save(false)} disabled={pending}>
                {pending ? <Loader2 className="animate-spin" /> : <Undo2 />} Tính tiền lại
              </Button>
            ) : (
              <Button variant="destructive" onClick={() => save(true)} disabled={pending || text.trim().length < 3}>
                {pending ? <Loader2 className="animate-spin" /> : <BadgeX />} Không tính tiền khách
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
