"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ActionError, requirePermission, runAction, type ActionResult } from "@/lib/auth/action";
import { sanitizeSearch } from "@/lib/entities/server";

const schema = z.object({
  direction: z.enum(["sale", "purchase"]),
  taxCode: z.string().max(20).nullable(),
  name: z.string().max(300).nullable(),
  isFuel: z.boolean(),
  hasCategory: z.boolean(),
});

export type InvoiceMatch = {
  customer_id?: string;
  supplier_id?: string;
  /** Tên khớp trong danh mục (để báo cho người dùng) */
  matched?: string;
  category_id?: string;
};

/**
 * Sau khi đọc ảnh hóa đơn: tìm khách hàng (bán ra) / nhà cung cấp (mua vào) trong danh mục theo MST, rồi theo tên;
 * gợi ý hạng mục khi còn trống (xăng dầu; nhà xe 3PL đã chạy cho GHA: Thuê xe ngoài 3PL; bán ra: hạng mục đầu tiên, thường là Cước vận chuyển). Không tạo mới gì.
 */
export async function matchInvoicePartner(input: z.input<typeof schema>): Promise<ActionResult<InvoiceMatch>> {
  return runAction(async () => {
    await requirePermission("overhead.create", "overhead.update");
    const d = schema.parse(input);
    const supabase = await createClient();
    const out: InvoiceMatch = {};
    const table = d.direction === "sale" ? "customers" : "suppliers";
    let hit: { id: string; name: string } | null = null;
    const tax = d.taxCode?.replace(/\s/g, "") ?? "";
    if (tax) {
      const { data } = await supabase.from(table).select("id, name").eq("tax_code", tax).limit(1);
      hit = (data?.[0] as { id: string; name: string } | undefined) ?? null;
    }
    const term = sanitizeSearch(d.name ?? "");
    if (!hit && term.length >= 4) {
      const { data } = await supabase.from(table).select("id, name").ilike("name", term).limit(2);
      if (data?.length === 1) hit = data[0] as { id: string; name: string };
    }
    if (hit) {
      if (d.direction === "sale") out.customer_id = hit.id;
      else out.supplier_id = hit.id;
      out.matched = hit.name;
    }
    if (!d.hasCategory) {
      let q = supabase.from("tax_invoice_categories").select("id, name").eq("direction", d.direction).eq("is_active", true);
      if (d.direction === "purchase") {
        if (d.isFuel) q = q.ilike("name", "%xăng%");
        else if (hit && (await isCarrier(supabase, hit.id))) q = q.ilike("name", "%3PL%");
        else return out;
      }
      const { data } = await q.order("sort_order").limit(1);
      if (data?.[0]) out.category_id = (data[0] as { id: string }).id;
    }
    return out;
  });
}

/** Nhà cung cấp đã từng chạy xe thuê ngoài 3PL cho GHA */
async function isCarrier(supabase: Awaited<ReturnType<typeof createClient>>, supplierId: string): Promise<boolean> {
  const { data } = await supabase.from("shipments").select("id").eq("carrier_supplier_id", supplierId).limit(1);
  return Boolean(data?.length);
}

const paidSchema = z.object({
  ids: z.array(z.string().uuid()).min(1, "Chưa chọn hóa đơn nào").max(500),
  paid: z.boolean(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày thanh toán không hợp lệ").optional(),
});

/** Đánh dấu hóa đơn (một hoặc nhiều) là Đã thanh toán kèm ngày, hoặc hủy về Chưa thanh toán */
export async function setInvoicesPaid(input: z.input<typeof paidSchema>): Promise<ActionResult<{ count: number }>> {
  return runAction(async () => {
    await requirePermission("overhead.update");
    const p = paidSchema.safeParse(input);
    if (!p.success) throw new ActionError(p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.");
    const d = p.data;
    if (d.paid && !d.date) throw new ActionError("Chọn ngày thanh toán.");
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("tax_invoices")
      .update(d.paid ? { payment_status: "paid", paid_date: d.date } : { payment_status: "unpaid", paid_date: null })
      .in("id", d.ids)
      .select("id");
    if (error) throw error;
    revalidatePath("/so-hoa-don");
    return { count: (data ?? []).length };
  });
}

export type UnpaidInvoice = {
  id: string;
  invoice_date: string;
  invoice_symbol: string | null;
  invoice_no: string | null;
  partner_name: string | null;
  description: string | null;
  total_amount: number;
};

/** Hóa đơn mua vào chưa thanh toán (để tick nhiều hóa đơn cùng lúc) */
export async function listUnpaidPurchaseInvoices(): Promise<ActionResult<UnpaidInvoice[]>> {
  return runAction(async () => {
    await requirePermission("overhead.view");
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("tax_invoices")
      .select("id, invoice_date, invoice_symbol, invoice_no, partner_name, description, total_amount")
      .eq("direction", "purchase")
      .eq("payment_status", "unpaid")
      .order("partner_name")
      .order("invoice_date")
      .limit(2000);
    if (error) throw error;
    return ((data ?? []) as UnpaidInvoice[]).map((r) => ({ ...r, total_amount: Number(r.total_amount ?? 0) }));
  });
}
