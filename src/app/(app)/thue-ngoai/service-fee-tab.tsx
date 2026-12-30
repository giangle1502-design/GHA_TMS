"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Pencil, Percent, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ReferenceSelect } from "@/components/entities/reference-select";
import { ReportGrid, type ReportColumn } from "@/components/grid/report-grid";
import type { ActionResult } from "@/lib/auth/action";
import type { TableViewConfig } from "@/lib/entities/types";
import { parseNumberVN } from "@/lib/entities/record";
import type { CarrierPaid } from "@/lib/finance/carrier-summary";
import type { RcRow } from "@/lib/finance/revenue-cost-types";
import { formatDate, formatNumber, formatVND } from "@/lib/format";
import { downloadXlsx } from "@/lib/xlsx-client";
import { useRcLive } from "@/app/(app)/bao-cao/nhap-thu-chi/rc-live";
import { deleteServiceFeeRate, saveServiceFeeRate, setShipmentServiceFee, type ServiceFeeResult } from "./service-fee-actions";

export type ServiceFeeRate = { id: string; supplierId: string; supplierName: string; fromDate: string; pct: number; note: string };
type Draft = { id: string | null; supplierId: string; supplierName: string; fromDate: string; pct: string; note: string };

const money = (n: number) => (n ? formatNumber(n) : "");
const net = (r: RcRow) => r.c3.freight + r.c3.pass + r.c3.other - r.c3.serviceFee;
const SUMMED = ["freight", "base", "fee", "pass", "net", "paid", "revenue", "before", "profit"];

/** Tab "Phí dịch vụ 3PL": khai % theo nhà xe, xem phí từng chuyến, số thực trả và lời/lỗ sau khi trừ phí */
export function ServiceFeeTab({
  rates,
  view,
  canEdit,
  paidBy,
  rangeText,
  fileTag,
}: {
  /** null = CSDL chưa chạy SQL 9074 */
  rates: ServiceFeeRate[] | null;
  view: TableViewConfig | null;
  canEdit: boolean;
  paidBy: CarrierPaid;
  rangeText: string;
  fileTag: string;
}) {
  const router = useRouter();
  const { rows: all } = useRcLive();
  const [pending, start] = useTransition();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<ServiceFeeRate | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [pct, setPct] = useState("8");
  const [scope, setScope] = useState<"co" | "tat-ca">("co");

  const charged = useMemo(() => new Set((rates ?? []).filter((r) => r.pct > 0).map((r) => r.supplierId)), [rates]);
  // Mặc định chỉ hiện chuyến của nhà xe có thu phí (kể cả chuyến chưa nhập cước) và chuyến sửa riêng
  const rows = useMemo(
    () => all.filter((r) => r.is3pl && !r.cancelled && (scope === "tat-ca" || r.c3.serviceFee > 0 || r.c3.serviceManual || (r.carrierId && charged.has(r.carrierId)))),
    [all, scope, charged],
  );
  const picked = rows.filter((r) => sel.has(r.id));

  const run = (fn: () => Promise<ActionResult<ServiceFeeResult>>, done: string, after?: () => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error);
      const d = r.data!;
      toast.success(`${done} Đã tính lại ${formatNumber(d.updated)} chuyến.`);
      const list = (x: string[]) => `${x.slice(0, 5).join("; ")}${x.length > 5 ? "…" : ""}`;
      if (d.kept.length) toast.warning(`${formatNumber(d.kept.length)} chuyến đã trả tiền nhà xe theo số cũ nên giữ nguyên: ${list(d.kept)}`, { duration: 15000 });
      if (d.errors.length) toast.error(`${formatNumber(d.errors.length)} chuyến không tính lại được: ${list(d.errors)}`, { duration: 15000 });
      after?.();
      router.refresh();
    });

  const saveDraft = () => {
    if (!draft) return;
    const p = parseNumberVN(draft.pct, true);
    if (!draft.supplierId) return void toast.error("Chọn nhà xe 3PL.");
    if (!draft.fromDate) return void toast.error("Chọn ngày áp dụng.");
    if (p === null || Number.isNaN(p) || p < 0 || p > 100) return void toast.error("% phí dịch vụ phải từ 0 đến 100.");
    run(() => saveServiceFeeRate({ id: draft.id, supplierId: draft.supplierId, fromDate: draft.fromDate, pct: p, note: draft.note }), `Đã lưu phí dịch vụ ${formatNumber(p)}% của ${draft.supplierName}.`, () => setDraft(null));
  };
  const applyPct = (value: number | null, done: string) => run(() => setShipmentServiceFee({ shipmentIds: picked.flatMap((r) => r.ids), pct: value }), done, () => setSel(new Set()));

  const columns: ReportColumn<RcRow>[] = [
    {
      key: "pick",
      label: "Chọn",
      width: 60,
      value: () => "",
      render: (r) => (
        <input
          type="checkbox"
          className="size-4 accent-primary"
          aria-label={`Chọn ${r.code}`}
          checked={sel.has(r.id)}
          disabled={!canEdit}
          onChange={() =>
            setSel((s) => {
              const n = new Set(s);
              if (!n.delete(r.id)) n.add(r.id);
              return n;
            })
          }
        />
      ),
    },
    { key: "pickup_at", label: "Ngày nhận", width: 95, kind: "date", value: (r) => r.pickupAt.slice(0, 10), render: (r) => formatDate(r.pickupAt) },
    {
      key: "code",
      label: "Mã chuyến",
      width: 130,
      value: (r) => r.code,
      render: (r) => (
        <Link href={`/chuyen-xe/${r.id}`} className="font-medium text-primary hover:underline">
          {r.code}
        </Link>
      ),
    },
    { key: "carrier", label: "Nhà xe 3PL", width: 160, value: (r) => r.carrier || "(chưa chọn)" },
    { key: "route", label: "Tuyến đường", width: 260, value: (r) => r.route },
    { key: "cont", label: "Số cont", width: 125, value: (r) => r.containerNo },
    { key: "plate", label: "Số xe", width: 100, value: (r) => r.plate },
    { key: "freight", label: "Cước trả 3PL", width: 120, align: "right", kind: "number", tone: "cost", value: (r) => r.c3.freight, render: (r) => money(r.c3.freight), hint: "Đơn giá 3PL × SL × (1 + % dầu 3PL), chưa gồm phụ thu" },
    { key: "base", label: "Cước tính phí", width: 125, align: "right", kind: "number", tone: "cost", value: (r) => r.c3.serviceBase, render: (r) => money(r.c3.serviceBase), hint: "Cước gồm hỗ trợ dầu + phụ thu vé cảng, hạ rỗng xa, neo trả nhà xe (đúng cột Cước vận chuyển của Bảng kê 3PL)" },
    {
      key: "pct",
      label: "% phí",
      width: 95,
      align: "right",
      kind: "number",
      value: (r) => r.c3.servicePct,
      render: (r) =>
        r.c3.servicePct === null ? (
          ""
        ) : (
          <span className="inline-flex items-center gap-1">
            {r.c3.serviceManual ? <Badge variant="info">riêng</Badge> : null}
            {formatNumber(r.c3.servicePct)}%
          </span>
        ),
      hint: "Nhãn riêng = % sửa riêng cho chuyến, không theo mức chung của nhà xe",
    },
    { key: "fee", label: "Phí dịch vụ", width: 120, align: "right", kind: "number", tone: "rev", value: (r) => r.c3.serviceFee, render: (r) => <b>{money(r.c3.serviceFee)}</b> },
    { key: "pass", label: "Chi hộ trả 3PL", width: 120, align: "right", kind: "number", tone: "cost", value: (r) => r.c3.pass, render: (r) => money(r.c3.pass), defaultHidden: true },
    { key: "net", label: "Thực trả nhà xe", width: 130, align: "right", kind: "number", tone: "sum", value: net, render: (r) => <b>{money(net(r))}</b>, hint: "Cước + chi hộ + chi phí khác trả 3PL − Phí dịch vụ (bốc xếp để riêng)" },
    { key: "paid", label: "Đã trả", width: 115, align: "right", kind: "number", tone: "sum", value: (r) => paidOf(r, paidBy), render: (r) => money(paidOf(r, paidBy)) },
    { key: "revenue", label: "Doanh thu", width: 120, align: "right", kind: "number", tone: "rev", value: (r) => r.revenue, render: (r) => money(r.revenue) },
    { key: "before", label: "Lời / lỗ chưa trừ phí", width: 125, align: "right", kind: "number", tone: "sum", value: (r) => r.profit - r.c3.serviceFee, render: (r) => formatNumber(r.profit - r.c3.serviceFee), hint: "Lời / lỗ nếu trả đủ cước cho nhà xe, không thu phí dịch vụ" },
    { key: "profit", label: "Lời / lỗ thực tế", width: 125, align: "right", kind: "number", tone: "sum", value: (r) => r.profit, render: (r) => <b className={r.profit < 0 ? "text-destructive" : undefined}>{formatNumber(r.profit)}</b>, hint: "Doanh thu − chi phí thực trả (đã trừ phí dịch vụ)" },
  ];
  const total = (list: RcRow[], key: string) => {
    const c = columns.find((x) => x.key === key)!;
    return list.reduce((a, r) => a + (Number(c.value(r)) || 0), 0);
  };

  if (!rates)
    return <p className="m-4 rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Cần chạy SQL 9074 trên Supabase để dùng phí dịch vụ 3PL.</p>;

  return (
    <>
      <div className="space-y-2 border-b px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Nhà xe có thu phí dịch vụ</h2>
          {canEdit ? (
            <Button size="sm" onClick={() => setDraft({ id: null, supplierId: "", supplierName: "", fromDate: "", pct: "8", note: "" })}>
              <Plus /> Thêm nhà xe thu phí
            </Button>
          ) : null}
        </div>
        {rates.length ? (
          <ul className="flex flex-wrap gap-2">
            {rates.map((r) => (
              <li key={r.id} className="flex items-center gap-2 rounded-md border bg-card px-2.5 py-1.5 text-sm" title={r.note || undefined}>
                <span>
                  <b>{r.supplierName}</b> · {r.pct ? `${formatNumber(r.pct)}%` : "ngừng thu"} từ {formatDate(r.fromDate)}
                </span>
                {canEdit ? (
                  <>
                    <button type="button" className="text-muted-foreground hover:text-primary" aria-label={`Sửa mức phí ${r.supplierName}`} title="Sửa" onClick={() => setDraft({ ...r, pct: String(r.pct) })}>
                      <Pencil className="size-3.5" />
                    </button>
                    <button type="button" className="text-muted-foreground hover:text-destructive" aria-label={`Xóa mức phí ${r.supplierName}`} title="Xóa" onClick={() => setRemoving(r)}>
                      <Trash2 className="size-3.5" />
                    </button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Chưa khai nhà xe nào. Bấm Thêm nhà xe thu phí, chọn nhà xe, nhập 8% và ngày bắt đầu áp dụng.</p>
        )}
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <Kpi label="Phí dịch vụ GHA thu" value={formatVND(total(rows, "fee"))} note={`Trên cước ${formatVND(total(rows, "base"))}`} className="text-emerald-700 dark:text-emerald-400" />
          <Kpi label="Thực trả nhà xe" value={formatVND(total(rows, "net"))} note={`${formatNumber(rows.length)} chuyến đang hiện`} />
          <Kpi label="Lời / lỗ chưa trừ phí" value={formatVND(total(rows, "before"))} note="Nếu trả đủ cước nhà xe" />
          <Kpi label="Lời / lỗ thực tế" value={formatVND(total(rows, "profit"))} note="Theo chi phí thực trả" className={total(rows, "profit") < 0 ? "text-destructive" : undefined} />
        </div>
      </div>
      <ReportGrid
        tableKey="carrier_service_fee"
        rows={rows}
        columns={columns}
        view={view}
        getRowId={(r) => r.id}
        defaultPinned={["pick"]}
        emptyText={scope === "co" ? `Không có chuyến nào của nhà xe thu phí nhận hàng ${rangeText}.` : `Không có chuyến xe thuê ngoài nào nhận hàng ${rangeText}.`}
        footer={(list) => (list.length ? { code: `Cộng ${formatNumber(list.length)} chuyến`, ...Object.fromEntries(SUMMED.map((k) => [k, formatNumber(total(list, k))])) } : null)}
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" className="h-8" onClick={() => setScope(scope === "co" ? "tat-ca" : "co")}>
              {scope === "co" ? "Hiện mọi chuyến 3PL" : "Chỉ nhà xe thu phí"}
            </Button>
            {canEdit ? (
              <Button size="sm" variant="outline" className="h-8" disabled={!rows.length} onClick={() => setSel(picked.length === rows.length ? new Set() : new Set(rows.map((r) => r.id)))}>
                {picked.length === rows.length && rows.length ? "Bỏ chọn" : `Chọn tất cả (${formatNumber(rows.length)})`}
              </Button>
            ) : null}
            {canEdit && picked.length ? (
              <>
                <Input className="h-8 w-16 text-right" inputMode="decimal" aria-label="% phí dịch vụ cho chuyến đã chọn" value={pct} onChange={(e) => setPct(e.target.value)} />
                <Button
                  size="sm"
                  className="h-8"
                  disabled={pending}
                  onClick={() => {
                    const p = parseNumberVN(pct, true);
                    if (p === null || Number.isNaN(p) || p < 0 || p > 100) return void toast.error("% phí dịch vụ phải từ 0 đến 100.");
                    applyPct(p, `Đã đặt ${formatNumber(p)}% cho chuyến đã chọn.`);
                  }}
                >
                  {pending ? <Loader2 className="animate-spin" /> : <Percent />} Đặt % riêng {formatNumber(picked.length)} chuyến
                </Button>
                <Button size="sm" variant="outline" className="h-8" disabled={pending} onClick={() => applyPct(0, "Đã bỏ phí dịch vụ của chuyến đã chọn.")}>
                  Không thu phí
                </Button>
                <Button size="sm" variant="outline" className="h-8" disabled={pending} onClick={() => applyPct(null, "Đã trở lại mức chung của nhà xe.")}>
                  <RotateCcw /> Theo mức nhà xe
                </Button>
              </>
            ) : null}
          </div>
        }
        onExport={(cols, list) => {
          const shown = cols.filter((c) => c.key !== "pick");
          return downloadXlsx({
            filename: `Phi-dich-vu-3PL-${fileTag}.xlsx`,
            sheet: "Phí dịch vụ 3PL",
            title: `PHÍ DỊCH VỤ THU NHÀ XE 3PL – Chuyến nhận hàng ${rangeText}`,
            subtitle: `Phí dịch vụ ${formatVND(total(list, "fee"))} · Thực trả nhà xe ${formatVND(total(list, "net"))}`,
            columns: shown.map((c) => ({ label: c.label, width: c.width, numeric: c.align === "right" })),
            rows: list.map((r) => shown.map((c) => c.value(r) ?? "")),
            footer: shown.map((c, k) => (SUMMED.includes(c.key) ? total(list, c.key) : k === 0 ? "Cộng" : "")),
          });
        }}
      />

      <Dialog open={Boolean(draft)} onOpenChange={(o) => !o && !pending && setDraft(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Sửa mức phí dịch vụ" : "Thêm nhà xe thu phí dịch vụ"}</DialogTitle>
            <DialogDescription>
              Áp dụng cho mọi chuyến nhận hàng từ ngày này trở đi, kể cả chuyến đã nhập cước. Khi đổi mức %, hãy thêm dòng mới với ngày mới để chuyến cũ giữ mức cũ. Nhập 0 để ngừng thu.
            </DialogDescription>
          </DialogHeader>
          {draft ? (
            <div className="space-y-3 text-sm">
              <div className="space-y-1">
                <label htmlFor="pdv-nx" className="font-medium">Nhà xe 3PL</label>
                <ReferenceSelect id="pdv-nx" refKey="suppliers" value={draft.supplierId} initialLabel={draft.supplierName} onChange={(id, label) => setDraft((d) => d && { ...d, supplierId: id, supplierName: label })} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="pdv-pct" className="font-medium">% phí dịch vụ</label>
                  <Input id="pdv-pct" inputMode="decimal" value={draft.pct} onChange={(e) => setDraft({ ...draft, pct: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <label htmlFor="pdv-from" className="font-medium">Áp dụng từ ngày nhận hàng</label>
                  <Input id="pdv-from" type="date" value={draft.fromDate} onChange={(e) => setDraft({ ...draft, fromDate: e.target.value })} />
                </div>
              </div>
              <div className="space-y-1">
                <label htmlFor="pdv-note" className="font-medium">Ghi chú</label>
                <Input id="pdv-note" maxLength={300} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={() => setDraft(null)}>
              Hủy
            </Button>
            <Button disabled={pending} onClick={saveDraft}>
              {pending ? <Loader2 className="animate-spin" /> : null} Lưu và tính lại
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(removing)} onOpenChange={(o) => !o && !pending && setRemoving(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Xóa mức phí của {removing?.supplierName}?</DialogTitle>
            <DialogDescription>
              Các chuyến đang tính theo mức {removing ? formatNumber(removing.pct) : ""}% từ {removing ? formatDate(removing.fromDate) : ""} sẽ được tính lại theo mức trước đó, hoặc không thu phí nếu không còn mức nào. Muốn ngừng thu từ một ngày thì thêm mức 0% thay vì xóa.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={() => setRemoving(null)}>
              Hủy
            </Button>
            <Button variant="destructive" disabled={pending} onClick={() => removing && run(() => deleteServiceFeeRate(removing.id), "Đã xóa mức phí.", () => setRemoving(null))}>
              {pending ? <Loader2 className="animate-spin" /> : <Trash2 />} Xóa
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const paidOf = (r: RcRow, paidBy: CarrierPaid) => r.ids.reduce((a, id) => a + (paidBy[id]?.paid ?? 0), 0);

function Kpi({ label, value, note, className }: { label: string; value: string; note: string; className?: string }) {
  return (
    <div className="rounded-lg border bg-card px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-lg font-bold tabular-nums ${className ?? ""}`}>{value}</div>
      <div className="truncate text-[11px] text-muted-foreground">{note}</div>
    </div>
  );
}
