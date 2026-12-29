"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCheck, Download, FilePlus2, ListPlus, Loader2, Plus, Printer, Save, Trash2, Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ReportGrid, type ReportColumn } from "@/components/grid/report-grid";
import type { TableViewConfig } from "@/lib/entities/types";
import { Button } from "@/components/ui/button";
import { Input, Label, NativeSelect, Textarea } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MoneyField } from "@/components/finance/create-dialogs";
import { PaymentFormSheet } from "@/components/payment-forms/payment-form-sheet";
import { formatDate, formatVND, todayVN } from "@/lib/format";
import { formFileName, formTotal, type PaymentFormData, type PaymentFormItem } from "@/lib/payment-request-form";
import { cn } from "@/lib/utils";
import {
  deletePaymentForm,
  listInvoicesForForm,
  listOverheadForForm,
  savePaymentForm,
  setPaymentFormPaid,
  type InvoicePick,
  type OverheadPick,
} from "./actions";
import type { ActionResult } from "@/lib/auth/action";

export type SavedForm = {
  id: string;
  code: string;
  form_type: "payment" | "advance";
  form_date: string;
  requester_name: string;
  content: string;
  amount: number;
  payment_method: "cash" | "transfer";
  payment_status: "paid" | "unpaid";
  paid_date: string;
  paid_note: string;
};

export type PaidInfo = { status: "paid" | "unpaid"; date: string; note: string };

const PAY_STATUS = { unpaid: "Chưa thanh toán", paid: "Đã thanh toán" } as const;

type Can = { create: boolean; update: boolean; delete: boolean; markPaid: boolean; pickOverhead: boolean };

export function PaymentFormEditor({
  initial,
  saved,
  paid: paidInitial,
  view,
  can,
}: {
  initial: PaymentFormData;
  saved: SavedForm[];
  paid: PaidInfo | null;
  view: TableViewConfig | null;
  can: Can;
}) {
  const router = useRouter();
  const [d, setD] = useState<PaymentFormData>(initial);
  const [pending, start] = useTransition();
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pickOpen, setPickOpen] = useState<null | "invoice" | "overhead">(null);
  const [paid, setPaid] = useState<PaidInfo>(paidInitial ?? { status: "unpaid", date: "", note: "" });
  const [payDate, setPayDate] = useState(() => paidInitial?.date || todayVN());
  const [payNote, setPayNote] = useState(paidInitial?.note ?? "");
  const [markItems, setMarkItems] = useState(true);
  const [statusFilter, setStatusFilter] = useState<"all" | "unpaid" | "paid">("all");
  const isPay = d.form_type === "payment";
  const total = formTotal(d);
  const set = <K extends keyof PaymentFormData>(k: K, v: PaymentFormData[K]) => setD((x) => ({ ...x, [k]: v }));
  const setItem = (i: number, patch: Partial<PaymentFormItem>) => setD((x) => ({ ...x, items: x.items.map((it, j) => (j === i ? { ...it, ...patch } : it)) }));
  const canSave = d.id ? can.update : can.create;

  function save() {
    start(async () => {
      const r = await savePaymentForm({ ...d, id: d.id || undefined });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(`Đã lưu phiếu ${r.data!.code}.`);
      setD((x) => ({ ...x, id: r.data!.id, code: r.data!.code }));
      router.replace(`/in-phieu?id=${r.data!.id}`, { scroll: false });
    });
  }
  function remove() {
    if (!d.id || !window.confirm(`Xóa phiếu ${d.code}?`)) return;
    start(async () => {
      const r = await deletePaymentForm(d.id!);
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.message ?? "Đã xóa.");
      router.replace("/in-phieu");
    });
  }
  function confirmPaid(isPaid: boolean) {
    if (!d.id) return;
    if (!isPaid && !window.confirm(`Chuyển phiếu ${d.code} về Chưa thanh toán?`)) return;
    start(async () => {
      const r = await setPaymentFormPaid({ id: d.id!, paid: isPaid, date: payDate, note: payNote, markItems });
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.message ?? "Đã lưu.");
      setPaid(isPaid ? { status: "paid", date: payDate, note: payNote.trim() } : { status: "unpaid", date: "", note: "" });
      router.refresh();
    });
  }

  async function downloadPdf() {
    const el = document.querySelector<HTMLElement>(".pf-sheet");
    if (!el) return;
    setPdfBusy(true);
    try {
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas-pro"), import("jspdf")]);
      const holder = document.createElement("div");
      holder.style.cssText = "position:fixed;left:-10000px;top:0;width:794px;background:#fff;";
      const copy = el.cloneNode(true) as HTMLElement;
      copy.classList.add("pf-a4");
      holder.appendChild(copy);
      document.body.appendChild(holder);
      let canvas: HTMLCanvasElement;
      try {
        canvas = await html2canvas(copy, { scale: 2, backgroundColor: "#ffffff", windowWidth: 1000 });
      } finally {
        holder.remove();
      }
      const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
      const margin = 12;
      const w = 210 - margin * 2;
      const h = (canvas.height * w) / canvas.width;
      const maxH = 297 - margin * 2;
      const scale = h > maxH ? maxH / h : 1;
      pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", margin + (w - w * scale) / 2, margin, w * scale, h * scale);
      pdf.save(formFileName(d));
    } catch (e) {
      console.error(e);
      toast.error("Không tạo được PDF. Hãy bấm In và chọn “Lưu dưới dạng PDF”.");
    } finally {
      setPdfBusy(false);
    }
  }

  const list = useMemo(() => (statusFilter === "all" ? saved : saved.filter((f) => f.payment_status === statusFilter)), [saved, statusFilter]);
  const unpaidTotal = useMemo(() => saved.filter((f) => f.payment_status === "unpaid").reduce((a, f) => a + f.amount, 0), [saved]);
  const columns = useMemo<ReportColumn<SavedForm>[]>(
    () => [
      {
        key: "code",
        label: "Số phiếu",
        width: 130,
        value: (f) => f.code,
        render: (f) => (
          <Link href={`/in-phieu?id=${f.id}`} className={cn("font-medium text-primary hover:underline", f.id === d.id && "underline")}>
            {f.code}
          </Link>
        ),
      },
      {
        key: "form_type",
        label: "Loại",
        width: 100,
        kind: "select",
        options: [
          { value: "payment", label: "Thanh toán" },
          { value: "advance", label: "Tạm ứng" },
        ],
        value: (f) => f.form_type,
        render: (f) => (f.form_type === "advance" ? "Tạm ứng" : "Thanh toán"),
      },
      { key: "form_date", label: "Ngày lập", width: 100, kind: "date", value: (f) => f.form_date, render: (f) => formatDate(f.form_date) },
      { key: "requester_name", label: "Người đề nghị", width: 160, value: (f) => f.requester_name },
      { key: "content", label: "Nội dung", width: 360, value: (f) => f.content },
      { key: "amount", label: "Số tiền", width: 130, align: "right", kind: "number", value: (f) => f.amount, render: (f) => formatVND(f.amount) },
      {
        key: "payment_method",
        label: "Hình thức",
        width: 110,
        kind: "select",
        options: [
          { value: "cash", label: "Tiền mặt" },
          { value: "transfer", label: "Chuyển khoản" },
        ],
        value: (f) => f.payment_method,
        render: (f) => (f.payment_method === "transfer" ? "Chuyển khoản" : "Tiền mặt"),
        defaultHidden: true,
      },
      {
        key: "payment_status",
        label: "Trạng thái",
        width: 130,
        kind: "select",
        options: Object.entries(PAY_STATUS).map(([value, label]) => ({ value, label })),
        value: (f) => f.payment_status,
        render: (f) => <Badge variant={f.payment_status === "paid" ? "success" : "warning"}>{PAY_STATUS[f.payment_status]}</Badge>,
      },
      { key: "paid_date", label: "Ngày thanh toán", width: 115, kind: "date", value: (f) => f.paid_date, render: (f) => (f.paid_date ? formatDate(f.paid_date) : "") },
      { key: "paid_note", label: "Ghi chú thanh toán", width: 200, value: (f) => f.paid_note },
    ],
    [d.id],
  );

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2 print:hidden">
        {can.create ? (
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/in-phieu?loai=payment">
                <FilePlus2 /> Phiếu mới: Đề nghị thanh toán
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/in-phieu?loai=advance">
                <FilePlus2 /> Phiếu mới: Đề nghị tạm ứng
              </Link>
            </Button>
          </>
        ) : null}
        <div className="flex-1" />
        {d.id && can.delete ? (
          <Button variant="outline" size="sm" onClick={remove} disabled={pending}>
            <Trash2 /> Xóa
          </Button>
        ) : null}
        {canSave ? (
          <Button size="sm" onClick={save} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : <Save />} {d.id ? "Lưu thay đổi" : "Lưu phiếu (cấp số)"}
          </Button>
        ) : null}
        <Button variant="outline" size="sm" onClick={() => window.print()}>
          <Printer /> In phiếu
        </Button>
        <Button variant="outline" size="sm" onClick={downloadPdf} disabled={pdfBusy}>
          {pdfBusy ? <Loader2 className="animate-spin" /> : <Download />} Tải PDF
        </Button>
      </div>

      <div className="grid gap-4 xl:grid-cols-[440px_minmax(0,1fr)]">
        <div className="space-y-3 rounded-lg border bg-card p-3 print:hidden">
          <div className="flex items-center justify-between gap-2">
            <div className="font-semibold">{isPay ? "Đề nghị thanh toán" : "Đề nghị tạm ứng"}</div>
            <div className="text-sm text-muted-foreground">{d.code ? `Số ${d.code}` : "Chưa lưu (số tự cấp khi lưu)"}</div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Ngày lập" id="pf-date">
              <Input id="pf-date" type="date" value={d.form_date} onChange={(e) => set("form_date", e.target.value)} />
            </F>
            <F label={isPay ? "Hình thức thanh toán" : "Hình thức nhận tiền"} id="pf-method">
              <NativeSelect id="pf-method" value={d.payment_method} onChange={(e) => set("payment_method", e.target.value as "cash" | "transfer")}>
                <option value="cash">Tiền mặt</option>
                <option value="transfer">Chuyển khoản</option>
              </NativeSelect>
            </F>
            <F label="Kính gửi" id="pf-to" wide>
              <Input id="pf-to" value={d.recipient} onChange={(e) => set("recipient", e.target.value)} />
            </F>
            <F label="Họ tên người đề nghị" id="pf-name">
              <Input id="pf-name" value={d.requester_name} onChange={(e) => set("requester_name", e.target.value)} />
            </F>
            <F label="Bộ phận (hoặc địa chỉ)" id="pf-dept">
              <Input id="pf-dept" value={d.department} onChange={(e) => set("department", e.target.value)} placeholder="VD: Ban Giám đốc" />
            </F>
            <F label={isPay ? "Nội dung thanh toán" : "Lý do tạm ứng"} id="pf-content" wide>
              <Textarea id="pf-content" rows={2} value={d.content} onChange={(e) => set("content", e.target.value)} placeholder={isPay ? "VD: Thanh toán tiền xăng đi lại tháng 11/2026" : "VD: Tạm ứng sửa xe 61K31295"} />
            </F>
            {d.payment_method === "transfer" ? (
              <>
                <F label="Số tài khoản" id="pf-acc">
                  <Input id="pf-acc" value={d.bank_account_no} onChange={(e) => set("bank_account_no", e.target.value)} />
                </F>
                <F label="Ngân hàng" id="pf-bank">
                  <Input id="pf-bank" value={d.bank_name} onChange={(e) => set("bank_name", e.target.value)} />
                </F>
                <F label="Chủ tài khoản" id="pf-holder" wide>
                  <Input id="pf-holder" value={d.account_holder} onChange={(e) => set("account_holder", e.target.value)} placeholder="Để trống = người đề nghị" />
                </F>
              </>
            ) : null}
          </div>

          {isPay ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label>Các khoản chi (để trống thì nhập tổng số tiền)</Label>
                <div className="flex gap-1">
                  {can.pickOverhead ? (
                    <>
                      <Button type="button" variant="outline" size="sm" onClick={() => setPickOpen("invoice")}>
                        <ListPlus /> Lấy từ hóa đơn mua vào
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={() => setPickOpen("overhead")}>
                        Chi phí ngoài chuyến
                      </Button>
                    </>
                  ) : null}
                  <Button type="button" variant="outline" size="sm" onClick={() => set("items", [...d.items, { content: "", invoice_no: "", invoice_date: "", amount: 0 }])}>
                    <Plus /> Thêm dòng
                  </Button>
                </div>
              </div>
              {d.items.map((it, i) => (
                <div key={i} className="grid grid-cols-[1fr_auto] gap-1 rounded-md border p-2">
                  <Input aria-label="Nội dung" value={it.content} placeholder="Nội dung chi" onChange={(e) => setItem(i, { content: e.target.value })} />
                  <Button type="button" variant="ghost" size="icon" aria-label="Bỏ dòng" onClick={() => set("items", d.items.filter((_, j) => j !== i))}>
                    <Trash2 />
                  </Button>
                  <div className="col-span-2 grid grid-cols-3 gap-1">
                    <Input aria-label="Số hóa đơn" value={it.invoice_no} placeholder="Số HĐ" onChange={(e) => setItem(i, { invoice_no: e.target.value })} />
                    <Input aria-label="Ngày hóa đơn" type="date" value={it.invoice_date} onChange={(e) => setItem(i, { invoice_date: e.target.value })} />
                    <MoneyField id={`pf-item-${i}`} value={it.amount || null} onChange={(v) => setItem(i, { amount: v ?? 0 })} />
                  </div>
                </div>
              ))}
              {d.items.length ? <div className="text-right text-sm font-semibold">Tổng: {formatVND(total)}</div> : null}
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            {!isPay || !d.items.length ? (
              <F label={isPay ? "Số tiền thanh toán" : "Số tiền tạm ứng"} id="pf-amount">
                <MoneyField id="pf-amount" value={d.amount || null} onChange={(v) => set("amount", v ?? 0)} />
              </F>
            ) : null}
            {isPay ? (
              <>
                <F label="Số đã tạm ứng (nếu có)" id="pf-adv" help="Có thì phiếu ghi số còn phải thanh toán / phải hoàn lại.">
                  <MoneyField id="pf-adv" value={d.advance_amount || null} onChange={(v) => set("advance_amount", v ?? 0)} />
                </F>
                <F label="Số chứng từ gốc kèm theo" id="pf-att">
                  <Input
                    id="pf-att"
                    inputMode="numeric"
                    value={d.attachment_count ?? ""}
                    onChange={(e) => {
                      const n = e.target.value.replace(/\D/g, "").slice(0, 4);
                      set("attachment_count", n ? Number(n) : null);
                    }}
                  />
                </F>
              </>
            ) : (
              <F label="Thời hạn thanh toán (hoàn ứng)" id="pf-due">
                <Input id="pf-due" type="date" value={d.due_date} onChange={(e) => set("due_date", e.target.value)} />
              </F>
            )}
            <F label="Ghi chú" id="pf-notes" wide>
              <Input id="pf-notes" value={d.notes} onChange={(e) => set("notes", e.target.value)} />
            </F>
          </div>
          {d.id ? (
            <PaidPanel
              paid={paid}
              canEdit={can.markPaid}
              pending={pending}
              date={payDate}
              note={payNote}
              onDate={setPayDate}
              onNote={setPayNote}
              itemsLabel={[d.invoice_ids.length ? `${d.invoice_ids.length} hóa đơn mua vào` : "", d.overhead_ids.length ? `${d.overhead_ids.length} khoản chi ngoài chuyến` : ""]
                .filter(Boolean)
                .join(" và ")}
              markItems={markItems}
              onMarkItems={setMarkItems}
              onConfirm={() => confirmPaid(true)}
              onUndo={() => confirmPaid(false)}
            />
          ) : null}
        </div>

        <div className="min-w-0 overflow-x-auto rounded-lg bg-muted/50 p-3 print:bg-white print:p-0">
          <PaymentFormSheet d={{ ...d, amount: total }} />
        </div>
      </div>

      <div className="mt-6 print:hidden">
        <h3 className="mb-2 text-base font-semibold">Phiếu đã lập</h3>
        <ReportGrid
          tableKey="payment_request_forms"
          rows={list}
          columns={columns}
          view={view}
          getRowId={(f) => f.id}
          defaultPinned={["code"]}
          searchPlaceholder="Tìm số phiếu, người đề nghị, nội dung…"
          emptyText={statusFilter === "all" ? "Chưa có phiếu nào." : `Không có phiếu ${PAY_STATUS[statusFilter].toLowerCase()}.`}
          toolbar={
            <>
              <NativeSelect aria-label="Lọc trạng thái thanh toán" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)} className="h-8 w-auto text-sm">
                <option value="all">Tất cả trạng thái</option>
                <option value="unpaid">Chưa thanh toán</option>
                <option value="paid">Đã thanh toán</option>
              </NativeSelect>
              <span className="text-sm text-muted-foreground">
                Chưa thanh toán: <b className="tabular-nums text-foreground">{formatVND(unpaidTotal)}</b>
              </span>
            </>
          }
          footer={(rows) => ({ code: `${rows.length} phiếu`, amount: <b>{formatVND(rows.reduce((a, f) => a + f.amount, 0))}</b> })}
        />
      </div>

      {pickOpen === "overhead" ? (
        <PickDialog<OverheadPick>
          title="Lấy khoản chi ngoài chuyến"
          description="Chọn các khoản để đưa vào giấy đề nghị thanh toán (VD: xăng đi lại cá nhân chi trước, chưa hoàn)."
          load={listOverheadForForm}
          date={(r) => r.expense_date}
          columns={[
            { label: "Loại phí", cell: (r) => r.category_name },
            { label: "Xe", cell: (r) => r.plate_number },
            { label: "Nội dung", cell: (r) => r.description },
            { label: "Số HĐ", cell: (r) => r.invoice_no },
            { label: "Người chi", cell: (r) => r.spender_name },
          ]}
          onClose={() => setPickOpen(null)}
          onPick={(rows) => {
            setD((x) => ({
              ...x,
              items: [
                ...x.items.filter((it) => it.content.trim() || it.amount),
                ...rows.map((r) => ({
                  content: [r.category_name, r.plate_number, r.description].filter(Boolean).join(" · ").slice(0, 500),
                  invoice_no: r.invoice_no ?? "",
                  invoice_date: r.invoice_date ?? "",
                  amount: r.total_amount,
                })),
              ],
              overhead_ids: [...new Set([...x.overhead_ids, ...rows.map((r) => r.id)])],
              attachment_count: x.attachment_count ?? (rows.filter((r) => r.invoice_no).length || null),
              requester_name: x.requester_name || rows.find((r) => r.spender_name)?.spender_name || "",
            }));
            setPickOpen(null);
          }}
        />
      ) : null}
      {pickOpen === "invoice" ? (
        <PickDialog<InvoicePick>
          title="Lấy hóa đơn mua vào"
          description="Chọn các hóa đơn nhà cung cấp (3PL, xăng dầu, điện, ăn uống, taxi, vé máy bay…) để lập giấy đề nghị thanh toán."
          load={listInvoicesForForm}
          date={(r) => r.invoice_date}
          columns={[
            { label: "Loại", cell: (r) => r.category_name },
            { label: "Người bán", cell: (r) => r.partner_name },
            { label: "Nội dung", cell: (r) => r.description },
            { label: "Số HĐ", cell: (r) => [r.invoice_symbol, r.invoice_no].filter(Boolean).join(" ") },
          ]}
          onClose={() => setPickOpen(null)}
          onPick={(rows) => {
            const partners = [...new Set(rows.map((r) => r.partner_name).filter(Boolean))];
            setD((x) => ({
              ...x,
              items: [
                ...x.items.filter((it) => it.content.trim() || it.amount),
                ...rows.map((r) => ({
                  content: [r.category_name, r.partner_name, r.description].filter(Boolean).join(" · ").slice(0, 500),
                  invoice_no: [r.invoice_symbol, r.invoice_no].filter(Boolean).join(" "),
                  invoice_date: r.invoice_date,
                  amount: r.total_amount,
                })),
              ],
              invoice_ids: [...new Set([...x.invoice_ids, ...rows.map((r) => r.id)])],
              attachment_count: x.attachment_count ?? (rows.length || null),
              content: x.content || (partners.length === 1 ? `Thanh toán hóa đơn cho ${partners[0]}` : "Thanh toán các hóa đơn mua vào"),
            }));
            setPickOpen(null);
          }}
        />
      ) : null}
    </>
  );
}

function F({ label, id, help, wide, children }: { label: string; id: string; help?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={cn("space-y-1", wide && "sm:col-span-2")}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {help ? <p className="text-xs text-muted-foreground">{help}</p> : null}
    </div>
  );
}

type PickRow = { id: string; code: string; total_amount: number };

function PickDialog<T extends PickRow>({
  title,
  description,
  load: loadRows,
  date,
  columns,
  onClose,
  onPick,
}: {
  title: string;
  description: string;
  load: (input: { from: string; to: string; onlyUnpaid: boolean }) => Promise<ActionResult<T[]>>;
  date: (r: T) => string;
  columns: { label: string; cell: (r: T) => React.ReactNode }[];
  onClose: () => void;
  onPick: (rows: T[]) => void;
}) {
  const today = todayVN();
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [onlyUnpaid, setOnlyUnpaid] = useState(true);
  const [rows, setRows] = useState<T[] | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [loading, start] = useTransition();

  function load() {
    start(async () => {
      const r = await loadRows({ from, to, onlyUnpaid });
      if (!r.ok) return void toast.error(r.error);
      setRows(r.data ?? []);
      setSel(new Set((r.data ?? []).map((x) => x.id)));
    });
  }
  const chosen = (rows ?? []).filter((r) => sel.has(r.id));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="pk-from">Từ ngày</Label>
            <Input id="pk-from" type="date" className="h-8 w-40" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="pk-to">Đến ngày</Label>
            <Input id="pk-to" type="date" className="h-8 w-40" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <label className="flex h-8 items-center gap-2 text-sm">
            <input type="checkbox" checked={onlyUnpaid} onChange={(e) => setOnlyUnpaid(e.target.checked)} /> Chỉ khoản chưa thanh toán
          </label>
          <Button size="sm" onClick={load} disabled={loading}>
            {loading ? <Loader2 className="animate-spin" /> : null} Xem
          </Button>
        </div>
        {rows ? (
          <div className="max-h-[50vh] overflow-auto rounded border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted text-left">
                <tr className="[&>th]:px-2 [&>th]:py-1">
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Chọn tất cả"
                      checked={rows.length > 0 && sel.size === rows.length}
                      onChange={(e) => setSel(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())}
                    />
                  </th>
                  <th>Ngày</th>
                  {columns.map((c) => (
                    <th key={c.label}>{c.label}</th>
                  ))}
                  <th className="text-right">Tổng tiền</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t [&>td]:px-2 [&>td]:py-1">
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Chọn ${r.code}`}
                        checked={sel.has(r.id)}
                        onChange={(e) => {
                          const n = new Set(sel);
                          if (e.target.checked) n.add(r.id);
                          else n.delete(r.id);
                          setSel(n);
                        }}
                      />
                    </td>
                    <td>{formatDate(date(r))}</td>
                    {columns.map((c) => (
                      <td key={c.label}>{c.cell(r)}</td>
                    ))}
                    <td className="text-right tabular-nums">{formatVND(r.total_amount)}</td>
                  </tr>
                ))}
                {!rows.length ? (
                  <tr>
                    <td colSpan={columns.length + 3} className="px-2 py-6 text-center text-muted-foreground">
                      Không có khoản nào.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        ) : null}
        <DialogFooter>
          <div className="mr-auto self-center text-sm">
            Đã chọn {chosen.length} khoản · {formatVND(chosen.reduce((a, r) => a + r.total_amount, 0))}
          </div>
          <Button variant="outline" onClick={onClose}>
            Đóng
          </Button>
          <Button disabled={!chosen.length} onClick={() => onPick(chosen)}>
            Đưa vào phiếu
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Khung xác nhận phiếu đã được thanh toán (ngày thanh toán + ghi chú) */
function PaidPanel({
  paid,
  canEdit,
  pending,
  date,
  note,
  onDate,
  onNote,
  itemsLabel,
  markItems,
  onMarkItems,
  onConfirm,
  onUndo,
}: {
  paid: PaidInfo;
  canEdit: boolean;
  pending: boolean;
  date: string;
  note: string;
  onDate: (v: string) => void;
  onNote: (v: string) => void;
  itemsLabel: string;
  markItems: boolean;
  onMarkItems: (v: boolean) => void;
  onConfirm: () => void;
  onUndo: () => void;
}) {
  if (paid.status === "paid") {
    return (
      <div className="space-y-2 rounded-md border border-emerald-300 bg-emerald-50 p-2.5 text-sm dark:border-emerald-800 dark:bg-emerald-950/40">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="success">Đã thanh toán</Badge>
          <span>ngày {formatDate(paid.date)}</span>
          {canEdit ? (
            <Button type="button" variant="ghost" size="sm" className="ml-auto h-7" onClick={onUndo} disabled={pending}>
              <Undo2 /> Hủy xác nhận
            </Button>
          ) : null}
        </div>
        {paid.note ? <div className="text-muted-foreground">Ghi chú: {paid.note}</div> : null}
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-2.5 text-sm dark:border-amber-800 dark:bg-amber-950/40">
      <div className="flex items-center gap-2">
        <Badge variant="warning">Chưa thanh toán</Badge>
        {!canEdit ? <span className="text-muted-foreground">Kế toán / Giám đốc xác nhận khi đã chi tiền.</span> : null}
      </div>
      {canEdit ? (
        <>
          <div className="grid gap-2 sm:grid-cols-[150px_minmax(0,1fr)]">
            <div className="space-y-1">
              <Label htmlFor="pf-paid-date">Ngày thanh toán</Label>
              <Input id="pf-paid-date" type="date" value={date} onChange={(e) => onDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pf-paid-note">Ghi chú (số UNC, người nhận…)</Label>
              <Input id="pf-paid-note" value={note} maxLength={500} onChange={(e) => onNote(e.target.value)} />
            </div>
          </div>
          {itemsLabel ? (
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={markItems} onChange={(e) => onMarkItems(e.target.checked)} />
              <span>Đồng thời đánh dấu {itemsLabel} của phiếu là đã trả</span>
            </label>
          ) : null}
          <Button type="button" size="sm" onClick={onConfirm} disabled={pending || !date}>
            {pending ? <Loader2 className="animate-spin" /> : <CheckCheck />} Xác nhận đã thanh toán
          </Button>
        </>
      ) : null}
    </div>
  );
}
