import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadTableView } from "@/lib/entities/server";
import { isUuid } from "@/lib/entities/record";
import { addDaysYMD, startOfDayVN, todayVN } from "@/lib/format";
import { monthRange } from "@/lib/freight-statement";
import { buildCustomerTripRows, CUSTOMER_TRIPS_TABLE_KEY, type CustomerTripDbRow } from "@/lib/customer-trips";
import { CompactDensity } from "@/components/layout/compact-density";
import { TripTracker } from "./trip-tracker";

export const metadata: Metadata = { title: "Theo dõi chuyến hàng" };

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const MAX_ROWS = 3000;

/**
 * Quản lý chuyến rút gọn cho tài khoản khách (VD admin VAP): chỉ đọc view customer_trip_list
 * (CSDL tự lọc theo công ty được gán, không có tài xế / 3PL / cước). Nhân viên GHA mở được để xem trước, thiết kế cột.
 */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePagePermission("customer_trips.view", "shipments.view");
  const staff = me.permissions.has("shipments.view");
  const sp = await searchParams;
  const month = monthRange(todayVN());
  let tu = YMD.test(one(sp.tu)) ? one(sp.tu) : month.tu;
  let den = YMD.test(one(sp.den)) ? one(sp.den) : month.den;
  if (den < tu) [tu, den] = [den, tu];
  if (den > addDaysYMD(tu, 366)) den = addDaysYMD(tu, 366);
  const kh = isUuid(one(sp.kh)) ? one(sp.kh) : "";

  const supabase = await createClient();
  const load = async () => {
    const out: CustomerTripDbRow[] = [];
    for (let page = 0; page * 1000 < MAX_ROWS + 1; page++) {
      let q = supabase
        .from("customer_trip_list")
        .select("*")
        .gte("pickup_at", startOfDayVN(tu))
        .lt("pickup_at", startOfDayVN(addDaysYMD(den, 1)))
        .order("pickup_at", { ascending: false })
        .order("shipment_code", { ascending: false })
        .range(page * 1000, page * 1000 + 999);
      if (kh) q = q.eq("customer_id", kh);
      const { data, error } = await q;
      if (error) throw error;
      out.push(...((data ?? []) as CustomerTripDbRow[]));
      if ((data ?? []).length < 1000) break;
    }
    return out;
  };
  const [list, view, custRes] = await Promise.all([
    load(),
    loadTableView(supabase, CUSTOMER_TRIPS_TABLE_KEY, me.id),
    staff
      ? supabase.from("customers").select("id, code, name").eq("status", "active").order("name").limit(3000)
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (custRes.error) throw custRes.error;
  const truncated = list.length > MAX_ROWS;
  const rows = buildCustomerTripRows(list.slice(0, MAX_ROWS));

  return (
    <>
      <CompactDensity />
      <TripTracker
        rows={rows}
        view={view}
        filters={{ tu, den, kh }}
        staff={staff}
        canSetDefault={staff && me.permissions.has("settings.configure")}
        customers={(custRes.data ?? []) as { id: string; code: string; name: string }[]}
        truncated={truncated}
        maxRows={MAX_ROWS}
      />
    </>
  );
}
