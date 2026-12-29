"use server";
import { revalidatePath } from "next/cache";
import { ActionError, requirePermission, runAction, type ActionResult } from "@/lib/auth/action";
import { createClient } from "@/lib/supabase/server";
import { CUSTOMER_TRIPS_TABLE_KEY } from "@/lib/customer-trips";
import type { TableViewConfig } from "@/lib/entities/types";

/**
 * GHA lấy bố cục cột mình đã "Lưu cấu hình" ở bảng "Theo dõi chuyến hàng" làm MẶC ĐỊNH cho mọi tài khoản khách
 * (tài khoản khách đã tự lưu cấu hình riêng thì vẫn dùng cấu hình riêng).
 */
export async function saveCustomerTripsDefault(): Promise<ActionResult> {
  return runAction(async () => {
    const me = await requirePermission("settings.configure");
    const supabase = await createClient();
    const { data: mine, error: e0 } = await supabase
      .from("table_view_preferences")
      .select("config")
      .eq("table_key", CUSTOMER_TRIPS_TABLE_KEY)
      .eq("scope", "user")
      .eq("user_id", me.id)
      .eq("is_default", true)
      .maybeSingle();
    if (e0) throw e0;
    if (!mine) throw new ActionError("Chọn cột, kéo độ rộng rồi bấm \"Lưu cấu hình\" trước, sau đó bấm lại nút này.");
    const config = mine.config as TableViewConfig;
    const { data: found, error: e1 } = await supabase
      .from("table_view_preferences")
      .select("id")
      .eq("table_key", CUSTOMER_TRIPS_TABLE_KEY)
      .eq("scope", "system")
      .eq("is_default", true)
      .limit(1);
    if (e1) throw e1;
    const res = found?.length
      ? await supabase.from("table_view_preferences").update({ config }).eq("id", found[0].id)
      : await supabase.from("table_view_preferences").insert({ table_key: CUSTOMER_TRIPS_TABLE_KEY, scope: "system", name: "Mặc định cho khách", is_default: true, config });
    if (res.error) {
      if (res.error.code === "42501") throw new ActionError("Bạn không có quyền lưu cấu hình dùng chung.");
      throw res.error;
    }
    revalidatePath("/chuyen-xe/theo-doi");
  }, "Đã lưu làm cột mặc định cho tài khoản khách.");
}
