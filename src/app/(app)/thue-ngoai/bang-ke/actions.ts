"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ActionError, requirePermission, runAction, type ActionResult } from "@/lib/auth/action";
import { createClient } from "@/lib/supabase/server";
import { loadCarrierStatement } from "@/lib/freight-statement-data";
import { STATEMENT_STATUS_OPTIONS, carrierStatementFileName, resolveColumns, statementConfigSchema } from "@/lib/freight-statement";
import { buildStatementWorkbook } from "@/lib/freight-statement-excel";
import { surchargeTypeOf, surchargeTypes } from "@/lib/carrier-surcharge";

const YMD = /^\d{4}-\d{2}-\d{2}$/;

const exportSchema = z.object({
  nx: z.string().uuid({ message: "Chọn nhà xe 3PL." }),
  kh: z.union([z.string().uuid(), z.literal("")]).default(""),
  tu: z.string().regex(YMD),
  den: z.string().regex(YMD),
  tt: z.enum(STATEMENT_STATUS_OPTIONS.map((o) => o.value) as [string, ...string[]]),
  config: statementConfigSchema,
  /** Chuyến người dùng bỏ tích (hoặc lọc bằng ô tìm kiếm): không đưa vào bảng kê */
  excludeIds: z.array(z.string().uuid()).max(2000).default([]),
});

/** Xuất bảng kê 3PL ra Excel: nhà xe (trái), tiêu đề (giữa), công ty GHA (phải), bảng chuyến đã tích, tổng, ký nhận */
export async function exportCarrierStatementExcel(input: z.input<typeof exportSchema>): Promise<ActionResult<{ base64: string; filename: string; count: number }>> {
  return runAction(async () => {
    const me = await requirePermission("reports.view", "receivables.view");
    if (!me.permissions.has("carriers.view")) throw new ActionError("Bạn không có quyền xem chi phí 3PL.");
    const d = exportSchema.parse(input);
    const supabase = await createClient();
    const data = await loadCarrierStatement(supabase, me.permissions, { nx: d.nx, kh: d.kh, tu: d.tu, den: d.den, tt: d.tt as "giao" });
    if (!data.customer) throw new ActionError("Không tìm thấy nhà xe 3PL.");
    const skip = new Set(d.excludeIds);
    const rows = data.rows.filter((r) => !skip.has(r.id)).map((r, i) => ({ ...r, cells: { ...r.cells, stt: i + 1 } }));
    const cols = resolveColumns(data.catalog, d.config);
    if (!cols.length) throw new ActionError("Chọn ít nhất một cột cho bảng kê.");
    const buf = await buildStatementWorkbook(d.config, data.customer, d.tu, d.den, cols, rows, data.catalog);
    return { base64: Buffer.from(buf).toString("base64"), filename: `${carrierStatementFileName(data.customer.code, d.tu, d.den)}.xlsx`, count: rows.length };
  });
}

const surchargeSchema = z
  .array(z.object({ shipmentId: z.string().uuid(), feeTypeId: z.string().uuid(), amount: z.number().positive("Số tiền phải lớn hơn 0").max(1_000_000_000) }))
  .min(1, "Chưa chọn dòng nào")
  .max(500, "Tối đa 500 khoản một lần");

type CostLine = {
  shipment_id: string;
  cost_kind: string;
  fee_type_id: string | null;
  supplier_id: string | null;
  description: string | null;
  quantity: number | null;
  unit_price: number | null;
  fuel_pct: number | null;
  amount: number | null;
  ref_no: string | null;
  note: string | null;
};

/**
 * Thêm phụ thu vận chuyển (vé cảng SP-ITC / VICT, hạ rỗng xa + BOT, neo) vào chi phí trả nhà xe 3PL của từng chuyến,
 * cập nhật công nợ phải trả. Giữ nguyên các khoản đã có; chuyến (hoặc nhóm xe ghép) đã có phụ thu cùng loại thì bỏ qua.
 */
export async function addCarrierSurcharges(input: z.input<typeof surchargeSchema>): Promise<ActionResult<{ count: number; total: number; errors: string[] }>> {
  return runAction(async () => {
    const me = await requirePermission("dispatch.update", "shipments.update", "receivables.create");
    if (!me.permissions.has("carriers.view")) throw new ActionError("Bạn không có quyền nhập chi phí 3PL.");
    const p = surchargeSchema.safeParse(input);
    if (!p.success) throw new ActionError(p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ");
    const supabase = await createClient();
    const typesRes = await supabase.from("fee_types").select("id, name, fee_group:fee_groups(report_role)").eq("is_active", true);
    if (typesRes.error) throw typesRes.error;
    const feeTypes = (typesRes.data ?? []) as unknown as { id: string; name: string; fee_group: { report_role: string | null } | null }[];
    const types = surchargeTypes(feeTypes);
    const nameOf = new Map(feeTypes.map((t) => [t.id, t.name]));

    const byShipment = new Map<string, Map<string, number>>();
    for (const i of p.data) byShipment.set(i.shipmentId, (byShipment.get(i.shipmentId) ?? new Map<string, number>()).set(i.feeTypeId, i.amount));
    const out = { count: 0, total: 0, errors: [] as string[] };

    const one = async (id: string, items: Map<string, number>) => {
      let code = "";
      try {
        const shipRes = await supabase.from("shipment_list").select("shipment_code, carrier_supplier_id, load_group_id").eq("id", id).maybeSingle();
        if (shipRes.error) throw shipRes.error;
        const ship = shipRes.data as { shipment_code: string; carrier_supplier_id: string | null; load_group_id: string | null } | null;
        if (!ship) throw new ActionError("Không tìm thấy chuyến");
        code = ship.shipment_code;
        if (!ship.carrier_supplier_id) throw new ActionError("Chuyến không có nhà xe 3PL");
        let members = [id];
        if (ship.load_group_id) {
          const g = await supabase.from("shipments").select("id").eq("load_group_id", ship.load_group_id).neq("status", "cancelled");
          if (g.error) throw g.error;
          members = [...new Set([id, ...(g.data ?? []).map((x) => x.id as string)])];
        }
        const [costRes, feeRes, payRes] = await Promise.all([
          supabase
            .from("shipment_carrier_costs")
            .select("shipment_id, cost_kind, fee_type_id, supplier_id, description, quantity, unit_price, fuel_pct, amount, ref_no, note")
            .in("shipment_id", members)
            .order("line_no"),
          supabase.from("shipment_fees").select("shipment_id, fee_type_id, amount").in("shipment_id", members),
          supabase.from("payables").select("invoice_no, due_date").eq("shipment_id", id).eq("kind", "carrier").neq("status", "cancelled").maybeSingle(),
        ]);
        if (costRes.error) throw costRes.error;
        if (feeRes.error) throw feeRes.error;
        if (payRes.error) throw payRes.error;
        const cust = new Map<string, Record<string, number>>();
        for (const f of (feeRes.data ?? []) as { shipment_id: string; fee_type_id: string | null; amount: number }[]) {
          if (!f.fee_type_id || !types.freight.has(f.fee_type_id)) continue;
          const m = cust.get(f.shipment_id) ?? {};
          m[f.fee_type_id] = (m[f.fee_type_id] ?? 0) + Number(f.amount);
          cust.set(f.shipment_id, m);
        }
        const all = (costRes.data ?? []) as CostLine[];
        const own = all.filter((l) => l.shipment_id === id);
        // Xe ghép: khoản vừa chuyển cho chuyến khác trong nhóm ở cùng lần bấm này không tính là trùng
        const have = new Set(
          all.filter((l) => l.shipment_id === id || !byShipment.has(l.shipment_id)).map((l) => surchargeTypeOf(l, types, cust.get(l.shipment_id))),
        );
        const add = [...items].filter(([t]) => types.freight.has(t) && !have.has(t));
        if (!add.length) return;
        const { error } = await supabase.rpc("set_shipment_carrier_costs", {
          p_shipment_id: id,
          p_supplier_id: ship.carrier_supplier_id,
          p_lines: [
            ...own.map((l) => ({
              kind: l.cost_kind,
              fee_type_id: l.fee_type_id,
              supplier_id: l.supplier_id,
              description: l.description,
              quantity: l.quantity,
              unit_price: l.unit_price,
              fuel_pct: l.fuel_pct,
              amount: l.amount,
              ref_no: l.ref_no,
              note: l.note,
            })),
            ...add.map(([t, amount]) => ({ kind: "other", fee_type_id: t, description: nameOf.get(t) ?? "Phụ thu", amount })),
          ],
          p_invoice_no: (payRes.data?.invoice_no as string | null) ?? null,
          p_due_date: (payRes.data?.due_date as string | null) ?? null,
        });
        if (error) throw error;
        out.count += add.length;
        out.total += add.reduce((a, [, v]) => a + v, 0);
      } catch (e) {
        out.errors.push(`${code || "Chuyến"}: ${(e as { message?: string })?.message ?? "không lưu được"}`);
      }
    };
    const queue = [...byShipment];
    for (let i = 0; i < queue.length; i += 6) await Promise.all(queue.slice(i, i + 6).map(([id, items]) => one(id, items)));

    for (const path of ["/thue-ngoai/bang-ke", "/thue-ngoai", "/cong-no", "/bao-cao"]) revalidatePath(path);
    return out;
  });
}
