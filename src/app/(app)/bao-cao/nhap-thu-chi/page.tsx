import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requirePagePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/format";
import { loadTableView } from "@/lib/entities/server";
import type { ShipmentListRow } from "@/lib/shipments";
import { applyShipmentFilters, carrierName, carrierOptions, parseShipmentFilters, shipmentIdsByContainer } from "@/lib/shipments-query";
import { loadRevenueCost } from "@/lib/finance/revenue-cost";
import type { RcRow } from "@/lib/finance/revenue-cost-types";
import { PageHeader } from "@/components/layout/page-header";
import { CompactDensity } from "@/components/layout/compact-density";
import { Card, CardContent } from "@/components/ui/card";
import { TabLink } from "@/components/dispatch/tab-link";
import { ShipmentFilterBar } from "@/app/(app)/chuyen-xe/filter-bar";
import { RevenueCostGrid, RevenueCostKpis } from "./revenue-cost-grid";
import { RcLiveProvider } from "./rc-live";

export const metadata: Metadata = { title: "Nhập doanh thu và chi phí" };

const MAX_ROWS = 2000;
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const TABS = [
  { key: "", label: "Tất cả" },
  { key: "chua-thu", label: "Chưa nhập doanh thu" },
  { key: "chua-chi", label: "Chưa nhập chi phí" },
  { key: "chi-ho", label: "Có chi hộ chưa nhập phí" },
  { key: "3pl", label: "Xe thuê ngoài 3PL" },
  { key: "lech-chi-ho", label: "Chi hộ lệch 3PL" },
  { key: "lo", label: "Chuyến lỗ" },
] as const;
const MATCH: Record<string, (r: RcRow) => boolean> = {
  "": () => true,
  "chua-thu": (r) => !r.hasRevenue,
  "chua-chi": (r) => !r.hasCost,
  "chi-ho": (r) => r.passFlag && !r.passThrough,
  "3pl": (r) => r.is3pl,
  "lech-chi-ho": (r) => Boolean(r.passDiff),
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
  // Ô tìm kiếm tìm được cả theo Số cont (không có trong view shipment_list)
  const qIds = f.q ? await shipmentIdsByContainer(supabase, f) : [];

  const [listRes, view, carriers, plName] = await Promise.all([
    applyShipmentFilters(supabase.from("shipment_list").select("*"), { ...f, tt: "" }, { qIds })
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
    <RcLiveProvider rows={rows}>
      <CompactDensity />
      <PageHeader
        title="Nhập doanh thu và chi phí"
        description={`Chuyến nhận hàng ${rangeText}, mỗi mã chuyến một dòng (xe ghép một giá). Bấm vào ô để gõ số (Enter xong và xuống dòng, Tab sang phải, Esc thôi): số hiện ngay, hệ thống tự lưu ngầm phía sau, ô nào lưu hỏng sẽ tô đỏ. Xuất Excel, sửa trong Excel rồi Nhập Excel để cập nhật ngược lại, có bước kiểm tra trước khi ghi.`}
      />
      <RevenueCostKpis missingAll={missing} totalAll={all.length} />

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
              tone={x.key === "chua-thu" || x.key === "chua-chi" || x.key === "chi-ho" ? "warning" : x.key === "lo" || x.key === "lech-chi-ho" ? "destructive" : undefined}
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
          feeCols={feeCols}
          view={view}
          canEdit={canEdit}
          exportName={{ filename: `doanh-thu-chi-phi-${f.tu}_${f.den}`, title: `NHẬP DOANH THU VÀ CHI PHÍ – Chuyến nhận hàng ${rangeText}` }}
          emptyText={loc ? "Không có chuyến nào trong mục này." : `Chưa có chuyến nào nhận hàng ${rangeText}.`}
        />
      </Card>
    </RcLiveProvider>
  );
}
