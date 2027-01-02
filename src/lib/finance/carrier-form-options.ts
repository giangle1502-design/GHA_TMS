import "server-only";
import type { createClient } from "@/lib/supabase/server";

/** Dữ liệu để nhập chi phí trả 3PL ngay trên form tạo đơn; null = tài khoản không được xem / nhập chi phí 3PL */
export type CarrierFormOptions = { loadingFeeTypes: { id: string; name: string }[]; loadingUnitPrice: number };

export async function carrierFormOptions(supabase: Awaited<ReturnType<typeof createClient>>, permissions: ReadonlySet<string>): Promise<CarrierFormOptions | null> {
  // Cùng điều kiện với set_shipment_carrier_costs (tài khoản khách hàng không có carriers.view)
  if (!permissions.has("carriers.view") || !["dispatch.update", "shipments.update", "receivables.create"].some((k) => permissions.has(k))) return null;
  const [types, price] = await Promise.all([
    supabase.from("fee_types").select("id, name").eq("is_loading", true).eq("is_active", true).order("sort_order"),
    supabase.from("system_settings").select("value").eq("key", "loading.unit_price_per_ton").maybeSingle(),
  ]);
  return {
    loadingFeeTypes: ((types.data ?? []) as { id: string; name: string }[]).map((t) => ({ id: String(t.id), name: String(t.name) })),
    loadingUnitPrice: Number((price.data as { value?: unknown } | null)?.value ?? 40000) || 40000,
  };
}
