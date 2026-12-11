import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/layout/page-header";
import { CompactDensity } from "@/components/layout/compact-density";
import { EntityListSection } from "@/components/entities/entity-list-section";
import { monthRangeYMD, todayVN } from "@/lib/format";
import { cn } from "@/lib/utils";
import { loadTableView } from "@/lib/entities/server";
import { StockReport, type StockRow, type BinOption } from "./stock-report";
import { ShipmentSuggestions, type SuggestionRow } from "./shipment-suggestions";
import { ContTrips, type ContTrip } from "./cont-trips";
import { StorageStatement, type PartyInfo } from "./storage-statement";
import type { StorageEntry, StorageProduct } from "@/lib/inventory/storage-fee";

export const metadata: Metadata = { title: "Kho GHA nhập xuất tồn" };

type SP = Record<string, string | string[] | undefined>;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const UUID = /^[0-9a-f-]{36}$/i;

const TABS = [
  { key: "cont", label: "Cont về / đi trong ngày" },
  { key: "bao-cao", label: "Báo cáo xuất nhập tồn" },
  { key: "luu-kho", label: "Bảng kê phí lưu kho" },
  { key: "chuyen", label: "Chuyến qua kho chờ lập phiếu" },
  { key: "stock_entries", label: "Phiếu nhập, xuất, tồn đầu kỳ" },
  { key: "warehouse_bins", label: "Vị trí kho" },
  { key: "warehouses", label: "Kho" },
  { key: "warehouse_bin_suppliers", label: "3PL xem tồn kho" },
];

/** Kho GHA (nội bộ): tồn đầu kỳ, phiếu nhập, xuất, chuyển vị trí GHA1 ↔ GHA2, báo cáo xuất nhập tồn để đối chiếu hàng (LE 18/11/2026) */
export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const me = await requirePagePermission("inventory.view");
  const sp = await searchParams;
  const canCreate0 = me.permissions.has("inventory.create");
  // Người chỉ có quyền xem (VD tài khoản nhà xe 3PL) chỉ thấy báo cáo tồn
  const tabs = canCreate0 ? TABS : TABS.filter((t) => t.key === "bao-cao");
  // Thủ kho (không có quyền điều phối) mở thẳng danh sách cont về / đi hôm nay
  const defaultTab = canCreate0 && !me.permissions.has("dispatch.view") ? "cont" : "bao-cao";
  const tab = tabs.find((t) => t.key === one(sp.tab))?.key ?? defaultTab;
  const month = tab === "cont" ? { tu: todayVN(), den: todayVN() } : monthRangeYMD(todayVN());
  let tu = YMD.test(one(sp.tu)) ? one(sp.tu) : month.tu;
  let den = YMD.test(one(sp.den)) ? one(sp.den) : month.den;
  if (den < tu) [tu, den] = [den, tu];
  const canCreate = me.permissions.has("inventory.create");

  let body: React.ReactNode = null;
  if (tab === "bao-cao" || tab === "chuyen" || tab === "cont" || tab === "luu-kho") {
    const supabase = await createClient();
    const binsRes = await supabase.from("warehouse_bins").select("id, code, name, warehouse_id, location_id, warehouses(name)").eq("is_active", true).order("sort_order").limit(500);
    if (binsRes.error) throw binsRes.error;
    const bins: BinOption[] = ((binsRes.data ?? []) as unknown as { id: string; code: string; name: string; warehouse_id: string; location_id: string | null; warehouses: { name: string } | null }[]).map(
      (b) => ({ id: b.id, code: b.code, name: b.name, warehouse_id: b.warehouse_id, warehouse_name: b.warehouses?.name ?? "", has_location: Boolean(b.location_id) }),
    );
    if (tab === "luu-kho") {
      body = await storageBody(supabase, me.id, sp, tu, den, bins);
    } else if (tab === "cont") {
      const cont = one(sp.cont).trim().slice(0, 30);
      const [res, view] = await Promise.all([
        supabase.rpc("stock_trips_by_date", { p_from: tu, p_to: den, p_container: cont || null }),
        loadTableView(supabase, "stock_trips", me.id),
      ]);
      if (res.error) throw res.error;
      body = <ContTrips tu={tu} den={den} cont={cont} rows={(res.data ?? []) as ContTrip[]} bins={bins} canCreate={canCreate} view={view} />;
    } else if (tab === "bao-cao") {
      const bin = UUID.test(one(sp.vt)) ? one(sp.vt) : "";
      const byBin = one(sp.gop) !== "1";
      const [{ data, error }, view, cardView] = await Promise.all([
        supabase.rpc("stock_balance_report", { p_from: tu, p_to: den, p_bin_id: bin || null, p_by_bin: byBin }),
        loadTableView(supabase, "stock_balance", me.id),
        loadTableView(supabase, "stock_card", me.id),
      ]);
      if (error) throw error;
      body = (
        <StockReport tu={tu} den={den} bin={bin} byBin={byBin} bins={bins} rows={(data ?? []) as StockRow[]} canCreate={canCreate} view={view} cardView={cardView} />
      );
    } else {
      const [sugRes, whRes, sugView] = await Promise.all([
        supabase
          .from("stock_shipment_suggestions")
          .select("*")
          .gte("trip_date", tu)
          .lte("trip_date", den)
          .order("trip_date", { ascending: false })
          .limit(1000),
        supabase.from("warehouses").select("id, location_id").eq("is_active", true),
        loadTableView(supabase, "stock_suggestions", me.id),
      ]);
      if (sugRes.error) throw sugRes.error;
      const linked = bins.some((b) => b.has_location) || (whRes.data ?? []).some((w) => (w as { location_id: string | null }).location_id);
      body = <ShipmentSuggestions tu={tu} den={den} rows={(sugRes.data ?? []) as SuggestionRow[]} bins={bins} linked={linked} canCreate={canCreate} view={sugView} />;
    }
  } else {
    body = <EntityListSection entityKey={tab} searchParams={sp} revalidate="/kho" />;
  }

  return (
    <>
      <CompactDensity />
      <PageHeader
        title="Kho GHA nhập xuất tồn"
        description={
          canCreate0
            ? "Theo dõi hàng trong Kho GHA theo vị trí GHA1, GHA2 và theo công ty chủ hàng: nhập tồn đầu kỳ một lần, sau đó chuyến giao tới / lấy hàng ở kho GHA tự lập phiếu nhập / xuất khi chuyến hoàn thành. Báo cáo xuất nhập tồn theo kỳ để đối chiếu. Tài khoản khách hàng không thấy phần này."
            : "Tồn kho của vị trí được cấp quyền xem."
        }
      />
      <div className="mb-4 flex gap-1 overflow-x-auto border-b">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={`/kho?tab=${t.key}`}
            className={cn(
              "-mb-px shrink-0 border-b-2 px-4 py-2 text-sm whitespace-nowrap",
              tab === t.key ? "border-primary font-medium text-primary" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </Link>
        ))}
      </div>
      {body}
    </>
  );
}

type Supa = Awaited<ReturnType<typeof createClient>>;

/** Bảng kê phí lưu kho: khách hàng (tồn đến hết ngày hôm trước) hoặc 3PL cho thuê kho (tồn cả phát sinh trong ngày) */
async function storageBody(supabase: Supa, userId: string, sp: SP, tu: string, den: string, bins: BinOption[]) {
  const loai = one(sp.loai) === "3pl" ? "3pl" : "khach";
  const kh = UUID.test(one(sp.kh)) ? one(sp.kh) : "";
  let ncc = UUID.test(one(sp.ncc)) ? one(sp.ncc) : "";
  const bin = UUID.test(one(sp.vt)) ? one(sp.vt) : "";
  const byBin = one(sp.gop) !== "1";
  // Tối đa 92 ngày một bảng kê
  const maxDen = new Date(`${tu}T00:00:00Z`);
  maxDen.setUTCDate(maxDen.getUTCDate() + 91);
  if (den > maxDen.toISOString().slice(0, 10)) den = maxDen.toISOString().slice(0, 10);

  // Mọi phiếu đến hết ngày cuối kỳ (tồn đầu kỳ = cộng dồn từ trước), đọc theo trang 1,000 dòng
  const entries: StorageEntry[] = [];
  for (let from = 0; from < 50000; from += 1000) {
    const { data, error } = await supabase
      .from("stock_entries")
      .select("id, entry_date, kind, voucher_no, bin_id, to_bin_id, product_id, quantity, owner_customer_id, ref_no, partner, notes")
      .lte("entry_date", den)
      .order("entry_date")
      .order("id")
      .range(from, from + 999);
    if (error) throw error;
    entries.push(...((data ?? []) as StorageEntry[]));
    if ((data ?? []).length < 1000) break;
  }
  const productIds = [...new Set(entries.map((e) => e.product_id))];
  const ownerIds = [...new Set([...entries.map((e) => e.owner_customer_id).filter(Boolean), kh].filter(Boolean))] as string[];
  const [prodRes, custRes, supRes, view] = await Promise.all([
    productIds.length ? supabase.from("products").select("id, code, name, unit").in("id", productIds) : Promise.resolve({ data: [], error: null }),
    ownerIds.length ? supabase.from("customers").select("id, code, name, tax_code, billing_address").in("id", ownerIds) : Promise.resolve({ data: [], error: null }),
    loai === "3pl"
      ? ncc
        ? supabase.from("suppliers").select("id, code, name, tax_code, address").eq("id", ncc).limit(1)
        : supabase.from("suppliers").select("id, code, name, tax_code, address").ilike("name", "%hải quân%").limit(1)
      : Promise.resolve({ data: [], error: null }),
    loadTableView(supabase, loai === "3pl" ? "storage_fee_3pl" : "storage_fee_customer", userId),
  ]);
  if (prodRes.error) throw prodRes.error;
  if (custRes.error) throw custRes.error;
  if (supRes.error) throw supRes.error;
  const sup = ((supRes.data ?? []) as { id: string; code: string; name: string; tax_code: string | null; address: string | null }[])[0];
  if (!ncc && sup) ncc = sup.id;
  const customers: PartyInfo[] = ((custRes.data ?? []) as { id: string; code: string; name: string; tax_code: string | null; billing_address: string | null }[]).map((c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
    tax_code: c.tax_code,
    address: c.billing_address,
  }));
  const supplier: PartyInfo | null = sup ? { id: sup.id, code: sup.code, name: sup.name, tax_code: sup.tax_code, address: sup.address } : null;
  return (
    <StorageStatement
      key={`${loai}-${tu}-${den}-${kh}-${ncc}-${bin}-${byBin}`}
      loai={loai}
      tu={tu}
      den={den}
      kh={kh}
      ncc={ncc}
      bin={bin}
      byBin={byBin}
      bins={bins}
      entries={entries}
      products={(prodRes.data ?? []) as StorageProduct[]}
      customers={customers}
      supplier={supplier}
      view={view}
    />
  );
}
