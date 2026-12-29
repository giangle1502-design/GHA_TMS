"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCheck, Loader2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatDate, formatVND, todayVN } from "@/lib/format";
import {
  listUnpaidPurchaseInvoices,
  setInvoicesPaid,
  type UnpaidInvoice,
} from "@/app/(app)/so-hoa-don/actions";
import type { RowActionProps } from "@/components/finance/row-actions";

/** Nút trên từng dòng Sổ hóa đơn: Đã thanh toán (chọn ngày) / Hủy thanh toán */
export function InvoicePaidRowAction({ row, onDone }: RowActionProps) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(todayVN());
  const [pending, start] = useTransition();
  const id = String(row.id ?? "");
  const paid = row.payment_status === "paid";

  function run(isPaid: boolean) {
    if (!isPaid && !window.confirm("Chuyển hóa đơn về Chưa thanh toán?"))
      return;
    start(async () => {
      const r = await setInvoicesPaid({
        ids: [id],
        paid: isPaid,
        date: isPaid ? date : undefined,
      });
      if (!r.ok) return void toast.error(r.error);
      if (!r.data?.count)
        return void toast.error(
          "Không cập nhật được hóa đơn (không có quyền?).",
        );
      toast.success(
        isPaid
          ? `Đã thanh toán ngày ${formatDate(date)}.`
          : "Đã chuyển về Chưa thanh toán.",
      );
      setOpen(false);
      onDone();
    });
  }

  if (paid) {
    return (
      <Button
        size="sm"
        variant="ghost"
        className="h-7 px-2 text-xs"
        onClick={() => run(false)}
        disabled={pending}
        title="Hủy thanh toán (về Chưa thanh toán)"
      >
        {pending ? (
          <Loader2 className="animate-spin" />
        ) : (
          <Undo2 className="size-3.5" />
        )}{" "}
        Hủy TT
      </Button>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 px-2 text-xs">
          <CheckCheck className="size-3.5" /> Đã thanh toán
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 space-y-2">
        <div className="space-y-1">
          <Label htmlFor={`paid-${id}`}>Ngày thanh toán</Label>
          <Input
            id={`paid-${id}`}
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        <Button
          size="sm"
          className="w-full"
          onClick={() => run(true)}
          disabled={pending || !date}
        >
          {pending ? <Loader2 className="animate-spin" /> : <CheckCheck />} Xác
          nhận đã thanh toán
        </Button>
      </PopoverContent>
    </Popover>
  );
}

const fold = (v: string) =>
  v
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();

/** Tick nhiều hóa đơn mua vào chưa thanh toán (VD: cả tháng của một nhà xe 3PL) → Đã thanh toán cùng một ngày */
export function BulkInvoicePaidDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<UnpaidInvoice[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [date, setDate] = useState(todayVN());
  const [pending, start] = useTransition();

  function openDialog() {
    setOpen(true);
    setRows(null);
    setPicked(new Set());
    setQ("");
    setDate(todayVN());
    start(async () => {
      const r = await listUnpaidPurchaseInvoices();
      if (!r.ok) return void toast.error(r.error);
      setRows(r.data ?? []);
    });
  }
  const shown = useMemo(() => {
    const t = fold(q.trim());
    const all = rows ?? [];
    return t
      ? all.filter((r) =>
          fold(
            `${r.partner_name ?? ""} ${r.invoice_symbol ?? ""} ${r.invoice_no ?? ""} ${r.description ?? ""}`,
          ).includes(t),
        )
      : all;
  }, [rows, q]);
  const pickedTotal = (rows ?? [])
    .filter((r) => picked.has(r.id))
    .reduce((a, r) => a + r.total_amount, 0);
  const allShownPicked =
    shown.length > 0 && shown.every((r) => picked.has(r.id));
  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const toggleAll = () =>
    setPicked((s) => {
      const n = new Set(s);
      for (const r of shown) {
        if (allShownPicked) n.delete(r.id);
        else n.add(r.id);
      }
      return n;
    });

  function save() {
    start(async () => {
      const r = await setInvoicesPaid({ ids: [...picked], paid: true, date });
      if (!r.ok) return void toast.error(r.error);
      toast.success(
        `Đã thanh toán ${r.data?.count ?? 0} hóa đơn, ngày ${formatDate(date)}.`,
      );
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <Button variant="outline" onClick={openDialog}>
        <CheckCheck /> Đã thanh toán nhiều hóa đơn
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Đã thanh toán hóa đơn mua vào</DialogTitle>
            <DialogDescription>
              Tick các hóa đơn mua vào đã trả tiền (VD: các hóa đơn của một nhà
              xe 3PL), chọn ngày thanh toán rồi bấm Xác nhận. Hủy từng hóa đơn
              bằng nút Hủy TT trên dòng.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap items-end gap-3">
            <Input
              aria-label="Tìm hóa đơn"
              className="h-8 max-w-72"
              placeholder="Tìm nhà cung cấp, số HĐ, diễn giải…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <div className="space-y-1">
              <Label htmlFor="bulk-paid-date">Ngày thanh toán</Label>
              <Input
                id="bulk-paid-date"
                type="date"
                className="h-8"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
          </div>
          <div className="max-h-[55vh] overflow-auto rounded-md border">
            {rows === null ? (
              <div className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Đang tải…
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-[var(--grid-head,#eef4fb)] text-left font-semibold">
                  <tr className="[&>th]:px-2 [&>th]:py-1.5">
                    <th className="w-8">
                      <input
                        type="checkbox"
                        aria-label="Chọn tất cả"
                        checked={allShownPicked}
                        onChange={toggleAll}
                      />
                    </th>
                    <th>Nhà cung cấp</th>
                    <th>Ngày HĐ</th>
                    <th>Ký hiệu / Số HĐ</th>
                    <th>Diễn giải</th>
                    <th className="text-right">Tổng tiền</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr
                      key={r.id}
                      className="cursor-pointer border-t hover:bg-muted/50 [&>td]:px-2 [&>td]:py-1"
                      onClick={() => toggle(r.id)}
                    >
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Chọn ${r.invoice_no ?? ""}`}
                          checked={picked.has(r.id)}
                          onChange={() => toggle(r.id)}
                          onClick={(e) => e.stopPropagation()}
                        />
                      </td>
                      <td>{r.partner_name}</td>
                      <td>{formatDate(r.invoice_date)}</td>
                      <td>
                        {[r.invoice_symbol, r.invoice_no]
                          .filter(Boolean)
                          .join(" / ")}
                      </td>
                      <td className="max-w-[280px] truncate">
                        {r.description}
                      </td>
                      <td className="text-right tabular-nums">
                        {formatVND(r.total_amount)}
                      </td>
                    </tr>
                  ))}
                  {!shown.length ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-2 py-6 text-center text-muted-foreground"
                      >
                        Không có hóa đơn mua vào nào chưa thanh toán.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            )}
          </div>
          <DialogFooter className="items-center gap-3">
            <span className="mr-auto text-sm">
              Đã chọn <b>{picked.size}</b> hóa đơn ·{" "}
              <b className="tabular-nums">{formatVND(pickedTotal)}</b>
            </span>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Đóng
            </Button>
            <Button onClick={save} disabled={pending || !picked.size || !date}>
              {pending ? <Loader2 className="animate-spin" /> : <CheckCheck />}{" "}
              Xác nhận đã thanh toán
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
