"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRightLeft, Ban, Loader2, RotateCcw, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ReportGrid, type ReportColumn } from "@/components/grid/report-grid";
import { parseNumberVN } from "@/lib/entities/record";
import type { TableViewConfig } from "@/lib/entities/types";
import type { PendingSurcharge } from "@/lib/carrier-surcharge";
import { formatDate, formatNumber, formatVND } from "@/lib/format";
import { setPassCarrierSkip } from "../chi-ho-cho-chuyen/actions";
import { addCarrierSurcharges } from "./actions";

const keyOf = (r: PendingSurcharge) => `${r.shipmentId}|${r.feeTypeId}`;

/**
 * Phụ thu thu khách (vé cảng SP-ITC / VICT, hạ rỗng xa + BOT, neo) chưa có trong chi phí trả nhà xe:
 * chuyển sang chi phí 3PL ngay tại bảng kê (sửa được số tiền), hoặc bỏ qua nếu nhà xe không được trả khoản này.
 */
export function CarrierSurchargeWarning({ items, carrierName, view, canEdit }: { items: PendingSurcharge[]; carrierName: string; view: TableViewConfig | null; canEdit: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [amounts, setAmounts] = useState<Record<string, string>>({});

  const waiting = items.filter((r) => !r.skipped);
  const picked = items.filter((r) => sel.has(keyOf(r)));
  const amountOf = (r: PendingSurcharge) => {
    const t = amounts[keyOf(r)];
    return t === undefined ? r.amount : parseNumberVN(t, true);
  };
  const total = picked.reduce((a, r) => a + (amountOf(r) || 0), 0);
  const toggle = (r: PendingSurcharge) =>
    setSel((s) => {
      const n = new Set(s);
      if (!n.delete(keyOf(r))) n.add(keyOf(r));
      return n;
    });

  const openDialog = () => {
    // Chọn sẵn phụ thu vé cảng; hạ rỗng xa, neo thì người dùng tự tích (giá trả nhà xe có thể khác)
    setSel(new Set(waiting.filter((r) => r.isTicket).map(keyOf)));
    setAmounts({});
    setOpen(true);
  };
  const finish = () => {
    setSel(new Set());
    router.refresh();
  };

  const transfer = () =>
    start(async () => {
      const bad = picked.find((r) => !((amountOf(r) ?? 0) > 0));
      if (bad) return void toast.error(`Số tiền chuyến ${bad.code} không hợp lệ.`);
      const r = await addCarrierSurcharges(picked.map((x) => ({ shipmentId: x.shipmentId, feeTypeId: x.feeTypeId, amount: amountOf(x)! })));
      if (!r.ok) return void toast.error(r.error);
      const d = r.data!;
      if (d.count) toast.success(`Đã chuyển ${formatNumber(d.count)} khoản phụ thu sang ${carrierName}, tổng ${formatVND(d.total)}.`);
      else if (!d.errors.length) toast.info("Không có khoản mới: nhà xe đã có các phụ thu này.");
      if (d.errors.length) toast.error(`${d.errors.length} chuyến không chuyển được: ${d.errors.slice(0, 3).join("; ")}${d.errors.length > 3 ? "…" : ""}`, { duration: 12000 });
      if (!d.errors.length) setOpen(false);
      finish();
    });

  const skip = (list: PendingSurcharge[], on: boolean) =>
    start(async () => {
      const r = await setPassCarrierSkip({ items: list.map((x) => ({ shipmentId: x.shipmentId, feeTypeId: x.feeTypeId })), skip: on, reason: on ? "Phụ thu không trả 3PL" : undefined });
      if (!r.ok) return void toast.error(r.error);
      toast.success(on ? `Đã bỏ qua ${formatNumber(list.length)} khoản (không trả nhà xe).` : `Đã khôi phục ${formatNumber(list.length)} khoản.`);
      finish();
    });

  const columns = useMemo<ReportColumn<PendingSurcharge>[]>(
    () => [
      {
        key: "pick",
        label: "Chọn",
        width: 60,
        value: () => "",
        render: (r) => <input type="checkbox" className="size-4 accent-primary" aria-label={`Chọn ${r.code} ${r.feeName}`} checked={sel.has(keyOf(r))} disabled={!canEdit} onChange={() => toggle(r)} />,
      },
      { key: "pickup_at", label: "Ngày", width: 100, kind: "date", value: (r) => r.pickupAt, render: (r) => formatDate(r.pickupAt) },
      { key: "code", label: "Mã chuyến", width: 120, value: (r) => r.code },
      { key: "fee", label: "Phụ thu", width: 190, value: (r) => r.feeName },
      { key: "amount", label: "Thu khách", width: 110, align: "right", kind: "number", tone: "rev", value: (r) => r.amount, render: (r) => formatVND(r.amount) },
      {
        key: "pay",
        label: "Trả nhà xe",
        width: 130,
        align: "right",
        kind: "number",
        tone: "cost",
        value: (r) => amountOf(r),
        render: (r) => (
          <Input
            className="h-7 text-right tabular-nums"
            inputMode="numeric"
            aria-label={`Số tiền trả nhà xe chuyến ${r.code}`}
            disabled={!canEdit}
            value={amounts[keyOf(r)] ?? formatNumber(r.amount)}
            onChange={(e) => setAmounts((a) => ({ ...a, [keyOf(r)]: e.target.value }))}
          />
        ),
      },
      {
        key: "state",
        label: "Tình trạng",
        width: 130,
        value: (r) => (r.skipped ? "Không trả 3PL" : "Chưa chuyển"),
        render: (r) => <Badge variant={r.skipped ? "muted" : "warning"}>{r.skipped ? "Không trả 3PL" : "Chưa chuyển"}</Badge>,
      },
      { key: "route", label: "Tuyến đường", width: 320, value: (r) => r.route },
      { key: "plate", label: "Số xe", width: 110, value: (r) => r.plate },
      { key: "container", label: "Số cont", width: 120, value: (r) => r.container },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sel, amounts, canEdit],
  );

  return (
    <>
      {waiting.length ? (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <TriangleAlert className="size-4 shrink-0" />
          <span>
            <b>{formatNumber(waiting.length)} khoản phụ thu</b> (vé cảng, hạ rỗng xa, neo) đã thu khách, tổng {formatVND(waiting.reduce((a, r) => a + r.amount, 0))}, chưa tính trả {carrierName} nên chưa có trong bảng kê.
          </span>
          <Button size="sm" variant="outline" onClick={openDialog}>
            <ArrowRightLeft /> {canEdit ? "Xem và chuyển sang 3PL" : "Xem"}
          </Button>
        </div>
      ) : (
        <button type="button" className="mb-2 block text-sm text-muted-foreground underline" onClick={openDialog}>
          {formatNumber(items.length)} khoản phụ thu đã đánh dấu không trả nhà xe
        </button>
      )}
      <Dialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
        <DialogContent className="max-h-[94vh] w-[97vw] max-w-6xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Phụ thu chưa chuyển sang {carrierName}</DialogTitle>
            <DialogDescription>
              Chuyển xong, khoản phụ thu được cộng vào Cước vận chuyển trên bảng kê 3PL, ghi ở cột Lý do và cộng vào công nợ phải trả nhà xe. Sửa ô Trả nhà xe nếu số trả khác số thu khách. Nếu đơn giá 3PL đã gồm vé thì bấm Bỏ qua.
            </DialogDescription>
          </DialogHeader>
          <ReportGrid
            tableKey="carrier_surcharge_queue"
            rows={items}
            columns={columns}
            view={view}
            getRowId={keyOf}
            defaultPinned={["pick"]}
            emptyText="Không còn phụ thu nào chưa chuyển."
            toolbar={
              canEdit ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" className="h-8" disabled={pending} onClick={() => setSel(picked.length === items.length ? new Set() : new Set(items.map(keyOf)))}>
                    {picked.length === items.length && items.length ? "Bỏ chọn" : `Chọn tất cả (${formatNumber(items.length)})`}
                  </Button>
                  <Button size="sm" className="h-8" disabled={pending || !picked.length} onClick={transfer}>
                    {pending ? <Loader2 className="animate-spin" /> : <ArrowRightLeft />} Chuyển 3PL {formatNumber(picked.length)} khoản · {formatVND(total)}
                  </Button>
                  {picked.some((r) => !r.skipped) ? (
                    <Button size="sm" variant="outline" className="h-8" disabled={pending} onClick={() => skip(picked.filter((r) => !r.skipped), true)}>
                      <Ban /> Bỏ qua (không trả nhà xe)
                    </Button>
                  ) : null}
                  {picked.some((r) => r.skipped) ? (
                    <Button size="sm" variant="outline" className="h-8" disabled={pending} onClick={() => skip(picked.filter((r) => r.skipped), false)}>
                      <RotateCcw /> Khôi phục
                    </Button>
                  ) : null}
                </div>
              ) : null
            }
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
