import Link from "next/link";
import type { ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatDate, formatNumber, formatVND } from "@/lib/format";
import { CarrierCostsDialog, type CarrierCost, type CustomerPassThrough } from "@/components/finance/carrier-dialogs";
import { CARRIER_KIND_LABEL, type CarrierKind } from "@/lib/finance/carrier-kind";

export type CarrierPayable = {
  id: string;
  code: string;
  amount: number;
  paid_amount: number;
  status: string;
  due_date: string;
  invoice_no: string | null;
};

const PAY: Record<string, { label: string; variant: "warning" | "info" | "success" | "outline" }> = {
  open: { label: "Chưa trả", variant: "warning" },
  partial: { label: "Trả một phần", variant: "info" },
  paid: { label: "Đã trả đủ", variant: "success" },
};

/** Khung "Chi phí trả 3PL": cước, chi hộ, chi phí khác phải trả nhà xe và tình trạng thanh toán */
export function CarrierCard(props: {
  shipmentId: string;
  code: string;
  outsourced: boolean;
  supplierId: string | null;
  supplierName: string | null;
  costs: CarrierCost[];
  payable: CarrierPayable | null;
  /** Phí dịch vụ GHA giữ lại của nhà xe */
  serviceFee?: { pct: number; base_amount: number; amount: number } | null;
  /** Công nợ bốc xếp của các đơn vị 3PL khác nhà xe */
  loadingPayables: (CarrierPayable & { supplier_id: string | null })[];
  loadingFeeTypes: { id: string; name: string }[];
  loadingUnitPrice: number;
  tripTons: number;
  canSeePayable: boolean;
  customerPassThrough: CustomerPassThrough[];
  canEdit: boolean;
}) {
  const total = props.costs.reduce((a, c) => a + Number(c.amount), 0);
  const fee = Number(props.serviceFee?.amount ?? 0);
  const vendorName = (c: CarrierCost) => (c.supplier_id ? (c.supplier?.name ?? "đơn vị khác") : null);
  const sum = (k: CarrierKind) => props.costs.filter((c) => c.cost_kind === k).reduce((a, c) => a + Number(c.amount), 0);
  const p = props.payable;
  const pay = p ? (PAY[p.status] ?? null) : null;
  return (
    <Card className="lg:col-span-3" id="chi-phi-3pl">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <CardTitle className="text-base">Chi phí trả 3PL (xe thuê ngoài)</CardTitle>
          <p className="text-xs text-muted-foreground">
            Nhà xe: <b className="text-foreground">{props.supplierName ?? "chưa chọn"}</b>
            {!props.outsourced ? " · xe của chuyến không đánh dấu Thuê ngoài 3PL" : ""}
          </p>
        </div>
        {props.canEdit ? (
          <CarrierCostsDialog
            shipmentId={props.shipmentId}
            code={props.code}
            supplierId={props.supplierId}
            supplierLabel={props.supplierName}
            invoiceNo={p?.invoice_no ?? null}
            dueDate={p?.due_date ?? null}
            costs={props.costs}
            customerPassThrough={props.customerPassThrough}
            paidAmount={Number(p?.paid_amount ?? 0)}
            loadingFeeTypes={props.loadingFeeTypes}
            loadingUnitPrice={props.loadingUnitPrice}
            tripTons={props.tripTons}
          />
        ) : null}
      </CardHeader>
      <CardContent className="grid gap-4 text-sm md:grid-cols-2">
        <div className="space-y-1">
          {props.costs.length === 0 ? (
            <p className="text-muted-foreground">
              Chưa nhập chi phí 3PL. Bấm <b>Nhập chi phí 3PL</b> để nhập cước phải trả nhà xe và các phí chi hộ nhà xe đã trả thay (nâng, hạ, cược…).
            </p>
          ) : (
            props.costs.map((c) => (
              <Line
                key={c.line_no}
                label={`${c.fee_type?.is_loading ? "Bốc xếp" : CARRIER_KIND_LABEL[c.cost_kind]}${vendorName(c) ? ` (${vendorName(c)})` : ""} · ${c.description}${c.quantity != null && c.unit_price != null ? ` · ${formatNumber(c.quantity)} × ${formatNumber(c.unit_price)}` : ""}${c.cost_kind === "freight" && c.fuel_pct ? ` + ${formatNumber(Number(c.fuel_pct))}% dầu` : ""}${c.ref_no ? ` · số ${c.ref_no}` : ""}${c.note ? ` (${c.note})` : ""}`}
                value={formatVND(c.amount)}
              />
            ))
          )}
          {props.costs.length ? (
            <div className="space-y-1 border-t pt-2">
              <Line label="Cước trả 3PL" value={formatVND(sum("freight"))} />
              <Line label="Chi hộ trả 3PL (không trừ lời/lỗ)" value={formatVND(sum("pass_through"))} />
              {sum("other") ? <Line label="Chi phí khác trả 3PL" value={formatVND(sum("other"))} /> : null}
              {fee ? (
                <Line
                  label={`Trừ phí dịch vụ ${formatNumber(Number(props.serviceFee!.pct))}% × ${formatNumber(Number(props.serviceFee!.base_amount))} (cước gồm dầu + phụ thu)`}
                  value={formatVND(-fee)}
                />
              ) : null}
              {props.costs.some((c) => c.supplier_id) ? (
                <>
                  <Line label="Trả nhà xe" value={formatVND(props.costs.filter((c) => !c.supplier_id).reduce((a, c) => a + Number(c.amount), 0) - fee)} />
                  <Line label="Trả đơn vị bốc xếp khác" value={formatVND(props.costs.filter((c) => c.supplier_id).reduce((a, c) => a + Number(c.amount), 0))} />
                </>
              ) : null}
              <Line label={fee ? "Tổng thực trả 3PL" : "Tổng phải trả 3PL"} value={<b>{formatVND(total - fee)}</b>} />
            </div>
          ) : null}
        </div>
        <div className="space-y-1">
          <div className="font-medium">Tình trạng thanh toán</div>
          {!props.canSeePayable ? (
            <p className="text-muted-foreground">Bạn không có quyền xem công nợ.</p>
          ) : !p ? (
            <p className="text-muted-foreground">{total ? "Chưa lập công nợ (chưa chọn nhà xe)." : "Chưa có công nợ: nhập chi phí 3PL thì tự lập."}</p>
          ) : (
            <>
              <Line label="Công nợ phải trả" value={<Link href="/cong-no?tab=payables" className="font-medium text-primary hover:underline">{p.code}</Link>} />
              <Line label="Trạng thái" value={pay ? <Badge variant={pay.variant}>{pay.label}</Badge> : p.status} />
              <Line label="Đã trả" value={formatVND(p.paid_amount)} />
              <Line label="Còn phải trả" value={<b>{formatVND(Number(p.amount) - Number(p.paid_amount))}</b>} />
              <Line label="Hạn trả" value={formatDate(p.due_date)} />
              {p.invoice_no ? <Line label="Số hóa đơn nhà xe" value={p.invoice_no} /> : null}
            </>
          )}
          {props.canSeePayable && props.loadingPayables.length ? (
            <div className="space-y-1 border-t pt-2">
              <div className="font-medium">Bốc xếp trả đơn vị khác</div>
              {props.loadingPayables.map((lp) => {
                const name = props.costs.find((c) => c.supplier_id === lp.supplier_id)?.supplier?.name ?? "Đơn vị bốc xếp";
                const st = PAY[lp.status];
                return (
                  <Line
                    key={lp.id}
                    label={`${name} · ${lp.code}`}
                    value={
                      <span className="inline-flex items-center gap-2">
                        {formatVND(Number(lp.amount) - Number(lp.paid_amount))}
                        {st ? <Badge variant={st.variant}>{st.label}</Badge> : null}
                      </span>
                    }
                  />
                );
              })}
            </div>
          ) : null}
          <p className="pt-1 text-xs text-muted-foreground">
            Bốc xếp theo từng đơn vị, bảng kê bốc xếp:{" "}
            <Link href="/thue-ngoai/boc-xep" className="text-primary hover:underline">
              Bốc xếp 3PL
            </Link>
            . Trả tiền ở{" "}
            <Link href="/thue-ngoai" className="text-primary hover:underline">
              Xe thuê ngoài 3PL
            </Link>{" "}
            (trả từng chuyến hoặc gộp nhiều chuyến của một nhà xe) hoặc Công nợ → Phải trả nhà cung cấp.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function Line({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="shrink-0 whitespace-nowrap tabular-nums">{value}</span>
    </div>
  );
}
