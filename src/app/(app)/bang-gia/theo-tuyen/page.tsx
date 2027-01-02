import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/layout/page-header";
import { PriceNav } from "@/components/pricing/price-nav";
import { loadTableView } from "@/lib/entities/server";
import { addDaysYMD, todayVN } from "@/lib/format";
import type { RouteRate } from "@/lib/pricing/route-rate";
import { RouteRates } from "./route-rates";

export const metadata: Metadata = { title: "Giá theo tuyến" };

const COLS =
  "id, rate_kind, customer_id, supplier_id, pickup_location_id, delivery_location_id, empty_return_location_id, vehicle_class, container_size, max_tons, pricing_unit, unit_price, fuel_pct, source, trip_count, price_min, price_max, last_trip_date, last_shipment_code, status, notes, " +
  "customer:customers(name), supplier:suppliers(name), pickup:locations!route_rates_pickup_location_id_fkey(name), delivery:locations!route_rates_delivery_location_id_fkey(name), empty:locations!route_rates_empty_return_location_id_fkey(name)";

type Raw = Omit<RouteRate, "party_id" | "party_name" | "pickup_name" | "delivery_name" | "empty_return_name"> & {
  customer_id: string | null;
  supplier_id: string | null;
  customer: { name: string } | null;
  supplier: { name: string } | null;
  pickup: { name: string } | null;
  delivery: { name: string } | null;
  empty: { name: string } | null;
};
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export default async function Page() {
  const me = await requirePagePermission("price_lists.view");
  const supabase = await createClient();
  const loadRates = async () => {
    const out: Raw[] = [];
    for (let i = 0; i < 10; i++) {
      const { data, error } = await supabase
        .from("route_rates")
        .select(COLS)
        .order("id")
        .range(i * 1000, i * 1000 + 999);
      if (error) {
        if (/route_rates/.test(error.message ?? "")) return null;
        throw error;
      }
      out.push(...((data ?? []) as unknown as Raw[]));
      if ((data ?? []).length < 1000) break;
    }
    return out;
  };
  const [raw, ratesView, tripsView, pendingView] = await Promise.all([
    loadRates(),
    loadTableView(supabase, "route_rates", me.id),
    loadTableView(supabase, "route_rates_trips", me.id),
    loadTableView(supabase, "route_rates_pending", me.id),
  ]);
  const key = (r: RouteRate) => [r.party_name, r.pickup_name, r.delivery_name, r.empty_return_name ?? "", r.vehicle_class, String(r.max_tons ?? 0).padStart(6, "0")].join("|");
  const rates: RouteRate[] = (raw ?? [])
    .map(({ customer_id, supplier_id, customer, supplier, pickup, delivery, empty, ...r }) => ({
      ...r,
      party_id: customer_id ?? supplier_id ?? "",
      party_name: customer?.name ?? supplier?.name ?? "",
      pickup_name: pickup?.name ?? "",
      delivery_name: delivery?.name ?? "",
      empty_return_name: empty?.name ?? null,
      unit_price: Number(r.unit_price),
      max_tons: num(r.max_tons),
      fuel_pct: num(r.fuel_pct),
      price_min: num(r.price_min),
      price_max: num(r.price_max),
    }))
    .sort((a, b) => key(a).localeCompare(key(b), "vi"));
  const today = todayVN();
  const can = (k: string) => me.permissions.has(k);
  return (
    <>
      <PageHeader
        title="Giá theo tuyến"
        description="Đơn giá CHƯA hỗ trợ dầu, lấy từ các chuyến đã chạy. Chuyến mới cùng tuyến tự có cước thu khách và cước trả nhà xe 3PL. Cước đã gõ tay không bị đổi."
      />
      <PriceNav active="theo-tuyen" />
      {raw === null ? (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Cần chạy file 9076_gia_theo_tuyen.sql trong Supabase SQL Editor rồi tải lại trang.</p>
      ) : (
        <RouteRates
          rates={rates}
          views={{ rates: ratesView, trips: tripsView, pending: pendingView }}
          range={{ from: addDaysYMD(today, -90), to: today }}
          pendingRange={{ from: addDaysYMD(today, -31), to: addDaysYMD(today, 7) }}
          canCreate={can("price_lists.create")}
          canUpdate={can("price_lists.update")}
          canDelete={can("price_lists.delete")}
          canApply={can("dispatch.update") || can("shipments.update")}
          show3pl={can("carriers.view")}
        />
      )}
    </>
  );
}
