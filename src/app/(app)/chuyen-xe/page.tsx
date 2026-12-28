import type { Metadata } from "next";
import { Suspense } from "react";
import { StockBinReminderAsync } from "@/components/inventory/stock-bin-reminder";
import { attachPayAndContainer } from "@/lib/shipment-container";
import { loadFeeCells } from "@/lib/shipment-fee-cells";
import Link from "next/link";
import { Ban, ClipboardPaste, FileSpreadsheet, ReceiptText } from "lucide-react";
import { redirect } from "next/navigation";
import { requirePagePermission } from "@/lib/auth/session";
import { loadCustomFields, loadTableView } from "@/lib/entities/server";
import { SHIPMENT_ADV_FIELDS } from "@/lib/shipments";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { addDaysYMD, formatVND, startOfDayVN } from "@/lib/format";
import { SHIPMENT_STATUS, parseStatusSort } from "@/lib/status";
import { TONE_BADGE } from "@/lib/tones";
import type { ShipmentListRow } from "@/lib/shipments";
import { advRefLabels, applyShipmentFilters, carrierName, carrierOptions, parseShipmentFilters, shipmentCustomFields, type ShipmentFilters, shipmentIdsByContainer } from "@/lib/shipments-query";
import { PageHeader } from "@/components/layout/page-header";
import { CompactDensity } from "@/components/layout/compact-density";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { TabLink } from "@/components/dispatch/tab-link";
import { ShipmentFilterBar } from "./filter-bar";
import { ShipmentGrid } from "./shipment-grid";
import { DriverInfoButton } from "@/components/dispatch/driver-info-button";
import { ContainerOrderButton } from "@/components/dispatch/container-order-button";
import { DeliveryNoteButton } from "@/components/delivery-note/delivery-note-button";
import { isGhaYard } from "@/lib/delivery-note";
import { ExportShipmentsButton } from "./export-button";
import { ReportLinks } from "@/components/reports/report-links";

export const metadata: Metadata = { title: "Quản lý chuyến xe" };

const PAGE_SIZE = 100;
/** Điều kiện lọc nhanh "Chưa đủ chứng từ" (cùng dạng với tìm kiếm nâng cao) */
const DOC_MISSING = "document_status.neq.verified";
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
/** Tình trạng theo thứ tự quy trình (không có Đã hủy: chuyến hủy không hiện ở Quản lý chuyến) */
const STATUS_ORDER = SHIPMENT_STATUS.map((s) => s.value).filter((v) => v !== "cancelled");

type Bucket = {
  count: number;
  freight: number;
  surcharge: number;
  fuel: number;
  revenue: number;
  transport: number;
  pass_through: number;
  declaration: number;
  loading: number;
  other: number;
};
type Summary = { total: number; by_status: Record<string, Bucket> };
const MONEY_KEYS = ["transport", "pass_through", "declaration", "loading", "other"] as const;

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const supabase = await createClient();
  // Quyền người dùng và trường bổ sung đọc cùng lúc (trường bổ sung được ghi nhớ, shipmentCustomFields dùng lại)
  const [me, sp] = await Promise.all([requirePagePermission("shipments.view"), searchParams, loadCustomFields(supabase, "shipments")]);
  const custom = await shipmentCustomFields(supabase, me.permissions);
  const f = parseShipmentFilters(sp, custom.adv);
  const page = Math.max(1, Math.min(1000, Number(sp.trang) || 1));
  // Chuyến hủy không hiện ở Quản lý chuyến: xem và khôi phục ở danh sách Chuyến hủy
  if (f.tt === "cancelled") redirect(`/dieu-phoi/chuyen-huy?${new URLSearchParams({ tu: f.tu, den: f.den }).toString()}`);
  const canEdit = me.permissions.has("shipments.update") || me.permissions.has("dispatch.update");
  // Lọc, gom chuyến theo nhà xe 3PL: chỉ người có quyền xem 3PL (tài khoản khách không thấy)
  const canView3pl = me.permissions.has("carriers.view");
  if (!canView3pl) f.pl = "";
  // Ô Tìm kiếm tìm cả Số cont (cột không có trong view shipment_list)
  if (f.q) f.qIds = await shipmentIdsByContainer(supabase, f);
  // Sắp xếp theo tình trạng chuyến (?sx=tt | tt-giam); đang lọc một tình trạng thì không cần
  const sxRaw = parseStatusSort(one(sp.sx));
  const sx = f.tt && f.tt !== "tat-ca" && f.tt !== "tre" && f.tt !== "cho-duyet" ? "" : sxRaw;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const baseQ = (sel: string, opts?: { count: "exact"; head?: boolean }): any => {
    const q = applyShipmentFilters(supabase.from("shipment_list").select(sel, opts), f).neq("status", "cancelled");
    // Lọc "Chỉ chuyến 3PL": xếp theo nhà xe trước để gom chuyến từng nhà xe
    return f.pl === "3pl" ? q.order("carrier_name") : q;
  };
  const from = (page - 1) * PAGE_SIZE;
  const listPromise = sx
    ? listByStatus(baseQ, sx === "tt-giam", from, PAGE_SIZE)
    : baseQ("*", { count: "exact" })
        .order("pickup_at", { ascending: false })
        .order("shipment_code", { ascending: false })
        .range(from, from + PAGE_SIZE - 1);

  const advNoDoc = f.adv.filter((a) => a !== DOC_MISSING);
  const [listRes, sumRes, view, advLabels, carriers, plName, docRes] = await Promise.all([
    listPromise,
    // Đếm theo trạng thái và cộng tiền trên toàn bộ kết quả lọc (không theo trang)
    f.adv.length || f.pl || f.qIds?.length
      ? summarize(supabase, f)
      : supabase.rpc("shipment_list_summary", {
          p_from: startOfDayVN(f.tu),
          p_to: startOfDayVN(addDaysYMD(f.den, 1)),
          p_customer_id: f.kh || null,
          p_q: f.q || null,
        }),
    loadTableView(supabase, "shipment_grid", me.id),
    advRefLabels(supabase, f.adv, [...SHIPMENT_ADV_FIELDS, ...custom.adv]),
    canView3pl ? carrierOptions(supabase, f) : Promise.resolve(null),
    canView3pl && f.pl ? carrierName(supabase, f.pl) : Promise.resolve(""),
    // Số chuyến chưa tick Đủ chứng từ trong kết quả lọc
    applyShipmentFilters(supabase.from("shipment_list").select("id", { count: "exact", head: true }), { ...f, adv: [...advNoDoc, DOC_MISSING] }).neq("status", "cancelled"),
  ]);
  if (listRes.error) throw listRes.error;
  if (sumRes.error) throw sumRes.error;
  const pageRows = (listRes.data ?? []) as ShipmentListRow[];
  // Đơn ghép chung xe: lấy thêm chuyến cùng nhóm nằm ở trang khác để gộp đủ 1 dòng
  const groupIds = [...new Set(pageRows.map((r) => r.load_group_id).filter((x): x is string => Boolean(x)))];
  if (groupIds.length) {
    const have = new Set(pageRows.map((r) => r.id));
    const { data: more } = await supabase.from("shipment_list").select("*").in("load_group_id", groupIds.slice(0, 200)).neq("status", "cancelled");
    for (const m of (more ?? []) as ShipmentListRow[]) if (!have.has(m.id)) pageRows.push(m);
  }
  // Điền nhanh CCCD / GPLX còn thiếu trong hộp Thông tin tài xế
  const canFillDriver = me.permissions.has("dispatch.update") || (me.permissions.has("drivers.view_sensitive") && me.permissions.has("drivers.update"));
  // Lời/lỗ từng chuyến của trang đang xem (chỉ người có quyền xem chi phí hoặc báo cáo)
  const canSeeProfit = me.permissions.has("expenses.view") || me.permissions.has("reports.view");
  // Lương chuyến, Số cont, lời/lỗ, phí hạ / nâng / cược: các truy vấn chạy song song (trước đây nối tiếp)
  const [listRows, profitRes, fees] = await Promise.all([
    attachPayAndContainer(supabase, pageRows),
    canSeeProfit && pageRows.length
      ? supabase.from("shipment_profit").select("shipment_id, trip_cost, vehicle_cost, profit").in("shipment_id", pageRows.map((r) => r.id))
      : Promise.resolve({ data: [] }),
    loadFeeCells(supabase, pageRows.map((r) => r.id)),
  ]);
  const profits = new Map(((profitRes.data ?? []) as { shipment_id: string; trip_cost: number; vehicle_cost: number; profit: number }[]).map((p) => [p.shipment_id, p]));
  const rows = listRows.map((r) => {
    const p = profits.get(r.id);
    const row = { ...r, fee_cells: fees.cells.get(r.id) };
    return p ? { ...row, trip_cost: p.trip_cost, vehicle_cost: p.vehicle_cost, profit: p.profit } : row;
  });
  // Nút chép thông tin tài xế cho các chuyến đang xem (bỏ chuyến hủy, chưa có tài xế)
  const shareIds = rows.filter((r) => r.driver_id && r.status !== "cancelled").map((r) => r.id).slice(0, 500);
  // In phiếu giao hàng hàng loạt: chuyến của trang đang xem đã phân công xe (bỏ chuyến nháp)
  const noteIds = rows.filter((r) => r.status !== "cancelled" && r.status !== "draft").map((r) => r.id);
  // Hàng đã giao về Bãi xe GHA: in bản xác nhận đã nhận hàng
  const yardIds = rows.filter((r) => ["driver_completed", "closed"].includes(r.status) && isGhaYard(r.delivery_name)).map((r) => r.id);
  const total = listRes.count ?? rows.length;
  const summary = sumRes.data as Summary;
  const cancelledCount = summary.by_status.cancelled?.count ?? 0;
  const allCount = summary.total - cancelledCount;
  const counts = Object.fromEntries(SHIPMENT_STATUS.filter((s) => s.value !== "cancelled").map((s) => [s.value, summary.by_status[s.value]?.count ?? 0]));
  // Thẻ tổng theo nhóm phí (không tính chuyến hủy)
  const money = Object.entries(summary.by_status)
    .filter(([st]) => st !== "cancelled" && (!f.tt || f.tt === "tre" || f.tt === "cho-duyet" || f.tt === st))
    .reduce(
      (a, [, v]) => {
        for (const k of MONEY_KEYS) a[k] += Number(v[k] ?? 0);
        return a;
      },
      { transport: 0, pass_through: 0, declaration: 0, loading: 0, other: 0 },
    );
  const moneyTotal = MONEY_KEYS.reduce((a, k) => a + money[k], 0);

  const href = (p: Partial<ShipmentFilters> & { trang?: number }) => {
    const merged = { ...f, ...p };
    const q = new URLSearchParams();
    for (const k of ["tu", "den", "tt", "kh", "pl", "q"] as const) if (merged[k]) q.set(k, merged[k]);
    for (const a of merged.adv) q.append("a", a);
    if (sxRaw) q.set("sx", sxRaw);
    if (p.trang && p.trang > 1) q.set("trang", String(p.trang));
    return `/chuyen-xe?${q.toString()}`;
  };
  const cancelHref = (() => {
    const q = new URLSearchParams({ tu: f.tu, den: f.den });
    if (f.kh) q.set("kh", f.kh);
    if (f.q) q.set("q", f.q);
    for (const a of f.adv) q.append("a", a);
    return `/dieu-phoi/chuyen-huy?${q.toString()}`;
  })();
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <>
      <CompactDensity />
      <PageHeader
        title="Quản lý chuyến xe"
        description="Bảng tổng hợp, mỗi dòng một chuyến. Bấm vào ô có viền chấm để sửa nhanh; mọi thay đổi được ghi vào nhật ký hệ thống."
        actions={
          <>
            <DriverInfoButton variant="outline" shipmentIds={shareIds} label={`Thông tin tài xế (${shareIds.length} chuyến)`} canFill={canFillDriver} />
            {canEdit ? <ContainerOrderButton /> : null}
            <DeliveryNoteButton ids={noteIds} />
            {yardIds.length ? <DeliveryNoteButton confirm ids={yardIds} /> : null}
            <Button variant="outline" asChild>
              <Link href={`/chuyen-xe/bang-ke?${new URLSearchParams(f.kh ? { kh: f.kh } : {}).toString()}`}>
                <ReceiptText /> Bảng kê cước
              </Link>
            </Button>
            {me.permissions.has("dispatch.create") ? (
              <Button variant="outline" asChild>
                <Link href="/dieu-phoi/nhap-excel?tu=chuyen-xe">
                  <FileSpreadsheet /> Nhập từ Excel
                </Link>
              </Button>
            ) : null}
            {me.permissions.has("dispatch.create") ? (
              <Button variant="outline" asChild>
                <Link href="/dieu-phoi/dan-excel?tu=chuyen-xe">
                  <ClipboardPaste /> Dán từ Excel
                </Link>
              </Button>
            ) : null}
            {me.permissions.has("shipments.export") ? <ExportShipmentsButton params={{ tu: f.tu, den: f.den, tt: f.tt, kh: f.kh, pl: f.pl, q: f.q, a: f.adv }} /> : null}
          </>
        }
      />
      {/* Nhắc GHA1/GHA2 tải riêng, bảng chuyến hiện trước */}
      <Suspense fallback={null}>
        <StockBinReminderAsync canStock={me.permissions.has("inventory.create")} />
      </Suspense>
      {me.permissions.has("reports.view") ? <ReportLinks /> : null}
      <ShipmentFilterBar filters={f} carriers={carriers} carrierName={plName} keep={{ sx: sxRaw }} />
      <div className={`mb-3 grid grid-cols-2 gap-2 ${money.other ? "sm:grid-cols-3 lg:grid-cols-6" : "sm:grid-cols-5"}`}>
        <Sum label="Phí vận chuyển" hint="Đơn giá × (1 + % dầu) + phụ thu vé + hạ xa, BOT + neo xe" value={money.transport} />
        <Sum label="Phí chi hộ" hint="Hạ + nâng + cược cont" value={money.pass_through} />
        <Sum label="Phí tờ khai" value={money.declaration} />
        <Sum label="Phí bốc xếp" hint="Bởi tài xế, 3-PL, bồi dưỡng" value={money.loading} />
        {money.other ? <Sum label="Phí khác (chưa xếp nhóm)" value={money.other} /> : null}
        <Sum label="Tổng khách phải trả" hint="Không tính chuyến hủy" value={moneyTotal} strong />
      </div>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap gap-1 border-b px-4 py-3" role="tablist">
          <TabLink href={href({ tt: "", trang: 1 })} active={!f.tt} label="Tất cả" count={allCount} />
          {SHIPMENT_STATUS.filter((s) => s.value !== "cancelled" && counts[s.value] > 0).map((s) => (
            <TabLink key={s.value} href={href({ tt: s.value, trang: 1 })} active={f.tt === s.value} label={s.label} count={counts[s.value]} tone={TONE_BADGE[s.tone]} />
          ))}
          <span className="ml-auto" title="Chuyến chưa tick Đủ chứng từ. Bấm để chỉ xem các chuyến này, bấm lần nữa để bỏ lọc.">
            <TabLink
              href={href({ adv: f.adv.includes(DOC_MISSING) ? advNoDoc : [...advNoDoc, DOC_MISSING], trang: 1 })}
              active={f.adv.includes(DOC_MISSING)}
              label="Chưa đủ chứng từ"
              count={docRes.count ?? 0}
              tone="warning"
            />
          </span>
          <Link
            href={cancelHref}
            className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
            title="Chuyến đã hủy không hiện ở đây. Tìm và khôi phục ở danh sách Chuyến hủy."
          >
            <Ban className="size-4 text-destructive" /> Chuyến hủy ({cancelledCount})
          </Link>
        </div>
        <ShipmentGrid rows={rows} canEdit={canEdit} view={view} adv={f.adv} advLabels={advLabels} customDefs={custom.defs} customAdv={custom.adv} canAddField={me.permissions.has("fields.configure")} canSeeProfit={canSeeProfit} canFillDriver={canFillDriver} canSetOrder={me.permissions.has("dispatch.update") || me.permissions.has("dispatch.create")} canAssign={me.permissions.has("dispatch.update")} show3pl={canView3pl} feeTypes={fees.types} />
        <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-sm text-muted-foreground">
          <span>
            {total === 0 ? "Không có chuyến phù hợp" : `Dòng ${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, total)} / ${total} chuyến`}
          </span>
          {pages > 1 ? (
            <div className="flex items-center gap-2">
              {page > 1 ? (
                <Button variant="outline" size="sm" asChild>
                  <Link href={href({ trang: page - 1 })}>Trang trước</Link>
                </Button>
              ) : null}
              <span>
                Trang {page}/{pages}
              </span>
              {page < pages ? (
                <Button variant="outline" size="sm" asChild>
                  <Link href={href({ trang: page + 1 })}>Trang sau</Link>
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </Card>
      {canSeeProfit ? <p className="mt-3 text-xs text-muted-foreground">
        Cột Lời/lỗ = doanh thu − chi phí chuyến đã duyệt − chi phí xe (sửa chữa, bảo hiểm...) chia đều theo số chuyến của xe trong tháng. Chỉ tính chuyến đang chạy hoặc đã hoàn thành.
      </p> : null}
    </>
  );
}

function Sum({ label, hint, value, strong }: { label: string; hint?: string; value: number; strong?: boolean }) {
  return (
    <div className="rounded-lg border bg-card px-3 py-2" title={hint}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={strong ? "font-semibold text-primary" : "font-medium"}>{formatVND(value)}</div>
      {hint ? <div className="truncate text-[11px] text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

/**
 * Một trang chuyến xếp theo tình trạng (Nháp → … → Đã đóng, hoặc ngược lại), trong cùng tình trạng vẫn xếp ngày nhận mới nhất trước.
 * Cột status là chữ nên không xếp được theo quy trình trong CSDL: đếm từng tình trạng (song song) rồi đọc đúng đoạn của trang.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function listByStatus(baseQ: (sel: string, opts?: { count: "exact"; head?: boolean }) => any, desc: boolean, from: number, size: number) {
  const order = desc ? [...STATUS_ORDER].reverse() : STATUS_ORDER;
  const counts = await Promise.all(order.map((st) => baseQ("id", { count: "exact", head: true }).eq("status", st)));
  const err = counts.find((c: { error: unknown }) => c.error);
  if (err) return { data: null, count: null, error: err.error };
  const parts: Promise<{ data: ShipmentListRow[] | null; error: unknown }>[] = [];
  let start = 0;
  order.forEach((st, i) => {
    const n = (counts[i] as { count: number | null }).count ?? 0;
    const a = Math.max(from, start);
    const b = Math.min(from + size, start + n);
    if (a < b)
      parts.push(
        baseQ("*")
          .eq("status", st)
          .order("pickup_at", { ascending: false })
          .order("shipment_code", { ascending: false })
          .range(a - start, b - start - 1),
      );
    start += n;
  });
  const res = await Promise.all(parts);
  const bad = res.find((r) => r.error);
  if (bad) return { data: null, count: null, error: bad.error };
  return { data: res.flatMap((r) => r.data ?? []), count: start, error: null };
}

type SumRow = { id: string; status: string; freight_amount: number; surcharge_amount: number; fuel_support_amount: number; total_revenue: number };
type RoleRow = { shipment_id: string; transport_fee: number; pass_through_fee: number; declaration_fee: number; loading_fee: number; other_fee: number };

/** Tổng hợp theo trạng thái khi có tìm kiếm nâng cao (hàm tổng hợp trong CSDL chỉ nhận bộ lọc cơ bản) */
async function summarize(supabase: SupabaseClient, f: ShipmentFilters): Promise<{ data: Summary; error: null }> {
  const by: Summary["by_status"] = {};
  let total = 0;
  const all: SumRow[] = [];
  for (let p = 0; p < 20; p++) {
    const { data, error } = await applyShipmentFilters(supabase.from("shipment_list").select("id, status, freight_amount, surcharge_amount, fuel_support_amount, total_revenue"), f, { status: false })
      .order("id")
      .range(p * 1000, p * 1000 + 999);
    if (error) throw error;
    const rows = (data ?? []) as SumRow[];
    all.push(...rows);
    if (rows.length < 1000) break;
  }
  // Tổng phí theo nhóm của các chuyến đã lọc (đọc theo lô 200 mã)
  const roles = new Map<string, RoleRow>();
  for (let i = 0; i < all.length; i += 200) {
    const { data, error } = await supabase
      .from("shipment_fee_role_totals")
      .select("shipment_id, transport_fee, pass_through_fee, declaration_fee, loading_fee, other_fee")
      .in("shipment_id", all.slice(i, i + 200).map((r) => r.id));
    if (error) throw error;
    for (const r of (data ?? []) as RoleRow[]) roles.set(r.shipment_id, r);
  }
  for (const r of all) {
    const b = (by[r.status] ??= { count: 0, freight: 0, surcharge: 0, fuel: 0, revenue: 0, transport: 0, pass_through: 0, declaration: 0, loading: 0, other: 0 });
    const x = roles.get(r.id);
    b.count++;
    b.freight += Number(r.freight_amount);
    b.surcharge += Number(r.surcharge_amount);
    b.fuel += Number(r.fuel_support_amount);
    b.revenue += Number(r.total_revenue);
    b.transport += x ? Number(x.transport_fee) : Number(r.freight_amount) + Number(r.surcharge_amount) + Number(r.fuel_support_amount);
    b.pass_through += Number(x?.pass_through_fee ?? 0);
    b.declaration += Number(x?.declaration_fee ?? 0);
    b.loading += Number(x?.loading_fee ?? 0);
    b.other += Number(x?.other_fee ?? 0);
    total++;
  }
  return { data: { total, by_status: by }, error: null };
}
