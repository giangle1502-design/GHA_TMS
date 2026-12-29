"use server";
import { createClient } from "@/lib/supabase/server";
import { requirePermission, runAction, type ActionResult } from "@/lib/auth/action";
import { isUuid } from "./record";

/** Điểm giao đang chọn thuộc Địa điểm nào, đang mang mã gì, và Địa điểm đó có bao nhiêu mã giao hàng (GHA 9072) */
export async function deliveryPlaceOf(locationId: string): Promise<ActionResult<{ base: string; code: string | null; codes: number; /** Địa chỉ của địa điểm; null = địa điểm có mã riêng cho chính nó */ site: string | null }>> {
  return runAction(async () => {
    await requirePermission();
    if (!isUuid(locationId)) return { base: "", code: null, codes: 0, site: null };
    const supabase = await createClient();
    const { data, error } = await supabase.from("locations").select("parent_location_id, delivery_code").eq("id", locationId).maybeSingle();
    if (error) throw error;
    const base = (data?.parent_location_id as string | null) ?? locationId;
    const [subs, own] = await Promise.all([
      supabase.from("locations").select("id", { count: "exact", head: true }).eq("parent_location_id", base).eq("status", "active"),
      supabase.from("locations").select("full_address, delivery_code").eq("id", base).maybeSingle(),
    ]);
    if (subs.error) throw subs.error;
    if (own.error) throw own.error;
    return { base, code: data?.delivery_code ?? null, codes: subs.count ?? 0, site: own.data && !own.data.delivery_code ? (own.data.full_address ?? "") : null };
  });
}
