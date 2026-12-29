"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ActionError, requirePermission, runAction, toUserMessage, type ActionResult } from "@/lib/auth/action";
import { loadRevenueCostRows } from "@/lib/finance/revenue-cost";
import { coreKey, matchKey } from "@/lib/paste-orders";
import { isPaidText, isTextField, type RcChange, type RcChangeResult, type RcField, type RcRow } from "@/lib/finance/revenue-cost-types";

const MAX = 100_000_000_000;
const changeSchema = z.object({
  shipmentId: z.uuid(),
  code: z.string().max(200),
  field: z.string().regex(/^(price|fuel|c3price|c3fuel|c3pass|c3other|invoice|c3inv|c3passref|cont|emptyret|fee:[0-9a-f-]{36}|feeref:[0-9a-f-]{36}|paid:[0-9a-f-]{36})$/i, "Ô nhập không hợp lệ"),
  value: z.union([z.number().min(0, "Số tiền không được âm").max(MAX), z.string().trim().max(300, "Tối đa 300 ký tự")]).nullable(),
}).refine((c) => (isTextField(c.field as RcField) ? typeof c.value !== "number" : typeof c.value !== "string"), { message: "Giá trị không đúng kiểu ô" });
const changeSchemaLen = changeSchema.refine((c) => c.field === "emptyret" || typeof c.value !== "string" || c.value.trim().length <= 100, { message: "Số hóa đơn / số cont tối đa 100 ký tự" });
const batchSchema = z.array(changeSchemaLen).min(1, "Chưa có thay đổi nào").max(3000, "Mỗi lần ghi tối đa 3,000 ô");

type Sb = Awaited<ReturnType<typeof createClient>>;
type Ch = z.infer<typeof changeSchema> & { field: RcField };
/** Giá trị số của ô (ô số hóa đơn là chữ) */
const nv = (c: { value: number | string | null } | undefined) => (typeof c?.value === "number" ? c.value : null);
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/**
 * Ghi các ô của màn hình "Nhập doanh thu và chi phí" (gõ trên bảng hoặc nhập lại từ file Excel đã sửa).
 * Mỗi chuyến: đơn giá / % dầu → chuyến; phí thu khách → set_shipment_fees; cước, chi hộ, chi phí khác 3PL → set_shipment_carrier_costs
 * (giữ nguyên các dòng khác, bốc xếp, nhà xe, số HĐ). Lỗi ở chuyến nào chỉ bỏ chuyến đó, các chuyến khác vẫn ghi.
 *
 * opts.rows (gõ trên bảng): trả về các dòng vừa sửa đã tính lại, KHÔNG revalidatePath. revalidatePath trong server action
 * làm Next dựng lại cả trang hiện tại (đọc lại toàn bộ chuyến trong khoảng ngày) rồi mới trả lời, đó là chỗ chậm khi gõ từng ô.
 * Các trang khác luôn render động nên mở ra vẫn thấy số mới.
 */
export async function saveRevenueCost(
  input: RcChange[],
  opts: { rows?: boolean } = {},
): Promise<ActionResult<{ results: RcChangeResult[]; saved: number; rows?: RcRow[] }>> {
  return runAction(async () => {
    const me = await requirePermission("shipments.update", "dispatch.update", "receivables.create");
    const p = batchSchema.safeParse(input);
    if (!p.success) throw new ActionError(p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ");
    const changes = p.data as Ch[];
    if (changes.some((c) => c.field.startsWith("c3")) && !me.permissions.has("carriers.view")) throw new ActionError("Bạn không có quyền nhập chi phí 3PL.");
    if (changes.some((c) => c.field === "fuel" && typeof c.value === "number" && c.value > 100)) throw new ActionError("% dầu phải từ 0 đến 100.");
    if (changes.some((c) => c.field === "c3fuel" && typeof c.value === "number" && c.value > 100)) throw new ActionError("% dầu 3PL phải từ 0 đến 100.");
    const supabase = await createClient();

    const by = new Map<string, Ch[]>();
    for (const c of changes) by.set(c.shipmentId, [...(by.get(c.shipmentId) ?? []).filter((x) => x.field !== c.field), c]);
    const results: RcChangeResult[] = [];
    const jobs = [...by.entries()];
    // Ghi 6 chuyến cùng lúc
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(6, jobs.length) }, async () => {
        while (next < jobs.length) {
          const [id, list] = jobs[next++];
          results.push(...(await saveShipment(supabase, id, list)));
        }
      }),
    );
    const saved = results.filter((r) => r.ok).length;
    if (opts.rows) {
      let rows: RcRow[] | undefined;
      try {
        rows = await loadRevenueCostRows(supabase, [...by.keys()]);
      } catch {
        rows = undefined; // đã ghi xong; chỉ không tính lại được dòng → trình duyệt tự tải lại trang
      }
      return { results, saved, rows };
    }
    revalidatePath("/bao-cao/nhap-thu-chi");
    revalidatePath("/chuyen-xe");
    revalidatePath("/thue-ngoai");
    return { results, saved };
  });
}

async function saveShipment(supabase: Sb, id: string, list: Ch[]): Promise<RcChangeResult[]> {
  const out: RcChangeResult[] = [];
  const step = async (part: Ch[], fn: () => Promise<void>) => {
    if (!part.length) return;
    try {
      await fn();
      out.push(...part.map((c) => ({ ...c, ok: true })));
    } catch (e) {
      const error = toUserMessage(e);
      out.push(...part.map((c) => ({ ...c, ok: false, error })));
    }
  };
  const price = list.filter((c) => c.field === "price" || c.field === "fuel");
  const fees = list.filter((c) => c.field.startsWith("fee:") || c.field.startsWith("feeref:"));
  const refs3 = list.filter((c) => c.field === "c3inv" || c.field === "c3passref");
  const carrier = list.filter((c) => c.field.startsWith("c3") && !refs3.includes(c));
  const inv = list.filter((c) => c.field === "invoice");
  const where = list.filter((c) => c.field === "cont" || c.field === "emptyret");
  const paid = list.filter((c) => c.field.startsWith("paid:"));
  await step(inv, () => saveInvoice(supabase, id, inv[0]));
  await step(where, () => saveContDepot(supabase, id, where));
  await step(price, () => savePrice(supabase, id, price));
  await step(fees, () => saveFees(supabase, id, fees));
  await step(carrier, () => saveCarrier(supabase, id, carrier));
  // Đã thanh toán phí chi hộ sau phí (phí vừa nhập trong cùng lần thì đã có dòng)
  for (const c of paid) await step([c], () => setPaid(supabase, id, c));
  // Số HĐ 3PL sau cùng (chi hộ / cước 3PL vừa nhập trong cùng lần thì đã có dòng)
  for (const c of refs3) await step([c], async () => void (await setRef(supabase, id, c.field === "c3inv" ? "c3inv" : "c3pass", null, c.value)));
  return out;
}

/** Tick / bỏ tick "Đã thanh toán" của một phí chi hộ (SQL 9049, xe ghép áp cả nhóm) */
async function setPaid(supabase: Sb, id: string, c: Ch) {
  const { error } = await supabase.rpc("set_rc_paid", { p_shipment_id: id, p_fee_type_id: c.field.slice(5), p_paid: isPaidText(typeof c.value === "string" ? c.value : null) });
  if (!error) return;
  if (error.code === "PGRST202" || /set_rc_paid/.test(error.message ?? "")) throw new ActionError("Cần chạy SQL 9049 trên Supabase để tick Đã thanh toán.");
  throw error;
}

/** Lỗi "chưa có hàm" khi CSDL chưa chạy SQL 9048 */
const noFn = (e: { code?: string; message?: string } | null) => Boolean(e && (e.code === "PGRST202" || /set_rc_ref/.test(e.message ?? "")));

/**
 * Chỉ đổi số hóa đơn (không đổi tiền) qua hàm set_rc_ref (SQL 9048): sửa được cả khi chuyến đã lập công nợ.
 * Trả false nếu CSDL chưa có hàm (để dùng cách cũ).
 */
async function setRef(supabase: Sb, id: string, kind: "fee" | "c3inv" | "c3pass", key: string | null, value: number | string | null): Promise<boolean> {
  const ref = typeof value === "string" ? value.trim() : "";
  const { error } = await supabase.rpc("set_rc_ref", { p_shipment_id: id, p_kind: kind, p_key: key, p_ref: ref || null });
  if (!error) return true;
  if (noFn(error)) {
    if (kind === "fee") return false;
    throw new ActionError("Cần chạy SQL 9048 trên Supabase để nhập số HĐ 3PL trên bảng.");
  }
  throw error;
}

/** Số hóa đơn cước của chuyến (SQL 9042); sửa được cả khi đã lập công nợ */
async function saveInvoice(supabase: Sb, id: string, c: Ch) {
  const v = typeof c.value === "string" ? c.value.trim() : "";
  const { data, error } = await supabase.from("shipments").update({ invoice_no: v || null }).eq("id", id).neq("status", "cancelled").select("id");
  if (error) throw error;
  if (!data?.length) throw new ActionError("Không sửa được chuyến (chuyến đã hủy hoặc không có quyền).");
}

/** Số cont, điểm hạ rỗng (ghép tên với danh mục, không tự thêm điểm mới) */
async function saveContDepot(supabase: Sb, id: string, list: Ch[]) {
  const patch: Record<string, unknown> = {};
  for (const c of list) {
    const v = typeof c.value === "string" ? c.value.trim() : "";
    if (c.field === "cont") patch.container_no = v ? v.toUpperCase().replace(/\s+/g, "") : null;
    else if (!v) patch.empty_return_location_id = null;
    else {
      const m = (await resolveDepots(supabase, [v])).get(v);
      if (!m || "error" in m) throw new ActionError(m?.error ?? `Không thấy điểm hạ rỗng "${v}" trong danh mục`);
      patch.empty_return_location_id = m.id;
    }
  }
  const { data, error } = await supabase.from("shipments").update(patch).eq("id", id).neq("status", "cancelled").select("id");
  if (error) throw error;
  if (!data?.length) throw new ActionError("Không sửa được chuyến (chuyến đã hủy hoặc không có quyền).");
}

type DepotMatch = { id: string; name: string } | { error: string };

/**
 * Ghép tên điểm hạ rỗng trong file với danh mục địa điểm: tên / mã giống hệt (bỏ dấu, ký tự đặc biệt) → tên gọi khác
 * (Dán từ Excel) → bỏ chữ chung "Depot, Bãi, Cảng…". Ưu tiên điểm đánh dấu hạ rỗng; tên không khớp hoặc khớp nhiều điểm thì báo.
 */
async function resolveDepots(supabase: Sb, names: string[]): Promise<Map<string, DepotMatch>> {
  type Loc = { id: string; name: string; code: string | null; is_depot: boolean | null };
  const locs: Loc[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("locations").select("id, name, code, is_depot").eq("is_sub_location", false).order("id").range(from, from + 999);
    if (error) throw error;
    locs.push(...((data ?? []) as Loc[]));
    if (!data || data.length < 1000) break;
  }
  const { data: al } = await supabase.from("name_aliases").select("alias_key, target_id").eq("kind", "location").limit(10000);
  const aliases = new Map(((al ?? []) as { alias_key: string; target_id: string }[]).map((a) => [a.alias_key, a.target_id]));
  const byId = new Map(locs.map((l) => [l.id, l]));
  const depots = locs.filter((l) => l.is_depot);
  const out = new Map<string, DepotMatch>();
  for (const n of names) {
    const k = matchKey(n);
    const ck = coreKey(n);
    const pick = (ls: Loc[]): DepotMatch | null =>
      ls.length === 1 ? { id: ls[0].id, name: ls[0].name } : ls.length > 1 ? { error: `"${n}" khớp ${ls.length} điểm (${ls.slice(0, 3).map((l) => l.name).join(", ")}…): sửa tên cho đúng` } : null;
    const al = aliases.get(k);
    const r =
      pick(depots.filter((l) => matchKey(l.name) === k || (l.code && matchKey(l.code) === k))) ??
      (al && byId.get(al) ? { id: al, name: byId.get(al)!.name } : null) ??
      pick(locs.filter((l) => matchKey(l.name) === k || (l.code && matchKey(l.code) === k))) ??
      (ck ? pick(depots.filter((l) => coreKey(l.name) === ck)) : null);
    out.set(n, r ?? { error: `Không thấy điểm hạ rỗng "${n}" trong danh mục (thêm ở Danh mục địa điểm, đánh dấu Điểm hạ rỗng, rồi nhập lại)` });
  }
  return out;
}

/** Kiểm tra trước các tên điểm hạ rỗng trong file Excel (bước xem trước, chưa ghi gì) */
export async function matchDepotNames(names: string[]): Promise<ActionResult<Record<string, DepotMatch>>> {
  return runAction(async () => {
    await requirePermission("shipments.update", "dispatch.update", "receivables.create");
    const list = [...new Set((Array.isArray(names) ? names : []).map((x) => String(x ?? "").trim()).filter((x) => x && x.length <= 300))].slice(0, 3000);
    if (!list.length) return {};
    return Object.fromEntries(await resolveDepots(await createClient(), list));
  });
}

/** Đơn giá, % dầu thu khách; tiền dầu do CSDL tự tính (Cước = Đơn giá × (1 + % dầu)) */
async function savePrice(supabase: Sb, id: string, list: Ch[]) {
  const { data: cur, error } = await supabase.from("shipments").select("status, receivable_id, fuel_support_base").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!cur) throw new ActionError("Không tìm thấy chuyến.");
  if (cur.status === "cancelled") throw new ActionError("Chuyến đã hủy.");
  if (cur.receivable_id) throw new ActionError("Chuyến đã lập công nợ phải thu, không sửa được giá.");
  const patch: Record<string, unknown> = {};
  for (const c of list) {
    if (c.field === "price") patch.unit_price = nv(c) ?? 0;
    else {
      patch.fuel_support_rate = nv(c);
      if (nv(c) === null) Object.assign(patch, { fuel_support_base: null, fuel_support_amount: 0 });
      else if (!cur.fuel_support_base) patch.fuel_support_base = "freight_revenue";
    }
  }
  const { data, error: upErr } = await supabase.from("shipments").update(patch).eq("id", id).select("id");
  if (upErr) throw upErr;
  if (!data?.length) throw new ActionError("Không sửa được chuyến (không có quyền hoặc chuyến đã khóa).");
}

/** Phí thu khách theo loại: sửa / thêm / bỏ một dòng, giữ nguyên các dòng phí khác */
async function saveFees(supabase: Sb, id: string, all: Ch[]) {
  // Số HĐ của phí đã có (không kèm đổi tiền phí đó): ghi riêng, sửa được cả khi đã lập công nợ
  const amountTypes = new Set(all.filter((c) => c.field.startsWith("fee:")).map((c) => c.field.slice(4)));
  const refOnly = all.filter((c) => c.field.startsWith("feeref:") && !amountTypes.has(c.field.slice(7)));
  let list = all;
  if (refOnly.length) {
    const { data: have, error: hErr } = await supabase.from("shipment_fees").select("fee_type_id").eq("shipment_id", id).in("fee_type_id", refOnly.map((c) => c.field.slice(7)));
    if (hErr) throw hErr;
    const exists = new Set((have ?? []).map((h) => h.fee_type_id as string));
    const done = new Set<Ch>();
    for (const c of refOnly) if (exists.has(c.field.slice(7)) && (await setRef(supabase, id, "fee", c.field.slice(7), c.value))) done.add(c);
    list = all.filter((c) => !done.has(c));
    if (!list.length) return;
  }
  const { data, error } = await supabase
    .from("shipment_fees")
    .select("line_no, fee_type_id, amount, note, declaration_type_id, ref_no, quantity, unit_price")
    .eq("shipment_id", id)
    .order("line_no");
  if (error) throw error;
  let lines = (data ?? []).map((l) => ({
    fee_type_id: s(l.fee_type_id),
    amount: s(l.amount),
    note: s(l.note),
    declaration_type_id: s(l.declaration_type_id),
    ref_no: s(l.ref_no),
    quantity: s(l.quantity),
    unit_price: s(l.unit_price),
  }));
  // Số tiền trước, số hóa đơn sau (nhập cùng lúc phí mới + số HĐ)
  for (const c of [...list].sort((a, b) => Number(a.field.startsWith("feeref:")) - Number(b.field.startsWith("feeref:")))) {
    if (c.field.startsWith("feeref:")) {
      const type = c.field.slice(7);
      const mine = lines.filter((l) => l.fee_type_id === type);
      if (mine.length > 1) throw new ActionError("Có nhiều dòng cùng loại phí: sửa số hóa đơn ở khung Nhập cước.");
      if (!mine.length) throw new ActionError("Chưa có phí này: nhập số tiền phí trước rồi mới nhập số hóa đơn.");
      mine[0].ref_no = typeof c.value === "string" ? c.value.trim() : "";
      continue;
    }
    const type = c.field.slice(4);
    const mine = lines.filter((l) => l.fee_type_id === type);
    if (mine.length > 1) throw new ActionError("Có nhiều dòng cùng loại phí: sửa ở khung Nhập cước.");
    if (c.value === null || c.value === 0) lines = lines.filter((l) => l.fee_type_id !== type);
    else if (mine.length) Object.assign(mine[0], { amount: String(c.value), quantity: "", unit_price: "" });
    else lines.push({ fee_type_id: type, amount: String(c.value), note: "", declaration_type_id: "", ref_no: "", quantity: "", unit_price: "" });
  }
  const { error: e2 } = await supabase.rpc("set_shipment_fees", { p_shipment_id: id, p_fees: lines });
  if (e2) throw e2;
}

type CarLine = {
  cost_kind: "freight" | "pass_through" | "other";
  fee_type_id: string | null;
  supplier_id: string | null;
  description: string | null;
  quantity: number | null;
  unit_price: number | null;
  fuel_pct: number | null;
  amount: number | null;
  ref_no: string | null;
  note: string | null;
  fee_type: { is_loading: boolean | null } | null;
};

/** Cước (đơn giá, % dầu), chi hộ, chi phí khác trả 3PL: sửa đúng một dòng, giữ các dòng khác (bốc xếp, đơn vị khác), nhà xe, số HĐ */
async function saveCarrier(supabase: Sb, id: string, list: Ch[]) {
  const [linesRes, shipRes, payRes] = await Promise.all([
    supabase
      .from("shipment_carrier_costs")
      .select("cost_kind, fee_type_id, supplier_id, description, quantity, unit_price, fuel_pct, amount, ref_no, note, fee_type:fee_types(is_loading)")
      .eq("shipment_id", id)
      .order("line_no"),
    supabase.from("shipment_list").select("carrier_supplier_id").eq("id", id).maybeSingle(),
    supabase.from("payables").select("invoice_no, due_date").eq("shipment_id", id).eq("kind", "carrier").neq("status", "cancelled").maybeSingle(),
  ]);
  if (linesRes.error) throw linesRes.error;
  if (shipRes.error) throw shipRes.error;
  const supplierId = (shipRes.data?.carrier_supplier_id as string | null) ?? null;
  const lines = (linesRes.data ?? []) as unknown as (CarLine & { amount: number | null })[];
  const plain = (kind: CarLine["cost_kind"]) => lines.filter((l) => l.cost_kind === kind && !l.fee_type?.is_loading);
  const blank = (kind: CarLine["cost_kind"]): CarLine => ({
    cost_kind: kind,
    fee_type_id: null,
    supplier_id: null,
    description: null,
    quantity: null,
    unit_price: null,
    fuel_pct: null,
    amount: null,
    ref_no: null,
    note: null,
    fee_type: null,
  });
  const drop = (l: CarLine) => lines.splice(lines.indexOf(l as (typeof lines)[number]), 1);

  const pr = list.find((c) => c.field === "c3price");
  const fu = list.find((c) => c.field === "c3fuel");
  if (pr || fu) {
    const fl = plain("freight");
    if (fl.length > 1) throw new ActionError("Chuyến có nhiều dòng cước 3PL: sửa ở khung Chi phí 3PL.");
    let line = fl[0];
    if (pr && !nv(pr)) {
      if (line) drop(line);
    } else {
      if (!line) {
        if (!pr) throw new ActionError("Nhập Đơn giá 3PL trước khi nhập % dầu 3PL.");
        line = blank("freight");
        lines.unshift(line as (typeof lines)[number]);
        // % dầu mặc định theo nhà xe (như khung Chi phí 3PL)
        if (!fu && supplierId) {
          const { data: sup } = await supabase.from("suppliers").select("fuel_support_pct").eq("id", supplierId).maybeSingle();
          line.fuel_pct = sup?.fuel_support_pct != null ? Number(sup.fuel_support_pct) : null;
        }
      }
      const unit = pr ? nv(pr) : line.unit_price;
      if (unit === null || unit === undefined) throw new ActionError("Cước 3PL đang nhập theo số tiền: nhập Đơn giá 3PL để tính lại theo % dầu.");
      line.unit_price = unit;
      line.quantity = line.quantity ?? 1;
      if (fu) line.fuel_pct = nv(fu);
      line.amount = null; // CSDL tính: SL × đơn giá × (1 + % dầu)
    }
  }
  for (const [field, kind] of [
    ["c3pass", "pass_through"],
    ["c3other", "other"],
  ] as const) {
    const c = list.find((x) => x.field === field);
    if (!c) continue;
    const ls = plain(kind);
    if (ls.length > 1) throw new ActionError(`Chuyến có nhiều dòng ${kind === "other" ? "chi phí khác" : "chi hộ"} 3PL: sửa ở khung Chi phí 3PL.`);
    const amount = nv(c);
    if (!amount) {
      if (ls[0]) drop(ls[0]);
    } else if (ls[0]) Object.assign(ls[0], { amount, quantity: null, unit_price: null });
    else lines.push({ ...blank(kind), amount } as (typeof lines)[number]);
  }

  const { error } = await supabase.rpc("set_shipment_carrier_costs", {
    p_shipment_id: id,
    p_supplier_id: supplierId,
    p_lines: lines.map((l) => ({
      kind: l.cost_kind,
      fee_type_id: l.fee_type_id,
      supplier_id: l.supplier_id,
      description: l.description,
      quantity: l.quantity,
      unit_price: l.unit_price,
      fuel_pct: l.cost_kind === "freight" ? l.fuel_pct : null,
      amount: l.amount,
      ref_no: l.ref_no,
      note: l.note,
    })),
    p_invoice_no: (payRes.data?.invoice_no as string | null) ?? null,
    p_due_date: (payRes.data?.due_date as string | null) ?? null,
  });
  if (error) throw error;
}

/**
 * Tìm các dòng theo Mã chuyến / Số cont trong TOÀN BỘ dữ liệu (không phụ thuộc khoảng ngày đang xem),
 * dùng khi Nhập Excel: file tháng trước vẫn nhập được dù bảng đang xem tháng này.
 */
export async function findRevenueCostRows(input: { codes: string[]; conts: string[] }): Promise<ActionResult<RcRow[]>> {
  return runAction(async () => {
    const me = await requirePermission("shipments.update", "dispatch.update", "receivables.create");
    if (!me.permissions.has("carriers.view")) throw new ActionError("Bạn không có quyền xem chi phí.");
    const clean = (a: unknown, max: number) =>
      [...new Set((Array.isArray(a) ? a : []).map((x) => String(x ?? "").trim()).filter((x) => x && x.length <= 60 && /^[\p{L}\p{N} ._\/-]+$/u.test(x)))].slice(0, max);
    const codes = clean(input?.codes, 5000);
    const conts = clean(input?.conts, 3000).map((x) => x.toUpperCase().replace(/[\s\-._/]/g, "")).filter((x) => x.length >= 4);
    if (!codes.length && !conts.length) return [];
    const supabase = await createClient();
    const parts = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
    const [byCode, byCont] = await Promise.all([
      Promise.all(parts(codes, 150).map((p) => supabase.from("shipments").select("id").in("shipment_code", p))),
      Promise.all(parts(conts, 40).map((p) => supabase.from("shipments").select("id").or(p.map((c) => `container_no.ilike.*${c}*`).join(",")))),
    ]);
    const ids = new Set<string>();
    for (const r of [...byCode, ...byCont]) {
      if (r.error) throw r.error;
      for (const x of r.data ?? []) ids.add(x.id as string);
    }
    if (ids.size > 5000) throw new ActionError("File có quá nhiều chuyến (tối đa 5,000): tách file nhỏ hơn.");
    return loadRevenueCostRows(supabase, [...ids]);
  });
}

const passFlagSchema = z.object({ ids: z.array(z.uuid()).min(1).max(50), value: z.boolean() });

/**
 * Tick / bỏ tick "Có chi hộ" ngay trên dòng Nhập doanh thu và chi phí (GHA trả trước phí chi hộ, không phải mở Sửa đơn).
 * Tick: ghi vào chuyến đầu của dòng (nơi nhập phí chi hộ); bỏ tick: bỏ ở mọi chuyến trong dòng (xe ghép).
 * Trả về dòng đã tính lại để bảng cập nhật ngay, không tải lại cả trang.
 */
export async function setRcPassFlag(input: z.input<typeof passFlagSchema>): Promise<ActionResult<{ rows?: RcRow[] }>> {
  return runAction(
    async () => {
      await requirePermission("shipments.update", "dispatch.update", "receivables.create");
      const p = passFlagSchema.safeParse(input);
      if (!p.success) throw new ActionError(p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ");
      const { ids, value } = p.data;
      const supabase = await createClient();
      const target = value ? ids.slice(0, 1) : ids;
      const { data, error } = await supabase.from("shipments").update({ requires_pass_through: value }).in("id", target).neq("status", "cancelled").select("id");
      if (error) {
        if (error.code === "42703" || error.code === "PGRST204") throw new ActionError("CSDL chưa có ô tick Có chi hộ. Nhờ quản trị chạy SQL 9034.");
        throw error;
      }
      if (!data?.length) throw new ActionError("Không sửa được: chuyến đã hủy hoặc bạn không có quyền.");
      let rows: RcRow[] | undefined;
      try {
        rows = await loadRevenueCostRows(supabase, ids);
      } catch {
        rows = undefined;
      }
      return { rows };
    },
    `${input.value ? "Đã tick" : "Đã bỏ tick"} Có chi hộ.`,
  );
}

const alignSchema = z.object({ ids: z.array(z.uuid()).min(1).max(200) });

/**
 * Nút "Lấy theo thu khách" ở cột Chi hộ lệch 3PL: đặt chi hộ trả 3PL = phí chi hộ thu khách theo từng loại phí
 * (SQL 9056, align_pass_carrier). Trả về dòng đã tính lại.
 */
export async function alignRcPassCarrier(input: z.input<typeof alignSchema>): Promise<ActionResult<{ rows?: RcRow[] }>> {
  return runAction(async () => {
    await requirePermission("shipments.update", "dispatch.update", "receivables.create");
    const p = alignSchema.safeParse(input);
    if (!p.success) throw new ActionError(p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ");
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("align_pass_carrier", { p_shipment_ids: p.data.ids });
    if (error) {
      if (error.code === "PGRST202" || error.code === "42883") throw new ActionError("CSDL chưa có chức năng này. Nhờ quản trị chạy SQL 9056.");
      throw new ActionError(toUserMessage(error));
    }
    const res = data as { count: number; errors: { code: string; error: string }[] };
    if (!res.count && res.errors?.length) throw new ActionError(res.errors.map((e) => `${e.code}: ${e.error}`).join("; "));
    let rows: RcRow[] | undefined;
    try {
      rows = await loadRevenueCostRows(supabase, p.data.ids);
    } catch {
      rows = undefined;
    }
    return { rows };
  }, "Đã đặt chi hộ 3PL theo phí chi hộ thu khách.");
}
