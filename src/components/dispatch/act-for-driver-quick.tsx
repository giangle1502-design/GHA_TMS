"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Flag, Loader2, Play, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { actForDriver } from "@/app/(app)/dieu-phoi/actions";
import { stockTargetOptions, type StockTargetOptions } from "@/lib/inventory/actions";
import { CompleteTripDialog } from "./complete-trip-dialog";

/**
 * Nút làm thay tài xế ngay trên dòng Điều phối: Nhận thay → Bắt đầu chạy → Hoàn thành.
 * Hoàn thành mở hộp nhập kết quả giao, chứng từ ngay tại Điều phối (không chuyển sang trang chuyến).
 */
export function ActForDriverQuick({
  shipmentId,
  code,
  status,
  outsourced = false,
  canUpload = true,
}: {
  shipmentId: string;
  code: string;
  status: string;
  /** Chuyến 3PL: không hỏi chi phí tài xế */
  outsourced?: boolean;
  /** Được tải ảnh, chứng từ giao hàng */
  canUpload?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  // Kho GHA của chuyến chỉ đọc khi bấm Hoàn thành (bảng nhiều dòng không tải gì trước)
  const [completing, setCompleting] = useState<{ stock: StockTargetOptions | null } | null>(null);
  const run = (step: "accept" | "start") =>
    start(async () => {
      const r = await actForDriver({ shipmentId, step });
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.message);
      router.refresh();
    });
  const openComplete = () =>
    start(async () => {
      const r = await stockTargetOptions({ shipmentId });
      setCompleting({ stock: r.ok ? (r.data ?? null) : null });
    });

  if (status === "assigned")
    return (
      <Button variant="ghost" size="sm" className="h-7 px-2" disabled={pending} title={`Nhận đơn thay tài xế chuyến ${code}`} onClick={() => run("accept")}>
        {pending ? <Loader2 className="animate-spin" /> : <UserCheck />} Nhận thay
      </Button>
    );
  if (status === "accepted")
    return (
      <Button variant="ghost" size="sm" className="h-7 px-2" disabled={pending} title={`Bắt đầu chạy thay tài xế chuyến ${code}`} onClick={() => run("start")}>
        {pending ? <Loader2 className="animate-spin" /> : <Play />} Bắt đầu chạy
      </Button>
    );
  if (status === "in_transit")
    return (
      <>
        <Button variant="ghost" size="sm" className="h-7 px-2" disabled={pending} title={`Hoàn thành chuyến ${code} thay tài xế ngay tại đây (nhập kết quả giao, chứng từ)`} onClick={openComplete}>
          {pending ? <Loader2 className="animate-spin" /> : <Flag />} Hoàn thành
        </Button>
        {completing ? (
          <CompleteTripDialog
            shipmentId={shipmentId}
            code={code}
            outsourced={outsourced}
            canUpload={canUpload}
            stock={completing.stock}
            onClose={(done) => {
              setCompleting(null);
              if (done) router.refresh();
            }}
          />
        ) : null}
      </>
    );
  return null;
}
