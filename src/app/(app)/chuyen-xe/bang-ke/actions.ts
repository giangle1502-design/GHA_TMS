"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { ActionError, requirePermission, runAction, type ActionResult } from "@/lib/auth/action";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/entities/record";
import { isStatementPortal, loadStatement } from "@/lib/freight-statement-data";
import {
  CARRIER_STATEMENT_TABLE_KEY,
  STATEMENT_ALL_CUSTOMERS,
  STATEMENT_STATUS_OPTIONS,
  STATEMENT_TABLE_KEY,
  resolveColumns,
  statementConfigSchema,
  statementCustomerIds,
  statementFileName,
  type StatementVariant,
} from "@/lib/freight-statement";
import { buildStatementWorkbook } from "@/lib/freight-statement-excel";

const YMD = /^\d{4}-\d{2}-\d{2}$/;

const exportSchema = z.object({
  /** Một hoặc nhiều id khách hàng cách nhau dấu phẩy, hoặc "all" (tài khoản khách) */
  kh: z.string().max(4000).refine((v) => v === STATEMENT_ALL_CUSTOMERS || statementCustomerIds(v).length > 0, { message: "Chọn khách hàng." }),
  tu: z.string().regex(YMD),
  den: z.string().regex(YMD),
  tt: z.enum(STATEMENT_STATUS_OPTIONS.map((o) => o.value) as [string, ...string[]]),
  config: statementConfigSchema,
  /** Chuyến người dùng bỏ ra khỏi bảng kê (bỏ tích hoặc lọc bằng ô tìm kiếm) */
  excludeIds: z.array(z.string().uuid()).max(2000).default([]),
});

/** Xuất bảng kê cước ra Excel: thông tin khách (trái), tiêu đề (giữa), công ty Khánh Hà (phải), bảng chuyến, tổng, ký nhận */
export async function exportStatementExcel(input: z.input<typeof exportSchema>): Promise<ActionResult<{ base64: string; filename: string; count: number }>> {
  return runAction(async () => {
    const me = await requirePermission("shipments.export", "statements.export");
    const portal = isStatementPortal(me.permissions);
    if (!me.permissions.has("shipments.export") && !portal) throw new ActionError("Bạn không có quyền thực hiện thao tác này.");
    const d = exportSchema.parse(input);
    if (d.kh === STATEMENT_ALL_CUSTOMERS && !portal) throw new ActionError("Chọn khách hàng.");
    const supabase = await createClient();
    const data = await loadStatement(supabase, me.permissions, { kh: d.kh, tu: d.tu, den: d.den, tt: d.tt as "giao" });
    if (!data.customer) throw new ActionError("Không tìm thấy khách hàng.");
    const skip = new Set(d.excludeIds);
    const rows = data.rows.filter((r) => !skip.has(r.id)).map((r, i) => ({ ...r, cells: { ...r.cells, stt: i + 1 } }));
    const cols = resolveColumns(data.catalog, d.config);
    if (!cols.length) throw new ActionError("Chọn ít nhất một cột cho bảng kê.");
    const buf = await buildStatementWorkbook(d.config, data.customer, d.tu, d.den, cols, rows, data.catalog);
    return { base64: Buffer.from(buf).toString("base64"), filename: `${statementFileName(data.customer.code, d.tu, d.den)}.xlsx`, count: rows.length };
  });
}

const templateSchema = z.object({
  id: z.string().uuid().nullable(),
  name: z.string().trim().min(1, "Đặt tên mẫu.").max(80),
  shared: z.boolean(),
  config: statementConfigSchema,
  /** customer = bảng kê khách hàng; carrier = bảng kê 3PL (Xe thuê ngoài 3PL) */
  variant: z.enum(["customer", "carrier"]).default("customer"),
});

const tableKeyOf = (v: StatementVariant) => (v === "carrier" ? CARRIER_STATEMENT_TABLE_KEY : STATEMENT_TABLE_KEY);
const pathOf = (v: StatementVariant) => (v === "carrier" ? "/thue-ngoai/bang-ke" : "/chuyen-xe/bang-ke");

/** Lưu mẫu bảng kê (cột, tên cột, tiêu đề, chữ ký). Mẫu dùng chung cần quyền cấu hình hệ thống. */
export async function saveStatementTemplate(input: z.input<typeof templateSchema>): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const d = templateSchema.parse(input);
    const me = d.variant === "carrier" ? await requirePermission("reports.view", "receivables.view") : await requirePermission("shipments.view");
    const tableKey = tableKeyOf(d.variant);
    if (d.shared && !me.permissions.has("settings.configure")) throw new ActionError("Chỉ người có quyền Cấu hình hệ thống mới lưu được mẫu dùng chung. Hãy bỏ chọn Dùng chung để lưu mẫu riêng.");
    const supabase = await createClient();
    const row = {
      table_key: tableKey,
      scope: d.shared ? "system" : "user",
      user_id: d.shared ? null : me.id,
      role_id: null,
      name: d.name,
      is_default: false,
      config: d.config,
    };
    if (d.id) {
      const { data, error } = await supabase.from("table_view_preferences").update(row).eq("id", d.id).eq("table_key", tableKey).select("id");
      if (error) throw error;
      if (!data?.length) throw new ActionError("Không sửa được mẫu này (mẫu dùng chung chỉ người có quyền Cấu hình hệ thống sửa được).");
      revalidatePath(pathOf(d.variant));
      return { id: d.id };
    }
    const { data, error } = await supabase.from("table_view_preferences").insert(row).select("id").single();
    if (error) {
      if (error.code === "23505") throw new ActionError("Đã có mẫu cùng tên. Đặt tên khác hoặc chọn mẫu đó rồi bấm Lưu mẫu.");
      throw error;
    }
    revalidatePath(pathOf(d.variant));
    return { id: (data as { id: string }).id };
  }, "Đã lưu mẫu bảng kê.");
}

export async function deleteStatementTemplate(id: string, variant: StatementVariant = "customer"): Promise<ActionResult> {
  return runAction(async () => {
    if (variant === "carrier") await requirePermission("reports.view", "receivables.view");
    else await requirePermission("shipments.view");
    if (!isUuid(id)) throw new ActionError("Mẫu không hợp lệ.");
    const supabase = await createClient();
    const { data, error } = await supabase.from("table_view_preferences").delete().eq("id", id).eq("table_key", tableKeyOf(variant === "carrier" ? "carrier" : "customer")).select("id");
    if (error) throw error;
    if (!data?.length) throw new ActionError("Không xóa được mẫu này (mẫu dùng chung chỉ người có quyền Cấu hình hệ thống xóa được).");
    revalidatePath(pathOf(variant === "carrier" ? "carrier" : "customer"));
  }, "Đã xóa mẫu.");
}
