"use server";
import { createClient } from "@/lib/supabase/server";
import { missingColumn } from "@/lib/supabase/missing-column";
import { requirePermission, runAction, type ActionResult } from "@/lib/auth/action";
import { isUuid } from "./record";

/** Mã giao hàng của điểm giao đang chọn. supported = false: CSDL chưa chạy SQL 9070 nên ẩn ô Mã giao hàng. */
export async function deliveryCodeOf(locationId: string): Promise<ActionResult<{ supported: boolean; code: string | null; customerId: string | null }>> {
  return runAction(async () => {
    await requirePermission();
    const supabase = await createClient();
    const q = supabase.from("locations").select("delivery_code, customer_id");
    const { data, error } = await (isUuid(locationId) ? q.eq("id", locationId) : q).limit(1);
    if (missingColumn(error, "delivery_code")) return { supported: false, code: null, customerId: null };
    if (error) throw error;
    const r = isUuid(locationId) ? data?.[0] : undefined;
    return { supported: true, code: r?.delivery_code ?? null, customerId: r?.customer_id ?? null };
  });
}
