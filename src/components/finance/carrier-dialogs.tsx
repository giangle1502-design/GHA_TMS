"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { HandCoins, Loader2, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ReferenceSelect } from "@/components/entities/reference-select";
import { formatNumber, formatVND, formatDate, todayVN } from "@/lib/format";
import { listOpenCarrierPayables, payCarrierPayables, saveCarrierCosts, supplierFuelPct, type OpenCarrierPayable } from "@/lib/finance/carrier-actions";

import type { CarrierKind } from "@/lib/finance/carrier-kind";
import {
  applySupplierFuel,
  carrierLinesError,
  carrierLinesPayload,
  CarrierLinesEditor,
  loadingLine,
  newCarrierLine as newLine,
  numberText as txt,
  type CarrierLine as Line,
  type CustomerPassThrough,
} from "./carrier-lines";
export type { CustomerPassThrough };
export type { CarrierKind };

export type CarrierCost = {
  line_no: number;
  cost_kind: CarrierKind;
  fee_type_id: string | null;
  description: string;
  quantity: number | null;
  unit_price: number | null;
  /** % hỗ trợ dầu của dòng cước (CSDL 9020) */
  fuel_pct?: number | null;
  amount: number;
  ref_no: string | null;
  note: string | null;
  supplier_id?: string | null;
  supplier?: { name: string } | null;
  fee_type?: { name: string; is_loading?: boolean } | null;
};

/** Nhập cước, chi hộ, chi phí khác phải trả nhà xe 3PL của chuyến */
export function CarrierCostsDialog(props: {
  shipmentId: string;
  code: string;
  supplierId: string | null;
  supplierLabel: string | null;
  invoiceNo: string | null;
  dueDate: string | null;
  costs: CarrierCost[];
  customerPassThrough: CustomerPassThrough[];
  paidAmount: number;
  /** Loại phí nhóm Bốc xếp (để nhập bốc xếp 3PL) */
  loadingFeeTypes?: { id: string; name: string }[];
  /** Đơn giá bốc xếp mặc định (đ/tấn) */
  loadingUnitPrice?: number;
  /** Trọng lượng chuyến (tấn) */
  tripTons?: number;
  /** Mở khung ngay khi hiện (không có nút), đóng xong gọi onClose: dùng trên dòng bảng Xe thuê ngoài 3PL */
  autoOpen?: boolean;
  onClose?: () => void;
  /** Mở để nhập bốc xếp (trang Bốc xếp 3PL): chuyến chưa có khoản bốc xếp thì thêm sẵn một dòng bốc xếp (SL tấn × đơn giá mặc định) */
  startLoading?: boolean;
  /** Chạy trước khi ghi chi phí 3PL (khung Nhập cước: lưu cước/phí thu khách đang gõ dở trước); trả false thì dừng */
  beforeSave?: () => Promise<boolean>;
  /** Lưu xong (khung Nhập cước tải lại chuyến để số liệu, phiên bản chuyến không cũ) */
  onSaved?: () => void;
}) {
  const loadingTypes = props.loadingFeeTypes ?? [];
  const newLoadingLine = () => loadingLine(loadingTypes, props.tripTons, props.loadingUnitPrice);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [supplier, setSupplier] = useState(props.supplierId ?? "");
  const [invoice, setInvoice] = useState(props.invoiceNo ?? "");
  const [due, setDue] = useState(props.dueDate ?? "");
  const [lines, setLines] = useState<Line[]>([]);
  /** % hỗ trợ dầu của nhà xe đang chọn (danh mục Nhà cung cấp) */
  const [supplierFuel, setSupplierFuel] = useState<number | null>(null);
  const [pending, start] = useTransition();

  /** Lấy % dầu của nhà xe; apply = điền vào các dòng Cước 3PL (đổi nhà xe, hoặc mở lần đầu chưa có khoản nào) */
  const loadSupplierFuel = (supplierId: string, apply: "all" | "empty" | "none") => {
    if (!supplierId) {
      setSupplierFuel(null);
      return;
    }
    supplierFuelPct(supplierId).then((r) => {
      const v = r.ok ? (r.data ?? null) : null;
      setSupplierFuel(v);
      if (apply !== "none") setLines((ls) => applySupplierFuel(ls, v, apply));
    });
  };

  const openDialog = () => {
    setSupplier(props.supplierId ?? "");
    loadSupplierFuel(props.supplierId ?? "", props.costs.length ? "none" : "empty");
    setInvoice(props.invoiceNo ?? "");
    setDue(props.dueDate ?? "");
    const existing =
      props.costs.length
        ? props.costs.map((c) =>
            newLine({
              kind: c.fee_type?.is_loading ? "loading" : c.cost_kind,
              supplier_id: c.supplier_id ?? "",
              supplier_label: c.supplier?.name ?? "",
              fee_type_id: c.fee_type_id ?? "",
              fee_label: c.fee_type?.name ?? "",
              description: c.description,
              quantity: txt(c.quantity),
              unit_price: txt(c.unit_price),
              fuel_pct: txt(c.fuel_pct),
              amount: txt(c.amount),
              ref_no: c.ref_no ?? "",
              note: c.note ?? "",
            }),
          )
        : [];
    if (props.startLoading && loadingTypes.length) {
      // Chưa có khoản bốc xếp: thêm sẵn một dòng để chọn đơn vị bốc xếp; có rồi thì giữ nguyên (thêm đơn vị khác bằng nút Thêm bốc xếp 3PL)
      setLines(existing.some((l) => l.kind === "loading") ? existing : [...existing, newLoadingLine()]);
    } else setLines(existing.length ? existing : [newLine({ kind: "freight", description: "Cước 3PL" })]);
    setOpen(true);
  };

  const opened = useRef(false);
  useEffect(() => {
    if (props.autoOpen && !opened.current) {
      opened.current = true;
      openDialog();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const setOpenAndNotify = (o: boolean) => {
    setOpen(o);
    if (!o) props.onClose?.();
  };

  const save = () =>
    start(async () => {
      const err = carrierLinesError(lines, supplier);
      if (err) return void toast.error(err);
      if (props.beforeSave && !(await props.beforeSave())) return;
      const r = await saveCarrierCosts({
        shipmentId: props.shipmentId,
        supplierId: supplier || null,
        invoiceNo: invoice,
        dueDate: due || null,
        lines: carrierLinesPayload(lines),
      });
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.data?.payable_code ? `${r.message} Công nợ phải trả ${r.data.payable_code}.` : r.message);
      setOpenAndNotify(false);
      props.onSaved?.();
      router.refresh();
    });

  return (
    <>
      {props.autoOpen ? null : (
        <Button size="sm" variant={props.costs.length ? "outline" : "default"} onClick={openDialog}>
          <Truck /> {props.costs.length ? "Sửa chi phí 3PL" : "Nhập chi phí 3PL"}
        </Button>
      )}
      <Dialog open={open} onOpenChange={(o) => !pending && setOpenAndNotify(o)}>
        <DialogContent className="max-h-[94vh] w-[97vw] max-w-7xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Chi phí trả 3PL chuyến {props.code}</DialogTitle>
            <DialogDescription>
              Cước và chi phí khác trả 3PL được trừ vào lời/lỗ chuyến. Chi hộ 3PL (nâng, hạ, cược… nhà xe trả thay) công ty trả lại cho nhà xe, không trừ lời/lỗ vì đã
              thu lại của khách qua phí chi hộ. Lưu xong, phần mềm tự lập công nợ phải trả cho nhà xe để Kế toán trả một hoặc nhiều lần.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="cc-supplier">Nhà xe 3PL nhận tiền *</Label>
              <ReferenceSelect
                id="cc-supplier"
                refKey="suppliers"
                value={supplier}
                initialLabel={props.supplierLabel ?? ""}
                onChange={(v) => {
                  if (v === supplier) return;
                  setSupplier(v);
                  loadSupplierFuel(v, "all");
                }}
              />
              <p className="text-xs text-muted-foreground">
                Tự điền theo xe (Phương tiện → Nhà xe 3PL). Chưa có thì gõ tên để thêm mới.{props.paidAmount > 0 ? " Đã trả tiền thì không đổi nhà xe được." : ""}
              </p>
              {supplier ? (
                <p className="text-xs text-muted-foreground">
                  {supplierFuel !== null ? (
                    <>
                      Nhà xe có <b className="text-foreground">hỗ trợ dầu {formatNumber(supplierFuel)}%</b>: dòng Cước 3PL tự tính SL × Đơn giá × (1 + {formatNumber(supplierFuel)}%).
                    </>
                  ) : (
                    "Nhà xe không có % hỗ trợ dầu (nhập ở danh mục Nhà cung cấp nếu có)."
                  )}
                </p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cc-invoice">Số hóa đơn / bảng kê của nhà xe</Label>
              <Input id="cc-invoice" value={invoice} onChange={(e) => setInvoice(e.target.value)} maxLength={100} placeholder="Ví dụ 0001234" />
              <p className="text-xs text-muted-foreground">Không bắt buộc, để đối chiếu khi nhà xe gửi hóa đơn.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cc-due">Hạn trả</Label>
              <Input id="cc-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
              <p className="text-xs text-muted-foreground">Để trống: ngày chuyến + số ngày công nợ của nhà xe (danh mục Nhà cung cấp).</p>
            </div>
          </div>

          <CarrierLinesEditor
            lines={lines}
            onLines={setLines}
            supplierFuel={supplierFuel}
            loadingTypes={loadingTypes}
            loadingUnitPrice={props.loadingUnitPrice}
            tripTons={props.tripTons}
            customerPassThrough={props.customerPassThrough}
            idPrefix="cc-"
            footNote="Xóa hết các khoản thì công nợ 3PL chưa trả bị hủy."
          />

          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={() => setOpenAndNotify(false)}>
              Đóng
            </Button>
            <Button disabled={pending} onClick={save}>
              {pending ? <Loader2 className="animate-spin" /> : null} Lưu chi phí 3PL
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Trả gộp nhiều chuyến cho một nhà xe: chọn nhà xe → tick các chuyến còn nợ → ghi một lần */
export function BulkCarrierPayDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [supplier, setSupplier] = useState("");
  const [rows, setRows] = useState<OpenCarrierPayable[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [method, setMethod] = useState("");
  const [bank, setBank] = useState("");
  const [ref, setRef] = useState("");
  const [paidAt, setPaidAt] = useState(todayVN());
  const [note, setNote] = useState("");
  const [loading, startLoading] = useTransition();
  const [pending, start] = useTransition();

  const load = (id: string) => {
    setSupplier(id);
    setRows(null);
    setPicked(new Set());
    if (!id) return;
    startLoading(async () => {
      const r = await listOpenCarrierPayables(id);
      if (!r.ok) return void toast.error(r.error);
      setRows(r.data ?? []);
      setPicked(new Set((r.data ?? []).map((x) => x.payable_id)));
    });
  };
  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return (rows ?? []).filter((r) => !k || `${r.shipment_code} ${r.plate_number ?? ""} ${r.payable_code}`.toLowerCase().includes(k));
  }, [rows, q]);
  const total = (rows ?? []).filter((r) => picked.has(r.payable_id)).reduce((a, r) => a + Number(r.remaining_amount), 0);
  const toggle = (id: string) =>
    setPicked((s) => {
      const x = new Set(s);
      if (x.has(id)) x.delete(id);
      else x.add(id);
      return x;
    });

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        <HandCoins /> Trả tiền 3PL nhiều chuyến
      </Button>
      <Dialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
        <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Trả tiền nhà xe 3PL nhiều chuyến</DialogTitle>
            <DialogDescription>
              Chọn nhà xe, tick các chuyến trả lần này. Mỗi chuyến được trả đủ số còn nợ, ghi thành một phiếu chi riêng cùng số giao dịch. Trả một phần thì dùng nút Trả tiền ở
              từng dòng.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="bulk-supplier">Nhà xe 3PL *</Label>
            <ReferenceSelect id="bulk-supplier" refKey="suppliers" value={supplier} onChange={(v) => load(v)} allowQuickCreate={false} />
          </div>
          {supplier ? (
            loading || rows === null ? (
              <p className="py-4 text-center text-sm text-muted-foreground">Đang tải…</p>
            ) : rows.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">Nhà xe này không còn chuyến nào chưa trả.</p>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Input aria-label="Tìm chuyến" className="h-8 max-w-60" placeholder="Tìm mã chuyến, biển số…" value={q} onChange={(e) => setQ(e.target.value)} />
                  <Button size="sm" variant="ghost" onClick={() => setPicked(new Set(rows.map((r) => r.payable_id)))}>
                    Chọn hết
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
                    Bỏ chọn
                  </Button>
                </div>
                <div className="max-h-72 overflow-y-auto rounded-lg border">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-muted text-xs">
                      <tr>
                        <th className="w-8 p-2" />
                        <th className="p-2 text-left font-semibold">Chuyến</th>
                        <th className="p-2 text-left font-semibold">Ngày</th>
                        <th className="p-2 text-left font-semibold">Biển số</th>
                        <th className="p-2 text-left font-semibold">Hạn trả</th>
                        <th className="p-2 text-right font-semibold">Còn nợ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {shown.map((r) => (
                        <tr key={r.payable_id} className="cursor-pointer hover:bg-muted/50" onClick={() => toggle(r.payable_id)}>
                          <td className="p-2">
                            <input type="checkbox" aria-label={`Chọn ${r.shipment_code}`} checked={picked.has(r.payable_id)} onChange={() => toggle(r.payable_id)} onClick={(e) => e.stopPropagation()} />
                          </td>
                          <td className="p-2 font-medium">{r.shipment_code}</td>
                          <td className="p-2">{formatDate(r.report_date)}</td>
                          <td className="p-2">{r.plate_number ?? ""}</td>
                          <td className={r.overdue_days > 0 ? "p-2 text-red-700 dark:text-red-400" : "p-2"}>
                            {formatDate(r.due_date)}
                            {r.overdue_days > 0 ? ` (quá ${r.overdue_days} ngày)` : ""}
                          </td>
                          <td className="p-2 text-right tabular-nums">{formatVND(r.remaining_amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="text-sm">
                  Đã chọn <b>{picked.size}</b> chuyến · tổng trả <b className="text-primary">{formatVND(total)}</b>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="bulk-method">Phương thức</Label>
                    <ReferenceSelect id="bulk-method" refKey="payment_methods" value={method} onChange={(x) => setMethod(x)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="bulk-bank">Tài khoản công ty chuyển</Label>
                    <ReferenceSelect id="bulk-bank" refKey="company_bank_accounts" value={bank} onChange={(x) => setBank(x)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="bulk-ref">Số giao dịch ngân hàng</Label>
                    <Input id="bulk-ref" value={ref} onChange={(e) => setRef(e.target.value)} maxLength={100} placeholder="Ví dụ FT26305123456" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="bulk-date">Ngày trả</Label>
                    <Input id="bulk-date" type="date" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="bulk-note">Ghi chú</Label>
                    <Textarea id="bulk-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="Ví dụ: Thanh toán cước tháng 10/2026" />
                  </div>
                </div>
              </div>
            )
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={() => setOpen(false)}>
              Đóng
            </Button>
            <Button
              disabled={pending || picked.size === 0}
              onClick={() =>
                start(async () => {
                  const r = await payCarrierPayables({
                    payableIds: [...picked],
                    paymentMethodId: method || undefined,
                    bankAccountId: bank || undefined,
                    referenceNo: ref.trim() || undefined,
                    paidAt: paidAt ? `${paidAt}T12:00:00+07:00` : undefined,
                    note: note.trim() || undefined,
                  });
                  if (!r.ok) return void toast.error(r.error);
                  toast.success(`Đã trả ${r.data?.count ?? 0} chuyến, tổng ${formatVND(r.data?.total ?? 0)}`);
                  setOpen(false);
                  setSupplier("");
                  setRows(null);
                  router.refresh();
                })
              }
            >
              {pending ? <Loader2 className="animate-spin" /> : null} Xác nhận đã trả {picked.size ? formatVND(total) : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
