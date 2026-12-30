"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ActionError, requirePermission, runAction, type ActionResult } from "@/lib/auth/action";

const uuid = z.uuid("Giá trị không hợp lệ");
const pct = z.number("Nhập % phí dịch vụ").min(0, "% phí dịch vụ phải từ 0 đến 100").max(100, "% phí dịch vụ phải từ 0 đến 100");
const rateSchema = z.object({
  id: uuid.nullable(),
  supplierId: z.uuid("Chọn nhà xe 3PL"),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày áp dụng"),
  pct,
  note: z.string().max(300).optional(),
});

export type ServiceFeeResult = {
  /** Số chuyến đã tính lại */
  updated: number;
  /** Chuyến đã trả tiền theo số cũ nên giữ nguyên */
  kept: string[];
  errors: string[];
};

async function call(fn: string, args: Record<string, unknown>): Promise<ServiceFeeResult> {
  const me = await requirePermission("dispatch.update", "shipments.update", "receivables.create");
  if (!me.permissions.has("carriers.view")) throw new ActionError("Bạn không có quyền sửa phí dịch vụ 3PL.");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    if (error.code === "PGRST202") throw new ActionError("Cần chạy SQL 9074 trên Supabase để dùng phí dịch vụ 3PL.");
    throw error;
  }
  for (const p of ["/thue-ngoai", "/thue-ngoai/bang-ke", "/cong-no", "/bao-cao", "/bao-cao/nhap-thu-chi", "/chuyen-xe"]) revalidatePath(p);
  const r = data as Partial<ServiceFeeResult> | null;
  return { updated: Number(r?.updated) || 0, kept: r?.kept ?? [], errors: r?.errors ?? [] };
}

/** Thêm / sửa mức % phí dịch vụ của nhà xe, tính lại các chuyến từ ngày áp dụng */
export async function saveServiceFeeRate(input: z.input<typeof rateSchema>): Promise<ActionResult<ServiceFeeResult>> {
  return runAction(async () => {
    const p = rateSchema.safeParse(input);
    if (!p.success) throw new ActionError(p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ");
    const d = p.data;
    return call("save_carrier_service_fee_rate", { p_supplier_id: d.supplierId, p_from_date: d.fromDate, p_pct: d.pct, p_note: d.note ?? null, p_id: d.id });
  });
}

export async function deleteServiceFeeRate(id: string): Promise<ActionResult<ServiceFeeResult>> {
  return runAction(async () => call("delete_carrier_service_fee_rate", { p_id: uuid.parse(id) }));
}

/** Sửa % riêng cho các chuyến đã tích: 0 = không thu, null = trở lại mức chung của nhà xe */
export async function setShipmentServiceFee(input: { shipmentIds: string[]; pct: number | null }): Promise<ActionResult<ServiceFeeResult>> {
  return runAction(async () => {
    const p = z.object({ shipmentIds: z.array(uuid).min(1, "Chưa chọn chuyến nào").max(4000), pct: pct.nullable() }).safeParse(input);
    if (!p.success) throw new ActionError(p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ");
    return call("set_shipment_service_fee", { p_shipment_ids: p.data.shipmentIds, p_pct: p.data.pct });
  });
}
