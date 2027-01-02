"use client";
import { toast } from "sonner";
import { Copy, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { ReferenceSelect } from "@/components/entities/reference-select";
import { parseNumberVN } from "@/lib/entities/record";
import { formatNumber, formatVND } from "@/lib/format";
import { CARRIER_KIND_LABEL, type CarrierKind } from "@/lib/finance/carrier-kind";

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

export type CarrierLine = {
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
type Line = CarrierLine;

let seq = 0;
const txt = (v: number | null | undefined) => (v === null || v === undefined ? "" : formatNumber(Number(v)));
export const newCarrierLine = (p: Partial<Line> = {}): Line => ({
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
/** Chép khoản sang chuyến nhân bản (khóa dòng mới) */
export const copyCarrierLine = (l: Line): Line => ({ ...l, key: ++seq });
const n = (s: string) => {
  const v = parseNumberVN(s, true);
  return v === null || Number.isNaN(v) ? null : v;
};
export const carrierLineAmount = (l: Line) => {
  const a = n(l.amount);
  if (a !== null) return a;
  const q = n(l.quantity);
  const p = n(l.unit_price);
  if (q === null || p === null) return 0;
  // Cước 3PL: Đơn giá × SL × (1 + % hỗ trợ dầu), giống công thức cước GHA
  const fuel = l.kind === "freight" ? (n(l.fuel_pct) ?? 0) : 0;
  return Math.round(q * p * (1 + fuel / 100));
};
/** Các khoản 3PL đã lưu của chuyến → dòng nhập */
export const carrierLinesFromCosts = (costs: CarrierCost[]): Line[] =>
  costs.map((c) =>
    newCarrierLine({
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
  );
const pctText = (v: number | null) => (v === null ? "" : formatNumber(v));

/** Dòng bốc xếp 3PL mới: SL = trọng lượng chuyến (tấn), đơn giá mặc định trong Cấu hình */
export function loadingLine(loadingTypes: { id: string; name: string }[], tripTons?: number, loadingUnitPrice?: number): Line {
  const t = loadingTypes.find((x) => /3-?pl/i.test(x.name)) ?? loadingTypes[0];
  return newCarrierLine({
    kind: "loading",
    fee_type_id: t?.id ?? "",
    fee_label: t?.name ?? "",
    description: t?.name ?? "Bốc xếp",
    quantity: tripTons ? formatNumber(tripTons) : "",
    unit_price: formatNumber(loadingUnitPrice ?? 40000),
  });
}

/** Điền % hỗ trợ dầu của nhà xe vào các dòng Cước 3PL (all = ghi đè, empty = chỉ dòng chưa có) */
export const applySupplierFuel = (lines: Line[], v: number | null, apply: "all" | "empty"): Line[] =>
  lines.map((l) =>
    l.kind !== "freight" || (apply === "empty" && l.fuel_pct.trim())
      ? l
      : { ...l, fuel_pct: pctText(v), amount: l.quantity.trim() && l.unit_price.trim() ? "" : l.amount },
  );

/** Câu báo lỗi của danh sách khoản trả 3PL; null = hợp lệ. supplier = nhà xe 3PL nhận tiền của chuyến */
export function carrierLinesError(lines: Line[], supplier: string): string | null {
  const bad = lines.find((l) => [l.amount, l.quantity, l.unit_price, l.kind === "freight" ? l.fuel_pct : ""].some((s) => s.trim() && n(s) === null));
  const badFuel = lines.find((l) => l.kind === "freight" && (n(l.fuel_pct) ?? 0) > 100);
  if (badFuel) return "% hỗ trợ dầu phải từ 0 đến 100.";
  if (bad) return `Số không hợp lệ ở khoản "${bad.description || (bad.kind === "loading" ? "Bốc xếp 3PL" : CARRIER_KIND_LABEL[bad.kind])}"`;
  const noType = lines.find((l) => l.kind === "loading" && carrierLineAmount(l) > 0 && !l.fee_type_id);
  if (noType) return "Chọn loại phí bốc xếp cho khoản bốc xếp (danh mục Loại phí, nhóm Bốc xếp).";
  const noVendor = lines.find((l) => l.kind === "loading" && carrierLineAmount(l) > 0 && !l.supplier_id && !supplier);
  if (noVendor) return "Chọn đơn vị bốc xếp cho khoản bốc xếp (chuyến không có nhà xe 3PL để tính thay).";
  const noCarrier = lines.find((l) => l.kind !== "loading" && carrierLineAmount(l) > 0 && !l.supplier_id && !supplier);
  if (noCarrier) return "Chọn nhà xe 3PL nhận tiền cho các khoản cước, chi hộ, chi phí khác.";
  const noQty = lines.find((l) => (n(l.unit_price) ?? 0) > 0 && !l.quantity.trim() && !l.amount.trim());
  if (noQty) return `Khoản "${noQty.description || "Cước 3PL"}" có Đơn giá nhưng chưa có SL: nhập SL hoặc gõ thẳng Số tiền.`;
  return null;
}

/** Dữ liệu gửi saveCarrierCosts: bỏ dòng số tiền bằng 0 */
export const carrierLinesPayload = (lines: Line[]) =>
  lines
    .filter((l) => carrierLineAmount(l) > 0)
    .map((l) => ({
      kind: l.kind === "loading" ? ("other" as const) : l.kind,
      feeTypeId: l.fee_type_id || null,
      supplierId: l.kind === "loading" || l.kind === "other" ? l.supplier_id || null : null,
      description: l.description,
      quantity: n(l.quantity),
      unitPrice: n(l.unit_price),
      fuelPct: l.kind === "freight" ? n(l.fuel_pct) : null,
      amount: n(l.amount) ?? carrierLineAmount(l),
      refNo: l.ref_no,
      note: l.note,
    }));

/** Bảng nhập các khoản trả 3PL (cước, chi hộ, bốc xếp, chi phí khác): dùng ở khung Chi phí 3PL và form Tạo đơn hàng */
export function CarrierLinesEditor({
  lines,
  onLines,
  supplierFuel,
  loadingTypes,
  loadingUnitPrice,
  tripTons,
  customerPassThrough,
  idPrefix,
  footNote,
}: {
  lines: Line[];
  onLines: (next: (lines: Line[]) => Line[]) => void;
  /** % hỗ trợ dầu của nhà xe đang chọn */
  supplierFuel: number | null;
  /** Loại phí nhóm Bốc xếp */
  loadingTypes: { id: string; name: string }[];
  loadingUnitPrice?: number;
  /** Trọng lượng chuyến (tấn) */
  tripTons?: number;
  customerPassThrough: CustomerPassThrough[];
  idPrefix: string;
  footNote?: string;
}) {
  const newLoadingLine = () => loadingLine(loadingTypes, tripTons, loadingUnitPrice);
  const total = lines.reduce((a, l) => a + carrierLineAmount(l), 0);
  const patch = (key: number, p: Partial<Line>) => onLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));

  const copyPassThrough = () => {
    if (!customerPassThrough.length) return void toast.info("Chuyến chưa có phí chi hộ thu khách để chép.");
    const have = new Set(lines.filter((l) => l.kind === "pass_through").map((l) => l.fee_type_id));
    const add = customerPassThrough
      .filter((f) => !have.has(f.fee_type_id))
      .map((f) =>
        newCarrierLine({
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
    onLines((ls) => [...ls.filter((l) => carrierLineAmount(l) > 0 || l.description.trim()), ...add]);
  };

  return (
    <>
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
                    id={`${idPrefix}vendor-${i + 1}`}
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
                  id={`${idPrefix}fee-${i + 1}`}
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
              placeholder={l.quantity && l.unit_price ? formatNumber(carrierLineAmount(l)) : "Ví dụ 3,000,000"}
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
              onClick={() => onLines((ls) => ls.filter((x) => x.key !== l.key))}
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() =>
              onLines((ls) => {
                const kind = ls.some((x) => x.kind === "freight") ? "pass_through" : "freight";
                return [...ls, newCarrierLine({ kind, fuel_pct: kind === "freight" ? pctText(supplierFuel) : "" })];
              })
            }>
            <Plus /> Thêm khoản
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => onLines((ls) => [...ls, newLoadingLine()])} disabled={!loadingTypes.length}>
            <Plus /> Thêm bốc xếp 3PL
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={copyPassThrough} disabled={!customerPassThrough.length}>
            <Copy /> Chép phí chi hộ thu khách
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Nhập Số tiền, hoặc nhập SL × Đơn giá để tự tính (Cước 3PL có % dầu: SL × Đơn giá × (1 + % dầu)). Dòng số tiền bằng 0 bị bỏ qua. {footNote}
        </p>
      </div>

      <div className="grid gap-1 rounded-md bg-muted/50 p-3 text-sm sm:grid-cols-5">
        {(["freight", "pass_through", "loading", "other"] as UiKind[]).map((k) => (
          <div key={k}>
            <div className="text-xs text-muted-foreground">{k === "loading" ? "Bốc xếp 3PL" : CARRIER_KIND_LABEL[k]}</div>
            <div className="tabular-nums">{formatVND(lines.filter((l) => l.kind === k).reduce((a, l) => a + carrierLineAmount(l), 0))}</div>
          </div>
        ))}
        <div>
          <div className="text-xs text-muted-foreground">Tổng phải trả 3PL</div>
          <div className="font-semibold tabular-nums">{formatVND(total)}</div>
        </div>
      </div>
    </>
  );
}
