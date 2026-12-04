"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ActionError, requirePermission, runAction, type ActionResult } from "@/lib/auth/action";

const uuid = z.uuid("Giá trị không hợp lệ");
const itemSchema = z.object({ shipmentId: uuid, feeTypeId: uuid, amount: z.number().positive().max(1_000_000_000_000).nullable().optional() });
const itemsSchema = z.array(itemSchema).min(1, "Chưa chọn dòng nào").max(2000, "Tối đa 2,000 dòng một lần");

function refresh() {
  revalidatePath("/thue-ngoai/chi-ho-cho-chuyen");
  revalidatePath("/thue-ngoai");
  revalidatePath("/thue-ngoai/bang-ke");
  revalidatePath("/cong-no");
}

export type TransferResult = { count: number; total: number; errors: { code: string | null; error: string }[] };

/** Chuyển phí chi hộ thu khách thành khoản "Chi hộ 3PL" phải trả nhà xe (cùng loại phí, số tiền, số HĐ) */
export async function transferPassToCarrier(input: z.input<typeof itemsSchema>): Promise<ActionResult<TransferResult>> {
  return runAction(async () => {
    await requirePermission("dispatch.update", "shipments.update", "receivables.create");
    const p = itemsSchema.safeParse(input);
    if (!p.success) throw new ActionError(p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ");
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("transfer_pass_to_carrier", {
      p_items: p.data.map((i) => ({ shipment_id: i.shipmentId, fee_type_id: i.feeTypeId, amount: i.amount ?? null })),
    });
    if (error) throw error;
    refresh();
    const r = data as { count: number; total: number; errors: { code: string | null; error: string }[] };
    return { count: Number(r.count) || 0, total: Number(r.total) || 0, errors: r.errors ?? [] };
  });
}

/** Bỏ qua (phí không trả 3PL) hoặc khôi phục lại danh sách chờ chuyển */
export async function setPassCarrierSkip(input: { items: z.input<typeof itemsSchema>; skip: boolean; reason?: string }): Promise<ActionResult<number>> {
  return runAction(async () => {
    await requirePermission("dispatch.update", "shipments.update", "receivables.create");
    const p = itemsSchema.safeParse(input.items);
    if (!p.success) throw new ActionError(p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ");
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("set_pass_carrier_skip", {
      p_items: p.data.map((i) => ({ shipment_id: i.shipmentId, fee_type_id: i.feeTypeId })),
      p_skip: input.skip,
      p_reason: input.reason?.trim().slice(0, 300) || null,
    });
    if (error) throw error;
    refresh();
    return Number(data) || 0;
  });
}
