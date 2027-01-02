"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ReferenceSelect } from "@/components/entities/reference-select";
import { applySupplierFuel, carrierLineAmount, CarrierLinesEditor, loadingLine, type CarrierLine, type CustomerPassThrough } from "@/components/finance/carrier-lines";
import { supplierFuelPct } from "@/lib/finance/carrier-actions";
import type { CarrierFormOptions } from "@/lib/finance/carrier-form-options";
import { formatNumber } from "@/lib/format";

/**
 * Chi phí trả 3PL của chuyến đang tạo: nhập cùng lúc với cước khách, lưu đơn xong ghi luôn vào chuyến
 * (saveCarrierCosts) nên không phải mở lại khung Nhập cước. Xe nội bộ chỉ mở khi có bốc xếp 3PL.
 */
export function CarrierCostPanel({
  idPrefix,
  lines,
  onLines,
  is3pl,
  supplierId,
  options,
  tripTons,
  customerPassThrough,
  savedSupplierId,
  rateNote,
}: {
  /** Dòng nhắc giá trả 3PL theo tuyến */
  rateNote?: ReactNode;
  /** Chuyến đã có khoản 3PL: nhà xe đang lưu, giữ nguyên % dầu đã nhập tới khi đổi nhà xe */
  savedSupplierId?: string;
  idPrefix: string;
  lines: CarrierLine[];
  onLines: (lines: CarrierLine[]) => void;
  is3pl: boolean;
  /** Nhà thầu 3PL đang chọn ở ô Xe */
  supplierId: string;
  options: CarrierFormOptions;
  tripTons: number;
  customerPassThrough: CustomerPassThrough[];
}) {
  const latest = useRef({ lines, onLines });
  useEffect(() => {
    latest.current = { lines, onLines };
  });
  const emit = (fn: (ls: CarrierLine[]) => CarrierLine[]) => {
    const next = fn(latest.current.lines);
    latest.current.lines = next;
    latest.current.onLines(next);
  };

  // % hỗ trợ dầu theo nhà xe (danh mục Nhà cung cấp): đổi nhà xe thì điền lại vào các dòng cước
  const [fuel, setFuel] = useState<{ id: string; pct: number | null }>({ id: "", pct: null });
  const supplierFuel = fuel.id === supplierId ? fuel.pct : null;
  const keepFuelOf = useRef(savedSupplierId);
  useEffect(() => {
    if (!supplierId) return;
    let alive = true;
    supplierFuelPct(supplierId).then((r) => {
      if (!alive) return;
      const pct = r.ok ? (r.data ?? null) : null;
      setFuel({ id: supplierId, pct });
      if (keepFuelOf.current === supplierId) return;
      keepFuelOf.current = undefined;
      emit((ls) => applySupplierFuel(ls, pct, "all"));
    });
    return () => {
      alive = false;
    };
  }, [supplierId]);

  // Chi hộ hai phía phải bằng nhau (SQL 9056): lệch thì nhắc trước khi lưu
  const diffs = customerPassThrough.flatMap((f) => {
    const paid = lines.filter((l) => l.kind === "pass_through" && l.fee_type_id === f.fee_type_id).reduce((a, l) => a + carrierLineAmount(l), 0);
    return paid > 0 && paid !== f.amount ? [`${f.name}: thu khách ${formatNumber(f.amount)}, trả 3PL ${formatNumber(paid)}`] : [];
  });

  if (!is3pl && !lines.length)
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed p-2.5 text-sm text-muted-foreground">
        <Truck className="size-4" />
        <span>
          <b className="text-foreground">Phí trả 3PL:</b> chọn “Xe 3-PL” ở ô Xe để nhập cước, chi hộ trả nhà xe. Xe nội bộ thuê bốc xếp ngoài thì bấm:
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!options.loadingFeeTypes.length}
          onClick={() => emit((ls) => [...ls, loadingLine(options.loadingFeeTypes, tripTons, options.loadingUnitPrice)])}
        >
          Nhập bốc xếp 3PL
        </Button>
      </div>
    );

  return (
    <fieldset className="min-w-0 space-y-2 rounded-lg border border-violet-300 bg-violet-50/40 p-3 dark:border-violet-900 dark:bg-violet-950/20">
      <legend className="flex items-center gap-1.5 px-1 text-sm font-semibold">
        <Truck className="size-4" /> Phí trả 3PL
      </legend>
      {is3pl ? (
        <div className="grid items-center gap-2 text-sm sm:grid-cols-[auto_minmax(0,20rem)_1fr]">
          <label htmlFor={`${idPrefix}supplier`}>Nhà xe nhận tiền</label>
          <ReferenceSelect key={supplierId} id={`${idPrefix}supplier`} refKey="suppliers" value={supplierId} onChange={() => {}} disabled allowQuickCreate={false} />
          <span className={supplierId ? "text-xs text-muted-foreground" : "text-xs text-amber-700"}>
            {!supplierId
              ? "Chọn Nhà thầu 3PL ở ô Xe phía trên trước khi lưu."
              : supplierFuel !== null
                ? `Theo nhà thầu ở ô Xe. Nhà xe có hỗ trợ dầu ${formatNumber(supplierFuel)}%, tự tính vào dòng Cước 3PL.`
                : "Theo nhà thầu đã chọn ở ô Xe."}
          </span>
        </div>
      ) : null}
      {rateNote}
      <CarrierLinesEditor
        lines={lines}
        onLines={emit}
        supplierFuel={supplierFuel}
        loadingTypes={options.loadingFeeTypes}
        loadingUnitPrice={options.loadingUnitPrice}
        tripTons={tripTons}
        customerPassThrough={customerPassThrough}
        idPrefix={idPrefix}
        footNote="Để trống thì không lưu, vẫn nhập sau được. Bấm nút Lưu cuối trang là lưu luôn phí này và cập nhật công nợ phải trả nhà xe."
      />
      {diffs.length ? (
        <p role="status" className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <b>Chi hộ đang lệch.</b> {diffs.join("; ")}. Phần mềm luôn giữ hai bên bằng nhau, nên sửa cho khớp trước khi lưu.
        </p>
      ) : null}
    </fieldset>
  );
}
