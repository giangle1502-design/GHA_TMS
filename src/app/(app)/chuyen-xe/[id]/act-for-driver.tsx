"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Flag, Loader2, Play, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { actForDriver } from "@/app/(app)/dieu-phoi/actions";
import type { StockTargetOptions } from "@/lib/inventory/actions";
import { CompleteTripDialog } from "@/components/dispatch/complete-trip-dialog";

type Props = {
  shipmentId: string;
  code: string;
  status: string;
  driverName: string;
  outsourced: boolean;
  canUpload: boolean;
  /** Kho GHA của chuyến (người có quyền lập phiếu kho): hỏi GHA1 / GHA2 khi hoàn thành */
  stock?: StockTargetOptions | null;
};

/** Điều phối làm thay tài xế các bước trên điện thoại: nhận đơn → bắt đầu chạy → hoàn thành */
export function ActForDriver({ shipmentId, code, status, driverName, outsourced, canUpload, stock }: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);

  const quick = (step: "accept" | "start") =>
    start(async () => {
      const r = await actForDriver({ shipmentId, step });
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.message);
      router.refresh();
    });

  return (
    <div className="space-y-2 rounded-lg border border-dashed p-3">
      <p className="text-xs text-muted-foreground">
        Làm thay tài xế <b>{driverName}</b> khi tài xế không thao tác được trên điện thoại. Lịch sử sẽ ghi tên người làm thay.
      </p>
      {status === "assigned" ? (
        <Button size="sm" disabled={pending} onClick={() => quick("accept")}>
          {pending ? <Loader2 className="animate-spin" /> : <UserCheck />} Nhận đơn thay tài xế
        </Button>
      ) : status === "accepted" ? (
        <Button size="sm" disabled={pending} onClick={() => quick("start")}>
          {pending ? <Loader2 className="animate-spin" /> : <Play />} Bắt đầu chạy thay tài xế
        </Button>
      ) : status === "in_transit" ? (
        <Button size="sm" onClick={() => setOpen(true)}>
          <Flag /> Hoàn thành chuyến thay tài xế
        </Button>
      ) : null}
      {open ? (
        <CompleteTripDialog
          shipmentId={shipmentId}
          code={code}
          outsourced={outsourced}
          canUpload={canUpload}
          stock={stock ?? null}
          onClose={(done) => {
            setOpen(false);
            if (done) router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
