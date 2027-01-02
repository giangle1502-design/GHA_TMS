"use server";
import { createClient } from "@/lib/supabase/server";
import { requirePermission, runAction, type ActionResult } from "@/lib/auth/action";
import { isUuid } from "@/lib/entities/record";
import type { RateHint, RateHints } from "@/lib/pricing/route-rate";

const id = (v: string) => (isUuid(v) ? v : null);
const hint = (h?: RateHint): RateHint | undefined => h && { ...h, unit_price: Number(h.unit_price), fuel_pct: h.fuel_pct === null ? null : Number(h.fuel_pct) };

/** Giá theo tuyến cho chuyến đang nhập trên form; rỗng khi chưa có giá hoặc CSDL chưa chạy SQL 9076 */
export async function suggestRouteRates(d: {
  customerId: string;
  supplierId: string;
  pickupId: string;
  deliveryId: string;
  emptyId: string;
  containerNo: string;
  vehicleId: string;
  vehicleTypeId: string;
  tons: number;
}): Promise<ActionResult<RateHints>> {
  return runAction(async () => {
    await requirePermission("dispatch.create", "dispatch.update", "shipments.update");
    if (!isUuid(d.customerId) || !isUuid(d.pickupId) || !isUuid(d.deliveryId)) return {};
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("suggest_route_rates", {
      p_customer: d.customerId,
      p_supplier: id(d.supplierId),
      p_pickup: d.pickupId,
      p_delivery: d.deliveryId,
      p_empty: id(d.emptyId),
      p_container_no: d.containerNo || null,
      p_vehicle: id(d.vehicleId),
      p_vehicle_type: id(d.vehicleTypeId),
      p_tons: d.tons > 0 ? d.tons : null,
    });
    if (error?.code === "PGRST202") return {};
    if (error) throw error;
    const r = (data ?? {}) as RateHints;
    return { ...r, customer: hint(r.customer), carrier: hint(r.carrier) };
  });
}
