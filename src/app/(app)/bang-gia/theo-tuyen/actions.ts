"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ActionError, requirePermission, runAction, type ActionResult } from "@/lib/auth/action";
import type { PendingTrip, TripRate } from "@/lib/pricing/route-rate";

const PATH = "/bang-gia/theo-tuyen";
const uuid = z.uuid("Giá trị không hợp lệ");
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày không hợp lệ");
const range = z.object({ from: ymd, to: ymd }).refine((r) => r.from <= r.to, "Đến ngày phải sau Từ ngày.");
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Đọc hết kết quả của hàm CSDL (mỗi lần gọi trả tối đa 1,000 dòng) */
async function rpcAll(fn: string, input: z.input<typeof range>): Promise<Record<string, unknown>[]> {
  const p = range.safeParse(input);
  if (!p.success) throw new ActionError(p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ");
  const supabase = await createClient();
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < 10; i++) {
    const { data, error } = await supabase.rpc(fn, { p_from: p.data.from, p_to: p.data.to }).range(i * 1000, i * 1000 + 999);
    if (error) throw error;
    out.push(...((data ?? []) as Record<string, unknown>[]));
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

/** Giá theo tuyến lấy từ chuyến đã chạy */
export async function loadTripRates(input: z.input<typeof range>): Promise<ActionResult<TripRate[]>> {
  return runAction(async () => {
    await requirePermission("price_lists.view");
    return (await rpcAll("route_rates_from_trips", input)).map(
      (r) =>
        ({
          ...r,
          max_tons: num(r.max_tons),
          last_price: Number(r.last_price),
          common_price: Number(r.common_price),
          price_min: num(r.price_min),
          price_max: num(r.price_max),
          current_price: num(r.current_price),
        }) as unknown as TripRate,
    );
  });
}

const tripRow = z.object({
  rate_kind: z.enum(["customer", "carrier"]),
  customer_id: uuid.nullable(),
  supplier_id: uuid.nullable(),
  pickup_location_id: uuid,
  delivery_location_id: uuid,
  empty_return_location_id: uuid.nullable(),
  vehicle_class: z.enum(["cont", "truck"]),
  container_size: z.enum(["20", "40", "45"]).nullable(),
  max_tons: z.number().min(0).nullable(),
  pricing_unit: z.enum(["trip", "ton"]),
  unit_price: z.number().positive("Đơn giá phải lớn hơn 0"),
  trip_count: z.number().int().min(0),
  price_min: z.number().nullable(),
  price_max: z.number().nullable(),
  last_trip_date: ymd.nullable(),
  last_shipment_code: z.string().max(50).nullable(),
});

/** Ghi các tuyến đã chọn vào bảng giá (đã có thì cập nhật giá) */
export async function saveTripRates(rows: z.input<typeof tripRow>[]): Promise<ActionResult<number>> {
  return runAction(async () => {
    await requirePermission("price_lists.update");
    const p = z.array(tripRow).min(1, "Chưa chọn tuyến nào").max(5000).safeParse(rows);
    if (!p.success) throw new ActionError(p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ");
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("save_route_rates", { p_rows: p.data });
    if (error) throw error;
    revalidatePath(PATH);
    return Number(data);
  });
}

const rateSchema = z.object({
  id: uuid.nullable(),
  rate_kind: z.enum(["customer", "carrier"]),
  party_id: z.uuid("Chọn khách hàng hoặc nhà xe"),
  pickup_location_id: z.uuid("Chọn điểm nhận"),
  delivery_location_id: z.uuid("Chọn điểm giao"),
  empty_return_location_id: uuid.nullable(),
  vehicle_class: z.enum(["cont", "truck"]),
  container_size: z.enum(["20", "40", "45"]).nullable(),
  max_tons: z.number().min(0).nullable(),
  pricing_unit: z.enum(["trip", "ton"]),
  unit_price: z.number("Nhập đơn giá").positive("Đơn giá phải lớn hơn 0"),
  fuel_pct: z.number().min(0, "% dầu từ 0 đến 100").max(100, "% dầu từ 0 đến 100").nullable(),
  status: z.enum(["active", "inactive"]),
  notes: z.string().max(500).nullable(),
});
export type RateInput = z.input<typeof rateSchema>;

/** Thêm / sửa một dòng giá theo tuyến */
export async function saveRouteRate(input: RateInput): Promise<ActionResult> {
  return runAction(async () => {
    await requirePermission(input.id ? "price_lists.update" : "price_lists.create");
    const p = rateSchema.safeParse(input);
    if (!p.success) throw new ActionError(p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ");
    const { id, party_id, ...d } = p.data;
    const row = {
      ...d,
      customer_id: d.rate_kind === "customer" ? party_id : null,
      supplier_id: d.rate_kind === "carrier" ? party_id : null,
      container_size: d.vehicle_class === "cont" ? d.container_size : null,
      // Giá theo tấn áp cho mọi trọng tải
      max_tons: d.vehicle_class === "truck" && d.pricing_unit === "trip" ? d.max_tons : null,
      notes: d.notes?.trim() || null,
      source: "manual",
    };
    const supabase = await createClient();
    const q = id ? supabase.from("route_rates").update(row).eq("id", id) : supabase.from("route_rates").insert(row);
    const { data, error } = await q.select("id");
    if (error?.code === "23505") throw new ActionError("Tuyến này đã có giá cho cùng loại xe và điểm hạ rỗng. Hãy sửa dòng đang có.");
    if (error) throw error;
    if (!data?.length) throw new ActionError("Không tìm thấy dòng giá, tải lại trang.");
    revalidatePath(PATH);
  }, "Đã lưu giá theo tuyến.");
}

export async function deleteRouteRates(ids: string[]): Promise<ActionResult> {
  return runAction(async () => {
    await requirePermission("price_lists.delete");
    const p = z.array(uuid).min(1).max(5000).safeParse(ids);
    if (!p.success) throw new ActionError("Dữ liệu không hợp lệ");
    const supabase = await createClient();
    for (let i = 0; i < p.data.length; i += 200) {
      const { error } = await supabase
        .from("route_rates")
        .delete()
        .in("id", p.data.slice(i, i + 200));
      if (error) throw error;
    }
    revalidatePath(PATH);
  }, "Đã xóa giá theo tuyến.");
}

/** Chuyến còn trống cước, kèm giá theo tuyến sẽ điền */
export async function loadPendingTrips(input: z.input<typeof range>): Promise<ActionResult<PendingTrip[]>> {
  return runAction(async () => {
    await requirePermission("price_lists.view");
    return (await rpcAll("route_rate_pending", input)).map(
      (r) => ({ ...r, tons: num(r.tons), customer_price: num(r.customer_price), carrier_price: num(r.carrier_price) }) as unknown as PendingTrip,
    );
  });
}

/** Điền giá theo tuyến cho các chuyến đã chọn (chỉ ô còn trống) */
export async function applyRouteRates(ids: string[]): Promise<ActionResult<{ customer: number; carrier: number; errors: string[] }>> {
  return runAction(async () => {
    await requirePermission("dispatch.update", "shipments.update");
    const p = z.array(uuid).min(1, "Chưa chọn chuyến nào").max(2000).safeParse(ids);
    if (!p.success) throw new ActionError(p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ");
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("apply_route_rates", { p_ids: p.data });
    if (error) throw error;
    for (const x of [PATH, "/dieu-phoi", "/chuyen-xe", "/thue-ngoai", "/cong-no", "/bao-cao"]) revalidatePath(x, "layout");
    return data as { customer: number; carrier: number; errors: string[] };
  });
}
