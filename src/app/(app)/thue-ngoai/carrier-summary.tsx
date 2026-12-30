"use client";
import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { formatNumber, formatVND } from "@/lib/format";
import { downloadXlsx } from "@/lib/xlsx-client";
import { ReportGrid, type ReportColumn } from "@/components/grid/report-grid";
import type { TableViewConfig } from "@/lib/entities/types";
import { NONE, SUM_KEYS, summarizeByCarrier, type CarrierPaid, type SumRow } from "@/lib/finance/carrier-summary";
import { useRcLive } from "@/app/(app)/bao-cao/nhap-thu-chi/rc-live";

const money = (n: number) => (n ? formatNumber(n) : "");

/**
 * Tab "Tổng hợp theo nhà xe" của Xe thuê ngoài 3PL: số liệu lấy đúng từ bảng Nhập doanh thu và chi phí
 * (cùng hàm tính, cùng bộ lọc ngày nhận hàng), gộp theo nhà xe. Bấm một dòng để xem chi tiết chuyến của nhà xe đó.
 */
export function CarrierSummary({ paidBy, view, detailBase, rangeText, fileTag }: { paidBy: CarrierPaid; view: TableViewConfig | null; /** Link tab Chi tiết chuyến 3PL (thêm &pl=<nhà xe>) */ detailBase: string; rangeText: string; fileTag: string }) {
  const { rows } = useRcLive();
  const router = useRouter();
  const data = useMemo(() => summarizeByCarrier(rows, paidBy), [rows, paidBy]);

  const columns: ReportColumn<SumRow>[] = [
    { key: "name", label: "Nhà xe 3PL", width: 220, value: (r) => r.name, render: (r) => <span className="font-medium">{r.name}</span> },
    { key: "trips", label: "Số chuyến", width: 85, align: "right", kind: "number", value: (r) => r.trips, render: (r) => formatNumber(r.trips), hint: "Mỗi mã chuyến một chuyến (xe ghép 2 đơn tính 1 chuyến), như bảng Nhập doanh thu và chi phí" },
    { key: "revenue", label: "Doanh thu thu khách", width: 140, align: "right", kind: "number", tone: "rev", value: (r) => r.revenue, render: (r) => money(r.revenue), hint: "Tổng cước + phí khác thu khách của các chuyến 3PL (không gồm chi hộ)" },
    { key: "custPass", label: "Chi hộ thu khách", width: 130, align: "right", kind: "number", tone: "rev", value: (r) => r.custPass, render: (r) => money(r.custPass), defaultHidden: true },
    { key: "freight", label: "Cước trả 3PL", width: 130, align: "right", kind: "number", tone: "cost", value: (r) => r.freight, render: (r) => money(r.freight) },
    { key: "pass", label: "Chi hộ trả 3PL", width: 125, align: "right", kind: "number", tone: "cost", value: (r) => r.pass, render: (r) => money(r.pass), hint: "Nâng, hạ… nhà xe trả thay, GHA trả lại nhà xe (đã thu lại khách)" },
    { key: "other", label: "Chi phí khác 3PL", width: 120, align: "right", kind: "number", tone: "cost", value: (r) => r.other, render: (r) => money(r.other) },
    { key: "loading", label: "Chi bốc xếp", width: 110, align: "right", kind: "number", tone: "cost", value: (r) => r.loading, render: (r) => money(r.loading), hint: "Bốc xếp trả đơn vị bốc xếp (có thể là đơn vị khác nhà xe), không cộng vào Phải trả nhà xe" },
    { key: "serviceFee", label: "Phí dịch vụ GHA thu", width: 125, align: "right", kind: "number", tone: "rev", value: (r) => r.serviceFee, render: (r) => money(r.serviceFee), hint: "Phí dịch vụ GHA giữ lại của nhà xe (tab Phí dịch vụ 3PL), đã trừ vào Phải trả nhà xe và tính vào Lời / lỗ" },
    { key: "payable", label: "Phải trả nhà xe", width: 140, align: "right", kind: "number", tone: "sum", value: (r) => r.payable, render: (r) => <b>{money(r.payable)}</b>, hint: "Số thực trả = Cước trả 3PL + Chi hộ trả 3PL + Chi phí khác 3PL − Phí dịch vụ" },
    { key: "paid", label: "Đã trả", width: 125, align: "right", kind: "number", tone: "sum", value: (r) => r.paid, render: (r) => money(r.paid), hint: "Theo phiếu chi đã ghi vào công nợ nhà xe" },
    {
      key: "remaining",
      label: "Còn nợ",
      width: 130,
      align: "right",
      kind: "number",
      tone: "sum",
      value: (r) => r.remaining,
      render: (r) => (r.remaining ? <b className="text-destructive">{formatNumber(r.remaining)}</b> : ""),
      hint: "Phải trả nhà xe − Đã trả",
    },
    {
      key: "noFreight",
      label: "Chuyến chưa nhập cước 3PL",
      width: 120,
      align: "right",
      kind: "number",
      value: (r) => r.noFreight,
      render: (r) => (r.noFreight ? <span className="font-medium text-amber-700 dark:text-amber-400">{formatNumber(r.noFreight)}</span> : ""),
    },
    {
      key: "passDiff",
      label: "Chuyến chi hộ lệch",
      width: 105,
      align: "right",
      kind: "number",
      value: (r) => r.passDiff,
      render: (r) => (r.passDiff ? <span className="font-medium text-destructive">{formatNumber(r.passDiff)}</span> : ""),
      hint: "Chi hộ thu khách khác chi hộ trả 3PL (tab Chi hộ lệch 3PL ở Nhập doanh thu và chi phí)",
    },
    { key: "passDiffAmount", label: "Lệch chi hộ (khách − 3PL)", width: 130, align: "right", kind: "number", value: (r) => r.passDiffAmount, render: (r) => money(r.passDiffAmount), defaultHidden: true },
    {
      key: "profit",
      label: "Lời / lỗ",
      width: 125,
      align: "right",
      kind: "number",
      tone: "sum",
      value: (r) => r.profit,
      render: (r) => <span className={r.profit < 0 ? "text-destructive" : undefined}>{money(r.profit)}</span>,
      hint: "Doanh thu − chi phí thực trả, đã trừ phí dịch vụ 3PL (như cột Lời / lỗ của Nhập doanh thu và chi phí)",
    },
  ];

  const total = (list: SumRow[], k: (typeof SUM_KEYS)[number]) => list.reduce((a, r) => a + r[k], 0);

  return (
    <ReportGrid
      tableKey="carrier_rc_summary"
      rows={data}
      columns={columns}
      view={view}
      getRowId={(r) => r.id}
      defaultPinned={["name"]}
      searchPlaceholder="Tìm nhà xe…"
      emptyText={`Không có chuyến xe thuê ngoài nào nhận hàng ${rangeText}.`}
      rowTitle="Bấm để xem chi tiết chuyến của nhà xe này"
      onRowClick={(r) => (r.id.startsWith("name:") || r.id === NONE ? undefined : router.push(`${detailBase}&pl=${r.id}`))}
      footer={(list) =>
        list.length ? { name: `Cộng ${formatNumber(list.length)} nhà xe`, ...Object.fromEntries(SUM_KEYS.map((k) => [k, formatNumber(total(list, k))])) } : null
      }
      onExport={(cols, list) =>
        downloadXlsx({
          filename: `Tong-hop-xe-thue-ngoai-3PL-${fileTag}.xlsx`,
          sheet: "Tổng hợp 3PL",
          title: `TỔNG HỢP XE THUÊ NGOÀI 3PL THEO NHÀ XE – Chuyến nhận hàng ${rangeText}`,
          subtitle: `Số liệu từ bảng Nhập doanh thu và chi phí · Phải trả nhà xe ${formatVND(total(list, "payable"))}`,
          columns: cols.map((c) => ({ label: c.label, width: c.width, numeric: c.align === "right" })),
          rows: list.map((r) => cols.map((c) => c.value(r) ?? "")),
          footer: cols.map((c, k) => ((SUM_KEYS as readonly string[]).includes(c.key) ? total(list, c.key as (typeof SUM_KEYS)[number]) : k === 0 ? "Cộng" : "")),
        })
      }
    />
  );
}

/** Thẻ số liệu trên cùng, tính từ cùng dữ liệu (cập nhật ngay khi gõ ở tab Chi tiết chuyến) */
export function CarrierKpis({ paidBy }: { paidBy: CarrierPaid }) {
  const { rows } = useRcLive();
  const data = useMemo(() => summarizeByCarrier(rows, paidBy), [rows, paidBy]);
  const t = (k: (typeof SUM_KEYS)[number]) => data.reduce((a, r) => a + r[k], 0);
  return (
    <div className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-5">
      <Kpi label="Chuyến 3PL" value={formatNumber(t("trips"))} note={`${data.length} nhà xe · Doanh thu ${formatVND(t("revenue"))}`} />
      <Kpi label="Phải trả nhà xe" value={formatVND(t("payable"))} note={`Cước ${formatVND(t("freight"))} · chi hộ ${formatVND(t("pass"))}${t("serviceFee") ? ` · trừ phí dịch vụ ${formatVND(t("serviceFee"))}` : ""}`} className="text-orange-700 dark:text-orange-400" />
      <Kpi label="Đã trả" value={formatVND(t("paid"))} note="Theo phiếu chi đã ghi" className="text-emerald-700 dark:text-emerald-400" />
      <Kpi label="Còn nợ nhà xe" value={formatVND(t("remaining"))} note={`Bốc xếp riêng ${formatVND(t("loading"))}`} className={t("remaining") ? "text-destructive" : undefined} />
      <Kpi
        label="Chưa nhập cước 3PL / lệch chi hộ"
        value={`${formatNumber(t("noFreight"))} / ${formatNumber(t("passDiff"))}`}
        note={`Lời / lỗ chuyến 3PL ${formatVND(t("profit"))}`}
        className={t("noFreight") || t("passDiff") ? "text-amber-700 dark:text-amber-400" : undefined}
      />
    </div>
  );
}

function Kpi({ label, value, note, className }: { label: string; value: string; note: string; className?: string }) {
  return (
    <div className="rounded-lg border bg-card px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-lg font-bold tabular-nums ${className ?? ""}`}>{value}</div>
      <div className="truncate text-[11px] text-muted-foreground">{note}</div>
    </div>
  );
}
