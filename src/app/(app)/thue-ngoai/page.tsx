import type { Metadata } from "next";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { AlertTriangle, Banknote, HandCoins, Receipt, ScrollText, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requirePagePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/layout/page-header";
import { CompactDensity } from "@/components/layout/compact-density";
import { Card, CardContent } from "@/components/ui/card";
import { EntityListSection, resolveEntityTabs } from "@/components/entities/entity-list-section";
import { BulkCarrierPayDialog } from "@/components/finance/carrier-dialogs";
import { formatNumber, formatVND, todayVN } from "@/lib/format";
import { toneVar, type Tone } from "@/lib/tones";
import { formatDate } from "@/lib/format";
import { loadTableView } from "@/lib/entities/server";
import type { ShipmentListRow } from "@/lib/shipments";
import { applyShipmentFilters, carrierName, carrierOptions, parseShipmentFilters, shipmentIdsByContainer } from "@/lib/shipments-query";
import { loadRevenueCost } from "@/lib/finance/revenue-cost";
import { ShipmentFilterBar } from "@/app/(app)/chuyen-xe/filter-bar";
import { RevenueCostGrid } from "@/app/(app)/bao-cao/nhap-thu-chi/revenue-cost-grid";
import { RcLiveProvider } from "@/app/(app)/bao-cao/nhap-thu-chi/rc-live";
import { CarrierKpis, CarrierSummary } from "./carrier-summary";
import { ServiceFeeTab, type ServiceFeeRate } from "./service-fee-tab";
import type { CarrierPaid } from "@/lib/finance/carrier-summary";

export const metadata: Metadata = { title: "Xe thuê ngoài 3PL" };

type Row = {
  report_month: string;
  pay_status: string;
  carrier_freight: number;
  carrier_pass_through: number;
  carrier_total: number;
  paid_amount: number;
  remaining_amount: number;
  overdue_days: number;
};

type SP = Record<string, string | string[] | undefined>;
const MAX_ROWS = 2000;
const RC_TABS = new Set(["tong-hop", "chuyen-3pl", "phi-dich-vu"]);
const VIEW_KEY: Record<string, string> = { "tong-hop": "carrier_rc_summary", "chuyen-3pl": "carrier_rc_entry", "phi-dich-vu": "carrier_service_fee" };

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const me = await requirePagePermission("reports.view", "receivables.view");
  const sp = await searchParams;
  const supabase = await createClient();
  const canRc = me.permissions.has("carriers.view");
  const f = parseShipmentFilters(sp);
  const keep: Record<string, string> = { tu: f.tu, den: f.den };
  if (f.kh) keep.kh = f.kh;
  if (f.pl) keep.pl = f.pl;
  if (f.q) keep.q = f.q;

  const { active, nav } = await resolveEntityTabs({
    basePath: "/thue-ngoai",
    searchParams: sp,
    keep,
    tabs: [
      ...(canRc ? [{ key: "tong-hop", label: "Tổng hợp theo nhà xe", custom: true }, { key: "chuyen-3pl", label: "Chi tiết chuyến 3PL", custom: true }, { key: "phi-dich-vu", label: "Phí dịch vụ 3PL", custom: true }] : []),
      { key: "report_carrier_trips", label: "Công nợ từng chuyến" },
      { key: "report_carrier_by_supplier", label: "Công nợ theo tháng" },
    ],
  });

  const header = (
    <PageHeader
      title="Xe thuê ngoài 3PL"
      description="Tổng hợp chuyến xe thuê ngoài lấy đúng số liệu từ bảng Nhập doanh thu và chi phí (cùng cách tính, cùng ngày nhận hàng): cước, chi hộ, chi phí khác trả nhà xe, đã trả, còn nợ. Gõ số ngay ở tab Chi tiết chuyến 3PL hoặc ở Nhập doanh thu và chi phí, hai nơi luôn khớp. In bảng kê gửi nhà xe: nút “Bảng kê 3PL”."
      actions={
        <div className="flex flex-wrap gap-2">
          {canRc ? (
            <Button asChild variant="outline">
              <Link href={`/bao-cao/nhap-thu-chi?${new URLSearchParams({ ...keep, loc: "3pl" }).toString()}`} title="Mở bảng Nhập doanh thu và chi phí, tab Xe thuê ngoài 3PL, cùng khoảng ngày">
                <Receipt /> Nhập doanh thu và chi phí
              </Link>
            </Button>
          ) : null}
          {canRc ? (
            <Button asChild>
              <Link href="/thue-ngoai/bang-ke" title="Bảng kê theo nhà xe 3PL: tick chuyến, cộng dồn tiền, in / xuất Excel">
                <ScrollText /> Bảng kê 3PL
              </Link>
            </Button>
          ) : null}
          {me.permissions.has("receivables.pay") ? <BulkCarrierPayDialog /> : null}
        </div>
      }
    />
  );

  if (active && RC_TABS.has(active)) {
    // Cùng nguồn với Báo cáo → Nhập doanh thu và chi phí: chuyến nhận hàng trong khoảng ngày, mỗi mã chuyến một dòng
    const qIds = f.q ? await shipmentIdsByContainer(supabase, f) : [];
    const [listRes, view, carriers, plName, rates] = await Promise.all([
      applyShipmentFilters(supabase.from("shipment_list").select("*"), { ...f, tt: "" }, { qIds })
        .neq("status", "cancelled")
        .order("pickup_at")
        .order("shipment_code")
        .limit(MAX_ROWS),
      loadTableView(supabase, VIEW_KEY[active], me.id),
      carrierOptions(supabase, f),
      f.pl && f.pl !== "3pl" && f.pl !== "noi-bo" ? carrierName(supabase, f.pl) : Promise.resolve(""),
      active === "phi-dich-vu" ? loadServiceFeeRates(supabase) : Promise.resolve(null),
    ]);
    if (listRes.error) throw listRes.error;
    const list = (listRes.data ?? []) as ShipmentListRow[];
    const groupIds = [...new Set(list.map((r) => r.load_group_id).filter((x): x is string => Boolean(x)))];
    if (groupIds.length) {
      const have = new Set(list.map((r) => r.id));
      const { data: more } = await supabase.from("shipment_list").select("*").in("load_group_id", groupIds.slice(0, 300)).neq("status", "cancelled");
      for (const m of (more ?? []) as ShipmentListRow[]) if (!have.has(m.id)) list.push(m);
    }
    const { rows: all, feeCols } = await loadRevenueCost(supabase, list, { canView3pl: true });
    const rows = all.filter((r) => r.is3pl);
    const paidBy = await loadCarrierPaid(supabase, rows.flatMap((r) => r.ids));

    const rangeText = f.tu === f.den ? `ngày ${formatDate(f.tu)}` : `từ ${formatDate(f.tu)} đến ${formatDate(f.den)}`;
    const { pl: _pl, ...keepNoPl } = keep;
    void _pl;
    const detailBase = `/thue-ngoai?${new URLSearchParams({ ...keepNoPl, tab: "chuyen-3pl" }).toString()}`;
    const has = (k: string) => me.permissions.has(k as never);
    const canEdit = has("shipments.update") || has("dispatch.update") || has("receivables.create");

    return (
      <RcLiveProvider rows={rows}>
        <CompactDensity />
        {header}
        <CarrierKpis paidBy={paidBy} />
        <ShipmentFilterBar filters={{ ...f, tt: "" }} carriers={carriers} carrierName={plName} basePath="/thue-ngoai" keep={{ tab: active }} />
        {nav}
        {list.length >= MAX_ROWS ? <p className="mb-2 rounded bg-amber-50 px-4 py-2 text-xs dark:bg-amber-950">Chỉ lấy {MAX_ROWS} chuyến đầu tiên. Thu hẹp khoảng ngày hoặc thêm điều kiện lọc.</p> : null}
        <Card className="gap-0 overflow-hidden py-0">
          <CardContent className="border-b px-4 py-2 text-xs text-muted-foreground">
            {active === "tong-hop" ? (
              <>
                Số liệu tổng hợp từ bảng <b>Nhập doanh thu và chi phí</b> (chỉ chuyến xe thuê ngoài, nhận hàng {rangeText}), gộp theo nhà xe. <b>Phải trả nhà xe</b> = Cước trả 3PL + Chi hộ trả 3PL + Chi phí khác 3PL − Phí dịch vụ GHA thu; bốc xếp để
                riêng. Bấm một dòng để xem chi tiết chuyến của nhà xe đó.
              </>
            ) : active === "phi-dich-vu" ? (
              <>
                <b>Phí dịch vụ</b> = % × (cước trả 3PL gồm hỗ trợ dầu + phụ thu vé cảng, hạ rỗng xa, neo), không tính trên chi hộ, bốc xếp. Phí được trừ vào công nợ nhà xe, hiện trên Bảng kê 3PL, và <b>Lời / lỗ</b> tính theo số thực trả. Chuyến nhận hàng {rangeText}.
              </>
            ) : (
              <>
                Đúng bảng <b>Nhập doanh thu và chi phí</b>, chỉ chuyến xe thuê ngoài: bấm ô để gõ số, tự lưu, hai nơi luôn khớp. Chọn nhà xe ở ô lọc 3PL phía trên để xem riêng một nhà xe.
              </>
            )}
          </CardContent>
          {active === "tong-hop" ? (
            <CarrierSummary paidBy={paidBy} view={view} detailBase={detailBase} rangeText={rangeText} fileTag={`${f.tu}_${f.den}`} />
          ) : active === "phi-dich-vu" ? (
            <ServiceFeeTab rates={rates} view={view} canEdit={canEdit} paidBy={paidBy} rangeText={rangeText} fileTag={`${f.tu}_${f.den}`} />
          ) : (
            <RevenueCostGrid
              tableKey="carrier_rc_entry"
              feeCols={feeCols}
              view={view}
              canEdit={canEdit}
              exportName={{ filename: `xe-thue-ngoai-3pl-${f.tu}_${f.den}`, title: `XE THUÊ NGOÀI 3PL – DOANH THU VÀ CHI PHÍ – Chuyến nhận hàng ${rangeText}` }}
              emptyText={`Không có chuyến xe thuê ngoài nào nhận hàng ${rangeText}.`}
            />
          )}
        </Card>
      </RcLiveProvider>
    );
  }

  const { data, error } = await supabase
    .from("report_carrier_trips")
    .select("report_month, pay_status, carrier_freight, carrier_pass_through, carrier_total, paid_amount, remaining_amount, overdue_days")
    .limit(20000);
  if (error) throw error;
  const rows = (data ?? []) as Row[];
  const month = `${todayVN().slice(0, 7)}-01`;
  const cur = rows.filter((r) => r.report_month === month);
  const sum = (rs: Row[], k: keyof Row) => rs.reduce((a, r) => a + Number(r[k] ?? 0), 0);
  const overdue = rows.filter((r) => Number(r.overdue_days) > 0);
  const noCost = rows.filter((r) => r.pay_status === "no_cost").length;

  return (
    <>
      <CompactDensity />
      {header}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-5 [&>*]:min-w-0">
        <Kpi icon={Truck} tone="blue" label="Chuyến 3PL tháng này" value={formatNumber(cur.length)} note={`Cước ${formatVND(sum(cur, "carrier_freight"))}`} />
        <Kpi icon={Receipt} tone="amber" label="Phải trả 3PL tháng này" value={formatVND(sum(cur, "carrier_total"))} note={`Gồm chi hộ ${formatVND(sum(cur, "carrier_pass_through"))}`} />
        <Kpi icon={Banknote} tone="green" label="Đã trả 3PL (tất cả)" value={formatVND(sum(rows, "paid_amount"))} note="Theo phiếu chi đã ghi" />
        <Kpi icon={HandCoins} tone="red" label="Còn nợ nhà xe" value={formatVND(sum(rows, "remaining_amount"))} note={`${rows.filter((r) => Number(r.remaining_amount) > 0).length} chuyến chưa trả đủ`} />
        <Kpi
          icon={AlertTriangle}
          tone="purple"
          label="Quá hạn / chưa nhập"
          value={formatVND(sum(overdue, "remaining_amount"))}
          note={`${overdue.length} chuyến quá hạn · ${noCost} chuyến chưa nhập chi phí`}
        />
      </div>
      <div className="mt-6">
        {nav}
        {active ? <EntityListSection entityKey={active} searchParams={sp} revalidate="/thue-ngoai" /> : null}
      </div>
    </>
  );
}

/** Mức % phí dịch vụ theo nhà xe; null = CSDL chưa chạy SQL 9074 */
async function loadServiceFeeRates(supabase: Awaited<ReturnType<typeof createClient>>): Promise<ServiceFeeRate[] | null> {
  const { data, error } = await supabase
    .from("carrier_service_fee_rates")
    .select("id, supplier_id, from_date, pct, note, supplier:suppliers(name)")
    .order("from_date", { ascending: false })
    .limit(1000);
  if (error) return null;
  return ((data ?? []) as unknown as { id: string; supplier_id: string; from_date: string; pct: number | string; note: string | null; supplier: { name: string } | null }[])
    .map((r) => ({ id: r.id, supplierId: r.supplier_id, supplierName: r.supplier?.name ?? "", fromDate: r.from_date, pct: Number(r.pct), note: r.note ?? "" }))
    .sort((a, b) => a.supplierName.localeCompare(b.supplierName, "vi") || b.fromDate.localeCompare(a.fromDate));
}

/** Công nợ phải trả nhà xe theo chuyến (đã trả) — đọc từng phần 200 chuyến, chạy song song */
async function loadCarrierPaid(supabase: Awaited<ReturnType<typeof createClient>>, ids: string[]): Promise<CarrierPaid> {
  const parts = Array.from({ length: Math.ceil(ids.length / 200) }, (_, i) => ids.slice(i * 200, i * 200 + 200));
  const res = await Promise.all(
    parts.map((p) => supabase.from("payables").select("shipment_id, amount, paid_amount").in("shipment_id", p).eq("kind", "carrier").neq("status", "cancelled")),
  );
  const out: CarrierPaid = {};
  for (const { data } of res)
    for (const r of (data ?? []) as { shipment_id: string; amount: number | string; paid_amount: number | string }[]) {
      const o = out[r.shipment_id] ?? { amount: 0, paid: 0 };
      o.amount += Number(r.amount) || 0;
      o.paid += Number(r.paid_amount) || 0;
      out[r.shipment_id] = o;
    }
  return out;
}

function Kpi({ icon: Icon, tone, label, value, note }: { icon: LucideIcon; tone: Tone; label: string; value: string; note: string }) {
  return (
    <Card className="h-full">
      <CardContent>
        <div className="flex items-start justify-between gap-2">
          <div className="pt-0.5 text-sm text-muted-foreground">{label}</div>
          <div className="flex size-9 shrink-0 items-center justify-center rounded-xl text-white shadow-sm sm:size-10" style={{ background: toneVar(tone) }}>
            <Icon className="size-5" />
          </div>
        </div>
        <div className="-mt-1 text-xl font-bold tabular-nums sm:text-2xl">{value}</div>
        <div className="mt-1 text-xs text-muted-foreground">{note}</div>
      </CardContent>
    </Card>
  );
}
