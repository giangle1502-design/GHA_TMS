import type { SupabaseClient } from "@supabase/supabase-js";

/** Địa điểm gốc của điểm giao: điểm giao là một Mã giao hàng thì trả về Địa điểm chứa mã (GHA 9072). Tuyến đường, bảng giá khớp theo địa điểm gốc. */
export async function baseLocationId(supabase: SupabaseClient, id: string): Promise<string> {
  const { data } = await supabase.from("locations").select("parent_location_id").eq("id", id).maybeSingle();
  return (data?.parent_location_id as string | null | undefined) ?? id;
}
