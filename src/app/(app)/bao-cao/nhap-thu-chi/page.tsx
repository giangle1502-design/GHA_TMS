import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requirePagePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { formatDate, formatVND } from "@/lib/format";
import { loadTableView } from "@/lib/entities/server";
import type { ShipmentListRow } from "@/lib/shipments";
import { applyShipmentFilters, carrierName, carrierOptions, parseShipmentFilters } from "@/lib/shipments-query";
import { loadRevenueCost } from "@/lib/finance/revenue-cost";
import type { RcRow } from "@/lib/finance/revenue-cost-types";
import { PageHeader } from "@/components/layout/page-header";
import { CompactDensity } from "@/components/layout/compact-density";
import { Card, CardContent } from "@/components/ui/card";
import { TabLink } from "@/components/dispatch/tab-link";
import { ShipmentFilterBar } from "@/app/(app)/chuyen-xe/filter-bar";
import { RevenueCostGrid } from "./revenue-cost-grid";

export const metadata: Metadata = { title: "Nhập doanh thu và chi phí" };

const MAX_ROWS = 2000;
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const TABS = [
  { key: "", label: "Tất cả" },
  { key: "chua-thu", label: "Chưa nhập doanh thu" },
  { key: "chua-chi", label: "Chưa nhập chi phí" },
  { key: "3pl", label: "Xe thuê ngoài 3PL" },
  { key: "lo", label: "Chuyến lỗ" },
] as const;
const MATCH: Record<string, (r: RcRow) => boolean> = {
  "": () => true,
  "chua-thu": (r) => !r.hasRevenue,
  "chua-chi": (r) => !r.hasCost,
  "3pl": (r) => r.is3pl,
  lo: (r) => r.hasRevenue && r.profit < 0,
};

/**
 * Báo cáo → Nhập doanh thu và chi phí (làm theo Khánh Hà TMS): mọi chuyến nhận hàng trong khoảng ngày,
 * mỗi mã chuyến một dòng; gõ thẳng các khoản thu khách / chi ra vào ô, hoặc xuất Excel, sửa rồi nhập lại (có bước kiểm tra).
 */
export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const me = await requirePagePermission("reports.view", "receivables.view", "expenses.view");
  // Tài khoản khách hàng không xem được chi phí, cước 3PL
  if (!me.permissions.has("carriers.view")) redirect("/khong-co-quyen");
  const raw = await searchParams;
  const f = parseShipmentFilters(raw);
  const loc = TABS.some((t) => t.key === one(raw.loc)) ? (one(raw.loc) as string) : "";
  const supabase = await createClient();

  const [listRes, view, carriers, plName] = await Promise.all([
    applyShipmentFilters(supabase.from("shipment_list").select("*"), { ...f, tt: "" })
      .neq("status", "cancelled")
      .order("pickup_at")
      .order("shipment_code")
      .limit(MAX_ROWS),
    loadTableView(supabase, "revenue_cost_entry", me.id),
    carrierOptions(supabase, f),
    f.pl ? carrierName(supabase, f.pl) : Promise.resolve(""),
  ]);
  if (listRes.error) throw listRes.error;
  const list = (listRes.data ?? []) as ShipmentListRow[];
  // Đơn ghép chung xe: lấy thêm chuyến cùng nhóm nằm ngoài bộ lọc để gộp đủ 1 dòng
  const groupIds = [...new Set(list.map((r) => r.load_group_id).filter((x): x is string => Boolean(x)))];
  if (groupIds.length) {
    const have = new Set(list.map((r) => r.id));
    const { data: more } = await supabase.from("shipment_list").select("*").in("load_group_id", groupIds.slice(0, 300)).neq("status", "cancelled");
    for (const m of (more ?? []) as ShipmentListRow[]) if (!have.has(m.id)) list.push(m);
  }
  const { rows: all, feeCols } = await loadRevenueCost(supabase, list, { canView3pl: true });
  const rows = all.filter(MATCH[loc]);
  const sum = (k: "revenue" | "cost" | "expPending" | "passThrough" | "profit") => rows.reduce((a, r) => a + r[k], 0);
  const missing = all.filter((r) => !r.hasRevenue || !r.hasCost).length;

  const href = (k: string) => {
    const p = new URLSearchParams({ tu: f.tu, den: f.den });
    if (f.kh) p.set("kh", f.kh);
    if (f.pl) p.set("pl", f.pl);
    if (f.q) p.set("q", f.q);
    if (k) p.set("loc", k);
    return `/bao-cao/nhap-thu-chi?${p.toString()}`;
  };
  const rangeText = f.tu === f.den ? `ngày ${formatDate(f.tu)}` : `từ ${formatDate(f.tu)} đến ${formatDate(f.den)}`;
  const has = (k: string) => me.permissions.has(k as never);
  const canEdit = has("shipments.update") || has("dispatch.update") || has("receivables.create");

  return (
    <>
      <CompactDensity />
      <PageHeader
        title="Nhập doanh thu và chi phí"
        description={`Chuyến nhận hàng ${rangeText}, mỗi mã chuyến một dòng (xe ghép một giá). Bấm vào ô để gõ số (Enter lưu và xuống dòng, Esc thôi). Xuất Excel, sửa trong Excel rồi Nhập Excel để cập nhật ngược lại, có bước kiểm tra trước khi ghi.`}
      />
      <div className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-5">
        <Kpi label="Doanh thu" value={formatVND(sum("revenue"))} note={`${rows.length} chuyến đang xem`} className="text-emerald-700 dark:text-emerald-400" />
        <Kpi label="Chi phí" value={formatVND(sum("cost"))} note={sum("expPending") ? `Thêm ${formatVND(sum("expPending"))} chờ duyệt` : "Chi phí chuyến đã duyệt + 3PL + bốc xếp"} className="text-orange-700 dark:text-orange-400" />
        <Kpi label="Lời / lỗ" value={formatVND(sum("profit"))} note="Chưa trừ chi phí xe chia về" className={sum("profit") < 0 ? "text-destructive" : "text-primary"} />
        <Kpi label="Chi hộ thu khách" value={formatVND(sum("passThrough"))} note="Không tính lời/lỗ" />
        <Kpi label="Chuyến chưa nhập đủ" value={`${missing} / ${all.length}`} note="Thiếu doanh thu hoặc chi phí" className={missing ? "text-amber-700 dark:text-amber-400" : undefined} />
      </div>

      <ShipmentFilterBar filters={{ ...f, tt: "" }} carriers={carriers} carrierName={plName} basePath="/bao-cao/nhap-thu-chi" keep={{ loc }} />

      <Card className="gap-0 overflow-hidden py-0">
        <div className="flex flex-wrap gap-1 border-b px-4 py-3" role="tablist">
          {TABS.map((x) => (
            <TabLink
              key={x.key}
              href={href(x.key)}
              active={loc === x.key}
              label={x.label}
              count={all.filter(MATCH[x.key]).length}
              tone={x.key === "chua-thu" || x.key === "chua-chi" ? "warning" : x.key === "lo" ? "destructive" : undefined}
            />
          ))}
        </div>
        <CardContent className="border-b px-4 py-2 text-xs text-muted-foreground">
          Tiêu đề <b className="text-emerald-700 dark:text-emerald-400">xanh lá</b> = doanh thu thu khách, <b className="text-orange-700 dark:text-orange-400">cam</b> = chi phí chi ra,{" "}
          <b className="text-sky-800 dark:text-sky-300">xanh dương</b> = tổng hợp. Ô có viền chấm khi rê chuột là ô gõ được; ô &quot;—&quot; là không áp dụng (ví dụ cước 3PL với xe nội bộ). Phí khác, bốc xếp, chi phí chuyến… bật thêm ở nút Cột. Nút{" "}
          <b>Nhập cước</b> cuối dòng mở khung nhập đủ (bảng giá, nhiều dòng phí, bốc xếp nhiều đơn vị).
        </CardContent>
        {list.length >= MAX_ROWS ? <p className="border-b bg-amber-50 px-4 py-2 text-xs dark:bg-amber-950">Chỉ hiển thị {MAX_ROWS} chuyến đầu tiên. Thu hẹp khoảng ngày hoặc thêm điều kiện lọc.</p> : null}
        <RevenueCostGrid
          rows={rows}
          feeCols={feeCols}
          view={view}
          canEdit={canEdit}
          exportName={{ filename: `doanh-thu-chi-phi-${f.tu}_${f.den}`, title: `NHẬP DOANH THU VÀ CHI PHÍ – Chuyến nhận hàng ${rangeText}` }}
          emptyText={loc ? "Không có chuyến nào trong mục này." : `Chưa có chuyến nào nhận hàng ${rangeText}.`}
        />
      </Card>
    </>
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
