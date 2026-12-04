import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/layout/page-header";
import { PriceNav } from "@/components/pricing/price-nav";
import { todayVN } from "@/lib/format";
import { loadTableView } from "@/lib/entities/server";
import type { TruckRateCard } from "@/lib/truck-rate";
import { TruckRates } from "./truck-rates";

export const metadata: Metadata = { title: "Bảng giá xe tải" };

export default async function Page({ searchParams }: { searchParams: Promise<{ id?: string; sua?: string; moi?: string }> }) {
  const me = await requirePagePermission("price_lists.view");
  const { id, sua, moi } = await searchParams;
  const supabase = await createClient();
  const [{ data, error }, zoneView] = await Promise.all([
    supabase.from("truck_rate_cards").select("*, customer:customers(name)").order("status").order("effective_from", { ascending: false }).order("code"),
    loadTableView(supabase, "truck_zone_rates", me.id),
  ]);
  const missing = error && /truck_rate_cards/.test(error.message ?? "");
  if (error && !missing) throw error;
  const cards = ((data ?? []) as (TruckRateCard & { customer?: { name: string } | null })[]).map(({ customer, ...c }) => ({
    ...c,
    customer_name: customer?.name ?? null,
  }));
  return (
    <>
      <PageHeader
        title="Bảng giá xe tải"
        description="Nhiều bảng giá có tên, chọn bảng giá khi Nhập cước: kiểu km × trọng tải (đ/chuyến) hoặc theo khu vực giao (đ/tấn). Giá trong bảng là đơn giá CHƯA hỗ trợ dầu; Cước = Đơn giá × (1 + % hỗ trợ dầu), % dầu theo giá dầu. Giá nội bộ: tài khoản khách hàng không xem được."
      />
      <PriceNav active="xe-tai" />
      {missing ? (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          Cơ sở dữ liệu chưa có bảng giá xe tải. Chạy file nâng cấp SQL 9022_bang_gia_xe_tai_cont.sql trong Supabase SQL Editor rồi tải lại trang.
        </p>
      ) : (
        <TruckRates
          cards={cards}
          initialId={id ?? null}
          initialEdit={moi === "khu-vuc" ? "new_zone" : moi ? "new_km" : sua ? "edit" : null}
          zoneView={zoneView}
          today={todayVN()}
          canCreate={me.permissions.has("price_lists.create")}
          canUpdate={me.permissions.has("price_lists.update")}
          canDelete={me.permissions.has("price_lists.delete")}
        />
      )}
    </>
  );
}
