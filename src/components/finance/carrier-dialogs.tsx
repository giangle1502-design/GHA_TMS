"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Copy, HandCoins, Loader2, Plus, Trash2, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, NativeSelect, Textarea } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ReferenceSelect } from "@/components/entities/reference-select";
import { parseNumberVN } from "@/lib/entities/record";
import { formatNumber, formatVND, formatDate, todayVN } from "@/lib/format";
import { listOpenCarrierPayables, payCarrierPayables, saveCarrierCosts, supplierFuelPct, type OpenCarrierPayable } from "@/lib/finance/carrier-actions";

import { CARRIER_KIND_LABEL, type CarrierKind } from "@/lib/finance/carrier-kind";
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

/** Phí chi hộ thu khách của chuyến: chép sang làm khoản chi hộ trả 3PL */
export type CustomerPassThrough = { fee_type_id: string; name: string; amount: number; ref_no: string | null; note: string | null };

/** "loading" = Bốc xếp 3PL (lưu là chi phí khác + loại phí nhóm Bốc xếp + đơn vị nhận tiền riêng) */
type UiKind = CarrierKind | "loading";

type Line = {
  key: number;
  kind: UiKind;
  supplier_id: string;
  supplier_label: string;
  fee_type_id: string;
  fee_label: string;
  description: string;
  quantity: string;
  unit_price: string;
  /** % hỗ trợ dầu (chỉ dòng Cước 3PL) */
  fuel_pct: string;
  amount: string;
  ref_no: string;
  note: string;
};

let seq = 0;
const txt = (v: number | null | undefined) => (v === null || v === undefined ? "" : formatNumber(Number(v)));
const newLine = (p: Partial<Line> = {}): Line => ({
  key: ++seq,
  kind: "freight",
  supplier_id: "",
  supplier_label: "",
  fee_type_id: "",
  fee_label: "",
  description: "",
  quantity: "",
  unit_price: "",
  fuel_pct: "",
  amount: "",
  ref_no: "",
  note: "",
  ...p,
});
const n = (s: string) => {
  const v = parseNumberVN(s, true);
  return v === null || Number.isNaN(v) ? null : v;
};
const lineAmount = (l: Line) => {
  const a = n(l.amount);
  if (a !== null) return a;
  const q = n(l.quantity);
  const p = n(l.unit_price);
  if (q === null || p === null) return 0;
  // Cước 3PL: Đơn giá × SL × (1 + % hỗ trợ dầu), giống công thức cước GHA
  const fuel = l.kind === "freight" ? (n(l.fuel_pct) ?? 0) : 0;
  return Math.round(q * p * (1 + fuel / 100));
};
const pctText = (v: number | null) => (v === null ? "" : formatNumber(v));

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
  const defaultLoadingType = loadingTypes.find((t) => /3-?pl/i.test(t.name)) ?? loadingTypes[0];
  const newLoadingLine = () =>
    newLine({
      kind: "loading",
      fee_type_id: defaultLoadingType?.id ?? "",
      fee_label: defaultLoadingType?.name ?? "",
      description: defaultLoadingType?.name ?? "Bốc xếp",
      quantity: props.tripTons ? formatNumber(props.tripTons) : "",
      unit_price: formatNumber(props.loadingUnitPrice ?? 40000),
    });
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [supplier, setSupplier] = useState(props.supplierId ?? "");
  const [invoice, setInvoice] = useState(props.invoiceNo ?? "");
  const [due, setDue] = useState(props.dueDate ?? "");
  const [lines, setLines] = useState<Line[]>([]);
  /** % hỗ trợ dầu của nhà xe đang chọn (danh mục Nhà cung cấp) */
  const [supplierFuel, setSupplierFuel] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const total = lines.reduce((a, l) => a + lineAmount(l), 0);
  const patch = (key: number, p: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));

  /** Lấy % dầu của nhà xe; apply = điền vào các dòng Cước 3PL (đổi nhà xe, hoặc mở lần đầu chưa có khoản nào) */
  const loadSupplierFuel = (supplierId: string, apply: "all" | "empty" | "none") => {
    if (!supplierId) {
      setSupplierFuel(null);
      return;
    }
    supplierFuelPct(supplierId).then((r) => {
      const v = r.ok ? (r.data ?? null) : null;
      setSupplierFuel(v);
      if (apply === "none") return;
      setLines((ls) =>
        ls.map((l) =>
          l.kind !== "freight" || (apply === "empty" && l.fuel_pct.trim())
            ? l
            : { ...l, fuel_pct: pctText(v), amount: l.quantity.trim() && l.unit_price.trim() ? "" : l.amount },
        ),
      );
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

  const copyPassThrough = () => {
    if (!props.customerPassThrough.length) return void toast.info("Chuyến chưa có phí chi hộ thu khách để chép.");
    const have = new Set(lines.filter((l) => l.kind === "pass_through").map((l) => l.fee_type_id));
    const add = props.customerPassThrough
      .filter((f) => !have.has(f.fee_type_id))
      .map((f) =>
        newLine({
          kind: "pass_through",
          fee_type_id: f.fee_type_id,
          fee_label: f.name,
          description: f.name,
          amount: formatNumber(Number(f.amount)),
          ref_no: f.ref_no ?? "",
          note: f.note ?? "",
        }),
      );
    if (!add.length) return void toast.info("Các phí chi hộ thu khách đã có trong danh sách.");
    setLines((ls) => [...ls.filter((l) => lineAmount(l) > 0 || l.description.trim()), ...add]);
  };

  const save = () =>
    start(async () => {
      const bad = lines.find((l) => [l.amount, l.quantity, l.unit_price, l.kind === "freight" ? l.fuel_pct : ""].some((s) => s.trim() && n(s) === null));
      const badFuel = lines.find((l) => l.kind === "freight" && (n(l.fuel_pct) ?? 0) > 100);
      if (badFuel) return void toast.error("% hỗ trợ dầu phải từ 0 đến 100.");
      if (bad) return void toast.error(`Số không hợp lệ ở khoản "${bad.description || (bad.kind === "loading" ? "Bốc xếp 3PL" : CARRIER_KIND_LABEL[bad.kind])}"`);
      const noType = lines.find((l) => l.kind === "loading" && lineAmount(l) > 0 && !l.fee_type_id);
      if (noType) return void toast.error("Chọn loại phí bốc xếp cho khoản bốc xếp (danh mục Loại phí, nhóm Bốc xếp).");
      const noVendor = lines.find((l) => l.kind === "loading" && lineAmount(l) > 0 && !l.supplier_id && !supplier);
      if (noVendor) return void toast.error("Chọn đơn vị bốc xếp cho khoản bốc xếp (chuyến không có nhà xe 3PL để tính thay).");
      if (props.beforeSave && !(await props.beforeSave())) return;
      const r = await saveCarrierCosts({
        shipmentId: props.shipmentId,
        supplierId: supplier || null,
        invoiceNo: invoice,
        dueDate: due || null,
        lines: lines
          .filter((l) => lineAmount(l) > 0)
          .map((l) => ({
            kind: l.kind === "loading" ? ("other" as const) : l.kind,
            feeTypeId: l.fee_type_id || null,
            supplierId: l.kind === "loading" || l.kind === "other" ? l.supplier_id || null : null,
            description: l.description,
            quantity: n(l.quantity),
            unitPrice: n(l.unit_price),
            fuelPct: l.kind === "freight" ? n(l.fuel_pct) : null,
            amount: n(l.amount) ?? lineAmount(l),
            refNo: l.ref_no,
            note: l.note,
          })),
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

          <div className="space-y-2">
            <div className="hidden gap-1.5 px-1 text-xs font-medium text-muted-foreground lg:grid lg:grid-cols-[9rem_minmax(0,1.6fr)_5.5rem_7rem_4.5rem_8.5rem_7rem_minmax(0,9rem)_2rem]">
              <span>Loại khoản</span>
              <span>Nội dung</span>
              <span>SL</span>
              <span>Đơn giá</span>
              <span>% dầu</span>
              <span>Số tiền (đ)</span>
              <span>Số HĐ/chứng từ</span>
              <span>Ghi chú</span>
              <span />
            </div>
            {lines.map((l, i) => (
              <div key={l.key} className="grid gap-1.5 rounded-lg border p-2 lg:grid-cols-[9rem_minmax(0,1.6fr)_5.5rem_7rem_4.5rem_8.5rem_7rem_minmax(0,9rem)_2rem] lg:items-start lg:border-0 lg:p-0">
                <NativeSelect
                  aria-label={`Loại khoản dòng ${i + 1}`}
                  className="h-8"
                  value={l.kind}
                  onChange={(e) => {
                    const k = e.target.value as UiKind;
                    if (k === "loading") {
                      const d = newLoadingLine();
                      patch(l.key, { kind: k, fee_type_id: d.fee_type_id, fee_label: d.fee_label, description: d.description, quantity: l.quantity || d.quantity, unit_price: l.unit_price || d.unit_price, amount: "" });
                    } else
                      patch(l.key, {
                        kind: k,
                        ...(l.kind === "loading" ? { fee_type_id: "", fee_label: "", supplier_id: "", supplier_label: "" } : {}),
                        ...(k === "freight" && !l.fuel_pct ? { fuel_pct: pctText(supplierFuel) } : {}),
                        amount: k === "freight" || l.kind === "freight" ? (l.quantity && l.unit_price ? "" : l.amount) : l.amount,
                      });
                  }}
                >
                  <option value="freight">Cước 3PL</option>
                  <option value="pass_through">Chi hộ 3PL</option>
                  <option value="loading">Bốc xếp 3PL</option>
                  <option value="other">Chi phí khác</option>
                </NativeSelect>
                {l.kind === "loading" ? (
                  <div className="grid gap-1 sm:grid-cols-2">
                    <div>
                      <ReferenceSelect
                        id={`cc-vendor-${l.key}`}
                        refKey="suppliers"
                        value={l.supplier_id}
                        initialLabel={l.supplier_label}
                        onChange={(id, label) => patch(l.key, { supplier_id: id, supplier_label: label })}
                      />
                      <p className="mt-0.5 text-[11px] text-muted-foreground">Đơn vị bốc xếp 3PL nhận tiền (trống = nhà xe của chuyến)</p>
                    </div>
                    <div>
                      <NativeSelect
                        aria-label={`Loại phí bốc xếp dòng ${i + 1}`}
                        className="h-8"
                        value={l.fee_type_id}
                        onChange={(e) => {
                          const t = loadingTypes.find((x) => x.id === e.target.value);
                          patch(l.key, { fee_type_id: e.target.value, fee_label: t?.name ?? "", description: t?.name ?? l.description });
                        }}
                      >
                        <option value="">Chọn loại phí bốc xếp</option>
                        {loadingTypes.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </NativeSelect>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">SL = tấn, Đơn giá = đ/tấn (tự tính), hoặc gõ thẳng Số tiền</p>
                    </div>
                  </div>
                ) : l.kind === "pass_through" ? (
                  <div>
                    <ReferenceSelect
                      id={`cc-fee-${l.key}`}
                      refKey="fee_types"
                      value={l.fee_type_id}
                      initialLabel={l.fee_label}
                      onChange={(id, label) => patch(l.key, { fee_type_id: id, fee_label: label, description: label || l.description })}
                    />
                    <p className="mt-0.5 text-[11px] text-muted-foreground">Chọn loại phí (Phí nâng, Phí hạ, Phí cược…) để đối chiếu với chi hộ thu khách</p>
                  </div>
                ) : (
                  <Input
                    aria-label={`Nội dung dòng ${i + 1}`}
                    className="h-8"
                    maxLength={200}
                    placeholder={l.kind === "freight" ? "Cước 3PL" : "Ví dụ: Neo xe, bốc xếp"}
                    value={l.description}
                    onChange={(e) => patch(l.key, { description: e.target.value })}
                  />
                )}
                <Input
                  aria-label={`Số lượng dòng ${i + 1}`}
                  className="h-8 text-right tabular-nums"
                  inputMode="decimal"
                  placeholder="SL"
                  value={l.quantity}
                  onChange={(e) => patch(l.key, { quantity: e.target.value, amount: "" })}
                />
                <Input
                  aria-label={`Đơn giá dòng ${i + 1}`}
                  className="h-8 text-right tabular-nums"
                  inputMode="numeric"
                  placeholder="Đơn giá"
                  value={l.unit_price}
                  onChange={(e) => patch(l.key, { unit_price: e.target.value, amount: "" })}
                  onBlur={(e) => {
                    const v = n(e.target.value);
                    if (v !== null) patch(l.key, { unit_price: formatNumber(v) });
                  }}
                />
                {l.kind === "freight" ? (
                  <Input
                    aria-label={`% hỗ trợ dầu dòng ${i + 1}`}
                    title="% hỗ trợ dầu: Số tiền = SL × Đơn giá × (1 + % dầu)"
                    className="h-8 text-right tabular-nums"
                    inputMode="decimal"
                    placeholder="% dầu"
                    value={l.fuel_pct}
                    onChange={(e) => patch(l.key, { fuel_pct: e.target.value, amount: "" })}
                  />
                ) : (
                  <span className="hidden lg:block" />
                )}
                <Input
                  aria-label={`Số tiền dòng ${i + 1}`}
                  className="h-8 text-right tabular-nums"
                  inputMode="numeric"
                  placeholder={l.quantity && l.unit_price ? formatNumber(lineAmount(l)) : "Ví dụ 3,000,000"}
                  value={l.amount}
                  onChange={(e) => patch(l.key, { amount: e.target.value })}
                  onBlur={(e) => {
                    const v = n(e.target.value);
                    if (v !== null) patch(l.key, { amount: formatNumber(v) });
                  }}
                />
                <Input
                  aria-label={`Số hóa đơn dòng ${i + 1}`}
                  className="h-8"
                  maxLength={100}
                  placeholder="Số HĐ"
                  value={l.ref_no}
                  onChange={(e) => patch(l.key, { ref_no: e.target.value })}
                />
                <Input
                  aria-label={`Ghi chú dòng ${i + 1}`}
                  className="h-8"
                  maxLength={500}
                  placeholder="Ghi chú"
                  value={l.note}
                  onChange={(e) => patch(l.key, { note: e.target.value })}
                />
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-8 text-destructive"
                  aria-label={`Xóa dòng ${i + 1}`}
                  onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() =>
                  setLines((ls) => {
                    const kind = ls.some((x) => x.kind === "freight") ? "pass_through" : "freight";
                    return [...ls, newLine({ kind, fuel_pct: kind === "freight" ? pctText(supplierFuel) : "" })];
                  })
                }>
                <Plus /> Thêm khoản
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setLines((ls) => [...ls, newLoadingLine()])} disabled={!loadingTypes.length}>
                <Plus /> Thêm bốc xếp 3PL
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={copyPassThrough} disabled={!props.customerPassThrough.length}>
                <Copy /> Chép phí chi hộ thu khách
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Nhập Số tiền, hoặc nhập SL × Đơn giá để tự tính (Cước 3PL có % dầu: SL × Đơn giá × (1 + % dầu)). Dòng số tiền bằng 0 bị bỏ qua. Xóa hết các khoản thì công nợ 3PL chưa trả bị hủy.
            </p>
          </div>

          <div className="grid gap-1 rounded-md bg-muted/50 p-3 text-sm sm:grid-cols-5">
            {(["freight", "pass_through", "loading", "other"] as UiKind[]).map((k) => (
              <div key={k}>
                <div className="text-xs text-muted-foreground">{k === "loading" ? "Bốc xếp 3PL" : CARRIER_KIND_LABEL[k]}</div>
                <div className="tabular-nums">{formatVND(lines.filter((l) => l.kind === k).reduce((a, l) => a + lineAmount(l), 0))}</div>
              </div>
            ))}
            <div>
              <div className="text-xs text-muted-foreground">Tổng phải trả 3PL</div>
              <div className="font-semibold tabular-nums">{formatVND(total)}</div>
            </div>
          </div>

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
