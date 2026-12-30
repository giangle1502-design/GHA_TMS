import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ShipmentListRow } from "@/lib/shipments";
import { groupHead, mergeLoadGroups, rowDeliveryLabel, rowMembers, rowRouteLabel, tripPriced } from "@/lib/load-group";
import type { RcFeeCol, RcFeeRole, RcRow } from "@/lib/finance/revenue-cost-types";

type FeeLine = { shipment_id: string; fee_type_id: string | null; amount: number | string; fee_kind: string | null; ref_no: string | null };
type CarrierLine = {
  shipment_id: string;
  cost_kind: "freight" | "pass_through" | "other";
  fee_type_id: string | null;
  amount: number | string;
  ref_no: string | null;
  unit_price: number | string | null;
  fuel_pct: number | string | null;
  fee_type: { is_loading: boolean | null } | null;
};
type ServiceFeeLine = { shipment_id: string; pct: number | string; base_amount: number | string; amount: number | string; is_manual: boolean };
type ExpLine = { shipment_id: string; amount: number | string; status: string };

const chunks = <T,>(a: T[], n = 200) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const num = (v: unknown) => Number(v) || 0;
const fmtN = (n: number) => new Intl.NumberFormat("en-US").format(Math.round(n));
const is3plOf = (g: ShipmentListRow, carrierLineCount: number) => Boolean(g.carrier_supplier_id) || carrierLineCount > 0;
const MULTI = "Nhiều dòng cùng loại (hoặc nằm ở chuyến ghép khác): sửa ở khung Nhập cước";

/** Đọc theo từng phần 200 chuyến (giới hạn độ dài URL), các phần chạy song song */
async function collect<T>(ids: string[], q: (part: string[]) => PromiseLike<{ data: unknown; error: unknown }>, optional = false): Promise<T[]> {
  const res = await Promise.all(chunks(ids).map((part) => q(part)));
  const out: T[] = [];
  for (const { data, error } of res) {
    if (error) {
      if (optional) return [];
      throw error;
    }
    out.push(...((data ?? []) as T[]));
  }
  return out;
}

/**
 * Dữ liệu bảng "Nhập doanh thu và chi phí" (làm theo Khánh Hà TMS, Báo cáo → Nhập doanh thu và chi phí):
 * mỗi mã chuyến một dòng (đơn ghép chung xe gộp 1 dòng, cước tính theo mã chuyến), kèm từng khoản thu khách / chi ra.
 * Doanh thu = Tổng cước (Đơn giá × SL × (1 + % dầu) + phụ phí + phí nhóm vận chuyển) + phí khác; chi hộ không tính lời/lỗ.
 * Chi phí = chi phí chuyến đã duyệt + cước, chi phí khác, bốc xếp trả 3PL (trừ phần bốc xếp đã thu chi hộ của khách)
 * − phí dịch vụ GHA giữ lại của nhà xe (LE 30/12: lời/lỗ tính theo số thực trả).
 */
export async function loadRevenueCost(supabase: SupabaseClient, list: ShipmentListRow[], opts: { canView3pl: boolean }) {
  const ids = list.map((r) => r.id);
  const [typesRes, groupsRes, feeLines, carrierLines, expLines, billedLines, payLines, paidLines, skipLines, serviceLines] = await Promise.all([
    supabase.from("fee_types").select("id, name, fee_group_id, sort_order, is_loading").eq("is_active", true).order("sort_order").order("name"),
    supabase.from("fee_groups").select("id, report_role, sort_order"),
    collect<FeeLine>(ids, (p) => supabase.from("shipment_fees").select("shipment_id, fee_type_id, amount, fee_kind, ref_no").in("shipment_id", p)),
    opts.canView3pl
      ? collect<CarrierLine>(ids, (p) => supabase.from("shipment_carrier_costs").select("shipment_id, cost_kind, fee_type_id, amount, ref_no, unit_price, fuel_pct, fee_type:fee_types(is_loading)").in("shipment_id", p))
      : Promise.resolve([] as CarrierLine[]),
    collect<ExpLine>(ids, (p) => supabase.from("shipment_expenses").select("shipment_id, amount, status").in("shipment_id", p).in("status", ["pending", "approved"]), true),
    shipmentExtras(supabase, ids),
    opts.canView3pl
      ? collect<{ shipment_id: string; invoice_no: string | null }>(
          ids,
          (p) => supabase.from("payables").select("shipment_id, invoice_no").in("shipment_id", p).eq("kind", "carrier").neq("status", "cancelled"),
          true,
        )
      : Promise.resolve([]),
    // Phí chi hộ GHA đã thanh toán (SQL 9049; chưa chạy thì bỏ qua)
    collect<{ shipment_id: string; fee_type_id: string }>(ids, (p) => supabase.from("shipment_fee_paid").select("shipment_id, fee_type_id").in("shipment_id", p), true),
    // Phí chi hộ "không trả 3PL" (bỏ qua ở trang Chi hộ chờ chuyển 3PL, SQL 9055; chưa chạy thì bỏ qua)
    opts.canView3pl
      ? collect<{ shipment_id: string; fee_type_id: string }>(ids, (p) => supabase.from("shipment_pass_carrier_skip").select("shipment_id, fee_type_id").in("shipment_id", p), true)
      : Promise.resolve([] as { shipment_id: string; fee_type_id: string }[]),
    // Phí dịch vụ 3PL (SQL 9074; chưa chạy thì coi như không thu)
    opts.canView3pl
      ? collect<ServiceFeeLine>(ids, (p) => supabase.from("shipment_carrier_service_fees").select("shipment_id, pct, base_amount, amount, is_manual").in("shipment_id", p), true)
      : Promise.resolve([] as ServiceFeeLine[]),
  ]);
  const serviceOf = new Map(serviceLines.map((l) => [l.shipment_id, l]));
  const skipSet = new Set(skipLines.map((l) => `${l.shipment_id}|${l.fee_type_id}`));
  const paidSet = new Set(paidLines.map((l) => `${l.shipment_id}|${l.fee_type_id}`));
  const payInv = new Map<string, string>();
  for (const l of payLines) if (l.invoice_no) payInv.set(l.shipment_id, l.invoice_no);
  const hasPay = new Set(payLines.map((l) => l.shipment_id));
  const billedIds = new Set(billedLines.filter((b) => b.receivable_id).map((b) => b.id));
  const invoiceOf = new Map(billedLines.filter((b) => b.invoice_no).map((b) => [b.id, b.invoice_no as string]));
  const passFlag = new Set(billedLines.filter((b) => b.requires_pass_through).map((b) => b.id));
  const contOf = new Map(billedLines.filter((b) => b.container_no).map((b) => [b.id, (b.container_no as string).trim()]));
  if (typesRes.error) throw typesRes.error;
  const groups = new Map(((groupsRes.data ?? []) as { id: string; report_role: RcFeeRole; sort_order: number | null }[]).map((g) => [g.id, g]));
  const types = (typesRes.data ?? []) as { id: string; name: string; fee_group_id: string | null; sort_order: number | null; is_loading: boolean | null }[];
  const loadingType = new Set(types.filter((t) => t.is_loading).map((t) => t.id));

  // Phí thu khách theo chuyến + loại
  const feeBy = new Map<string, FeeLine[]>();
  for (const l of feeLines) {
    const k = `${l.shipment_id}|${l.fee_type_id ?? ""}`;
    feeBy.set(k, [...(feeBy.get(k) ?? []), l]);
  }
  const used = new Set(feeLines.map((l) => l.fee_type_id).filter(Boolean) as string[]);
  const refUsed = new Set(feeLines.filter((l) => l.ref_no).map((l) => l.fee_type_id).filter(Boolean) as string[]);
  // Bốc xếp khách trả lại dạng chi hộ: trừ vào chi bốc xếp 3PL (như lời/lỗ chuyến của hệ thống)
  const loadingRecovered = new Map<string, number>();
  for (const l of feeLines)
    if (l.fee_type_id && loadingType.has(l.fee_type_id) && l.fee_kind === "pass_through") loadingRecovered.set(l.shipment_id, (loadingRecovered.get(l.shipment_id) ?? 0) + num(l.amount));
  const carBy = new Map<string, CarrierLine[]>();
  for (const l of carrierLines) carBy.set(l.shipment_id, [...(carBy.get(l.shipment_id) ?? []), l]);
  const exp = new Map<string, { approved: number; pending: number }>();
  for (const l of expLines) {
    const e = exp.get(l.shipment_id) ?? { approved: 0, pending: 0 };
    if (l.status === "approved") e.approved += num(l.amount);
    else e.pending += num(l.amount);
    exp.set(l.shipment_id, e);
  }

  const role = (t: { fee_group_id: string | null }): RcFeeRole => groups.get(t.fee_group_id ?? "")?.report_role ?? "other";
  const gsort = (t: { fee_group_id: string | null }) => groups.get(t.fee_group_id ?? "")?.sort_order ?? 9999;
  const c3Used = new Set(carrierLines.filter((l) => l.cost_kind === "pass_through" && !l.fee_type?.is_loading).map((l) => l.fee_type_id ?? ""));
  const feeCols: RcFeeCol[] = [...types]
    .sort((a, b) => gsort(a) - gsort(b) || (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map((t) => ({ id: t.id, name: t.name, role: role(t), used: used.has(t.id), refUsed: refUsed.has(t.id), c3Used: c3Used.has(t.id) }));
  const typeName = new Map(types.map((t) => [t.id, t.name]));

  const rows: RcRow[] = mergeLoadGroups(list).map((g) => {
    const members = rowMembers(g);
    const head = groupHead(g);
    const billed = members.some((m) => billedIds.has(m.id));
    const cancelled = head.status === "cancelled";

    const fees: RcRow["fees"] = {};
    for (const t of feeCols) {
      const lines = members.flatMap((m) => feeBy.get(`${m.id}|${t.id}`) ?? []);
      if (!lines.length) continue;
      const other = lines.some((l) => l.shipment_id !== head.id);
      fees[t.id] = {
        amount: lines.reduce((a, l) => a + num(l.amount), 0),
        ref: [...new Set(lines.map((l) => l.ref_no).filter(Boolean))].join(", "),
        lock: lines.length > 1 || other ? MULTI : undefined,
        paid: lines.some((l) => paidSet.has(`${l.shipment_id}|${t.id}`)),
      };
    }

    const car = members.flatMap((m) => carBy.get(m.id) ?? []);
    const isLoading = (l: CarrierLine) => Boolean(l.fee_type?.is_loading);
    const freight = car.filter((l) => l.cost_kind === "freight" && !isLoading(l));
    const pass = car.filter((l) => l.cost_kind === "pass_through" && !isLoading(l));
    const other = car.filter((l) => l.cost_kind === "other" && !isLoading(l));
    const loading = car.filter(isLoading);
    const lockOf = (ls: CarrierLine[]) => (ls.length > 1 || ls.some((l) => l.shipment_id !== head.id) ? MULTI : undefined);
    const sum = (ls: CarrierLine[]) => ls.reduce((a, l) => a + num(l.amount), 0);
    const svc = members.map((m) => serviceOf.get(m.id)).filter((x): x is ServiceFeeLine => Boolean(x));
    const svcPcts = [...new Set(svc.map((l) => num(l.pct)))];
    const f1 = freight.length === 1 ? freight[0] : null;
    const c3 = {
      price: f1?.unit_price != null ? num(f1.unit_price) : null,
      fuel: f1?.fuel_pct != null ? num(f1.fuel_pct) : null,
      freight: sum(freight),
      pass: sum(pass),
      other: sum(other),
      loading: sum(loading),
      serviceFee: svc.reduce((a, l) => a + num(l.amount), 0),
      serviceBase: svc.reduce((a, l) => a + num(l.base_amount), 0),
      servicePct: svcPcts.length === 1 ? svcPcts[0] : null,
      serviceManual: svc.some((l) => l.is_manual),
      lock: { freight: lockOf(freight), pass: lockOf(pass), other: lockOf(other) },
    };
    // Đối chiếu chi hộ thu khách ↔ chi hộ trả 3PL theo từng loại phí (bỏ phí khách đã đánh dấu "không trả 3PL")
    const c3PassBy: Record<string, number> = {};
    for (const l of pass) c3PassBy[l.fee_type_id ?? ""] = (c3PassBy[l.fee_type_id ?? ""] ?? 0) + num(l.amount);
    let passDiff = "";
    let passDiffAmount = 0;
    if (opts.canView3pl && is3plOf(g, freight.length + pass.length + other.length) && !cancelled) {
      const kh: Record<string, number> = {};
      for (const t of feeCols)
        if (t.role === "pass_through" && fees[t.id])
          kh[t.id] = members.flatMap((m) => (skipSet.has(`${m.id}|${t.id}`) ? [] : (feeBy.get(`${m.id}|${t.id}`) ?? []))).reduce((a, l) => a + num(l.amount), 0);
      const c3: Record<string, number> = { ...c3PassBy };
      let pool = c3[""] ?? 0;
      delete c3[""];
      // Dòng chi hộ 3PL chưa ghi loại phí: dùng để bù phần khách cao hơn
      for (const id of Object.keys(kh)) {
        const gap = kh[id] - (c3[id] ?? 0);
        if (gap > 0 && pool > 0) {
          const take = Math.min(gap, pool);
          c3[id] = (c3[id] ?? 0) + take;
          pool -= take;
        }
      }
      const parts: string[] = [];
      for (const id of new Set([...Object.keys(kh), ...Object.keys(c3)])) {
        const a = kh[id] ?? 0;
        const b = c3[id] ?? 0;
        if (Math.abs(a - b) >= 1) parts.push(`${typeName.get(id) ?? "Phí khác"}: khách ${fmtN(a)} / 3PL ${fmtN(b)}`);
      }
      if (pool >= 1) parts.push(`Chưa ghi loại phí: 3PL dư ${fmtN(pool)}`);
      passDiff = parts.join("; ");
      passDiffAmount = Object.values(kh).reduce((a, x) => a + x, 0) - sum(pass);
    }
    const recovered = members.reduce((a, m) => a + (loadingRecovered.get(m.id) ?? 0), 0);
    const carrierCost = c3.freight + c3.other + c3.loading - Math.min(c3.loading, recovered) - c3.serviceFee;
    const e = members.reduce((a, m) => ({ approved: a.approved + (exp.get(m.id)?.approved ?? 0), pending: a.pending + (exp.get(m.id)?.pending ?? 0) }), { approved: 0, pending: 0 });
    const revenue = num(g.total_revenue);
    const cost = e.approved + carrierCost;
    const hasRevenue = revenue > 0;
    const hasCost = car.length > 0 || e.approved + e.pending > 0;
    const is3pl = is3plOf(g, freight.length + pass.length + other.length);
    const state = hasRevenue && hasCost ? "Đã nhập đủ" : !hasRevenue && !hasCost ? "Chưa nhập" : !hasRevenue ? "Thiếu doanh thu" : "Thiếu chi phí";
    const lock = cancelled ? "Chuyến đã hủy" : billed ? "Đã lập công nợ phải thu: hủy phiếu công nợ trước khi sửa" : "";
    return {
      id: head.id,
      ids: members.map((m) => m.id),
      code: g.shipment_code,
      orderCode: g.order_code,
      pickupAt: g.pickup_at,
      status: g.status,
      customer: g.customer_name ?? "",
      route: rowRouteLabel(g),
      delivery: rowDeliveryLabel(g),
      deliveryId: members.every((m) => m.delivery_location_id === head.delivery_location_id) ? (head.delivery_location_id ?? null) : null,
      plate: g.plate_number ?? "",
      containerNo: [...new Set(members.map((m) => contOf.get(m.id)).filter(Boolean))].join(", "),
      emptyReturn: g.empty_return_name ?? "",
      driver: g.driver_name ?? "",
      carrier: g.carrier_name ?? "",
      carrierId: g.carrier_supplier_id ?? null,
      is3pl: opts.canView3pl && is3pl,
      billed,
      cancelled,
      quantity: num(g.quantity),
      pricingUnit: g.pricing_unit,
      unitPrice: num(head.unit_price),
      fuelRate: head.fuel_support_rate == null ? null : num(head.fuel_support_rate),
      fuelAmount: num(g.fuel_support_amount),
      transportTotal: num(g.transport_fee ?? num(g.freight_amount) + num(g.surcharge_amount) + num(g.fuel_support_amount)),
      revenue,
      passThrough: num(g.pass_through_amount),
      passUnpaid: feeCols.filter((t) => t.role === "pass_through" && fees[t.id] && !fees[t.id].paid).reduce((a, t) => a + fees[t.id].amount, 0),
      passFlag: members.some((m) => passFlag.has(m.id)),
      priceLock: lock || (members.length > 1 && !tripPriced(g) ? "Xe ghép tính theo tấn/km: sửa từng chuyến ở khung Nhập cước" : ""),
      fees,
      feeLock: lock,
      invoiceNo: [...new Set(members.map((m) => invoiceOf.get(m.id)).filter(Boolean))].join(", "),
      invoiceLock: cancelled ? "Chuyến đã hủy" : members.length > 1 && members.slice(1).some((m) => invoiceOf.get(m.id)) ? MULTI : "",
      c3Invoice: [...new Set(members.map((m) => payInv.get(m.id)).filter(Boolean))].join(", "),
      c3PassRef: [...new Set(pass.map((l) => l.ref_no).filter(Boolean))].join(", "),
      c3HasPayable: hasPay.has(head.id),
      c3,
      c3PassBy,
      passDiff,
      passDiffAmount,
      expApproved: e.approved,
      expPending: e.pending,
      cost,
      profit: revenue - cost,
      hasRevenue,
      hasCost,
      state,
    };
  });
  return { rows, feeCols };
}

/** Công nợ phải thu + số HĐ cước + số cont của chuyến; CSDL chưa chạy SQL 9042 (chưa có invoice_no) thì bỏ số HĐ */
async function shipmentExtras(supabase: SupabaseClient, ids: string[]) {
  type X = { id: string; receivable_id: string | null; invoice_no?: string | null; container_no?: string | null; requires_pass_through?: boolean | null };
  // Thử lần lượt: đủ cột → thiếu ô tick Có chi hộ (SQL 9034) → thiếu số HĐ cước (SQL 9042)
  for (const cols of ["id, receivable_id, invoice_no, container_no, requires_pass_through", "id, receivable_id, invoice_no, container_no"]) {
    try {
      return await collect<X>(ids, (p) => supabase.from("shipments").select(cols).in("id", p));
    } catch {
      /* thử bộ cột kế tiếp */
    }
  }
  return collect<X>(ids, (p) => supabase.from("shipments").select("id, receivable_id, container_no").in("id", p));
}

/**
 * Tính lại vài dòng sau khi gõ trên bảng (chỉ các chuyến vừa sửa + chuyến ghép cùng xe), để bảng cập nhật
 * Tổng cước, Doanh thu, Lời / lỗ… mà không phải tải lại cả trang (hàng nghìn chuyến).
 */
export async function loadRevenueCostRows(supabase: SupabaseClient, shipmentIds: string[]): Promise<RcRow[]> {
  const ids = [...new Set(shipmentIds)];
  if (!ids.length) return [];
  const base = await collect<ShipmentListRow>(ids, (p) => supabase.from("shipment_list").select("*").in("id", p));
  const groupIds = [...new Set(base.map((r) => r.load_group_id).filter((x): x is string => Boolean(x)))];
  const list = [...base];
  if (groupIds.length) {
    const have = new Set(base.map((r) => r.id));
    const more = await collect<ShipmentListRow>(groupIds, (p) => supabase.from("shipment_list").select("*").in("load_group_id", p).neq("status", "cancelled"));
    for (const m of more) if (!have.has(m.id)) list.push(m);
  }
  const { rows } = await loadRevenueCost(supabase, list, { canView3pl: true });
  return rows;
}
