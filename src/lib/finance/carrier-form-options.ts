import "server-only";
import type { createClient } from "@/lib/supabase/server";
import type { CarrierCost } from "@/components/finance/carrier-lines";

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

/** Chi phí 3PL đã lưu của một chuyến, nạp vào form sửa đơn */
export type SavedCarrier = { supplierId: string; invoiceNo: string; dueDate: string | null; costs: CarrierCost[] };

/** Nạp chi phí 3PL các chuyến; null = không được xem hoặc đọc lỗi (form không hiện khung, không ghi đè) */
export async function savedCarriers(supabase: Awaited<ReturnType<typeof createClient>>, permissions: ReadonlySet<string>, ids: string[]): Promise<Map<string, SavedCarrier> | null> {
  // Cùng điều kiện với policy đọc shipment_carrier_costs: thiếu quyền thì đọc ra rỗng, lưu sẽ xóa mất khoản đã có
  if (!permissions.has("carriers.view") || !["dispatch.view", "receivables.view", "reports.view", "expenses.view"].some((k) => permissions.has(k))) return null;
  if (!ids.length) return new Map();
  const [ships, costs, pays] = await Promise.all([
    supabase.from("shipments").select("id, carrier_supplier_id, vehicle:vehicles!shipments_vehicle_id_fkey(supplier_id)").in("id", ids),
    supabase.from("shipment_carrier_costs").select("*, supplier:suppliers(name), fee_type:fee_types(name, is_loading)").in("shipment_id", ids).order("line_no"),
    supabase.from("payables").select("shipment_id, due_date, invoice_no").in("shipment_id", ids).eq("kind", "carrier").neq("status", "cancelled"),
  ]);
  if (ships.error || costs.error) return null;
  const lines = (costs.data ?? []) as unknown as (CarrierCost & { shipment_id: string })[];
  const pay = new Map(((pays.data ?? []) as { shipment_id: string; due_date: string | null; invoice_no: string | null }[]).map((p) => [p.shipment_id, p]));
  return new Map(
    ((ships.data ?? []) as unknown as { id: string; carrier_supplier_id: string | null; vehicle: { supplier_id: string | null } | null }[]).map((s) => [
      s.id,
      {
        supplierId: s.carrier_supplier_id ?? s.vehicle?.supplier_id ?? "",
        invoiceNo: pay.get(s.id)?.invoice_no ?? "",
        dueDate: pay.get(s.id)?.due_date ?? null,
        costs: lines.filter((l) => l.shipment_id === s.id),
      },
    ]),
  );
}
