import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDaysYMD, formatDate, startOfDayVN } from "@/lib/format";
import { PRICING_UNITS } from "@/lib/status";
import { dispatchExtraColumns } from "@/lib/dispatch-columns";
import type { ShipmentListRow } from "@/lib/shipments";
import { mergeStatementGroups } from "@/lib/load-group";
import { isTicketFee, surchargeTypeOf, surchargeTypes, type PendingSurcharge } from "@/lib/carrier-surcharge";
import {
  BASE_STATEMENT_COLUMNS,
  CARRIER_BASE_COLUMNS,
  STATEMENT_ALL_CUSTOMERS,
  STATEMENT_STATUS_OPTIONS,
  statementCustomerIds,
  feeInvoiceText,
  freightReason,
  invoiceText,
  invoiceMissingOf,
  type FeeInvoiceRef,
  statementRouteLabel,
  type StatementColumn,
  type StatementCustomer,
  type StatementRow,
  type StatementStatusFilter,
} from "@/lib/freight-statement";

/** Số chuyến tối đa của một bảng kê */
export const STATEMENT_MAX_ROWS = 2000;

/** kh: id khách hàng (nhiều khách thì cách nhau dấu phẩy, xem statementCustomerIds), hoặc "all" = mọi khách hàng được gán (chỉ tài khoản khách) */
export type StatementParams = { kh: string; tu: string; den: string; tt: StatementStatusFilter };

/**
 * Tài khoản khách chỉ xem bảng kê (quyền statements.view, không có quyền xem chuyến):
 * đọc qua các view statement_* (CSDL tự lọc theo khách hàng được gán ở trang Người dùng).
 */
export function isStatementPortal(perms: Set<string>): boolean {
  return perms.has("statements.view") && !perms.has("shipments.view");
}

/** Khách hàng được lập bảng kê: nhân viên GHA thấy mọi khách đang dùng, tài khoản khách chỉ thấy khách được gán */
export async function loadStatementCustomers(supabase: SupabaseClient, perms: Set<string>): Promise<StatementCustomer[]> {
  const portal = isStatementPortal(perms);
  let q = supabase
    .from(portal ? "statement_customers" : "customers")
    .select("id, code, name, tax_code, billing_address")
    .order("name")
    .limit(3000);
  if (!portal) q = q.eq("status", "active");
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as StatementCustomer[];
}

/** Đầu bảng kê khi chọn "Tất cả" hoặc nhiều khách: gộp tên và MST các công ty */
function combinedCustomer(list: StatementCustomer[]): StatementCustomer {
  return {
    id: STATEMENT_ALL_CUSTOMERS,
    code: list.map((c) => c.code).join("-"),
    name: list.map((c) => c.name).join(" / "),
    tax_code: list.map((c) => `${c.code}: ${c.tax_code ?? ""}`).join("; "),
    billing_address: null,
  };
}

export type StatementData = {
  customer: StatementCustomer | null;
  catalog: StatementColumn[];
  rows: StatementRow[];
  truncated: boolean;
  /** Số chuyến trong kỳ không có trong bảng kê vì chưa giao (khi lọc "đã giao") */
  notDelivered: number;
  /** Bảng kê 3PL: phụ thu thu khách (vé cảng, hạ rỗng xa, neo) chưa có trong chi phí trả nhà xe */
  surcharges?: PendingSurcharge[];
};

type FeeTypeRow = { id: string; name: string; sort_order: number; fee_group: { name: string; sort_order: number; report_role?: string | null } | null };

/**
 * Dữ liệu bảng kê cước của một khách hàng trong khoảng ngày (theo ngày nhận hàng):
 * danh sách cột chọn được (cột có sẵn + trường bổ sung + từng loại phí) và giá trị từng chuyến.
 */
export async function loadStatement(supabase: SupabaseClient, perms: Set<string>, p: StatementParams): Promise<StatementData> {
  const feeTypesRes = await supabase.from("fee_types").select("id, name, sort_order, fee_group:fee_groups(name, sort_order, report_role)").eq("is_active", true).order("sort_order").order("name");
  if (feeTypesRes.error) throw feeTypesRes.error;
  const feeTypes = ((feeTypesRes.data ?? []) as unknown as FeeTypeRow[]).sort(
    (a, b) => (a.fee_group?.sort_order ?? 999) - (b.fee_group?.sort_order ?? 999) || a.sort_order - b.sort_order || a.name.localeCompare(b.name, "vi"),
  );

  if (!p.kh) {
    const { columns } = await dispatchExtraColumns(supabase, perms, []);
    return { customer: null, catalog: buildCatalog(columns, feeTypes), rows: [], truncated: false, notDelivered: 0 };
  }

  const portal = isStatementPortal(perms);
  const statuses = STATEMENT_STATUS_OPTIONS.find((o) => o.value === p.tt)?.statuses ?? STATEMENT_STATUS_OPTIONS[0].statuses;
  const from = startOfDayVN(p.tu);
  const to = startOfDayVN(addDaysYMD(p.den, 1));
  const listView = portal ? "statement_shipment_list" : "shipment_list";

  // Khách hàng của bảng kê. "Tất cả" chỉ dành cho tài khoản khách: mọi khách hàng được gán.
  let customer: StatementCustomer | null = null;
  let customerIds: string[];
  if (p.kh === STATEMENT_ALL_CUSTOMERS) {
    const list = portal ? await loadStatementCustomers(supabase, perms) : [];
    customer = list.length ? (list.length === 1 ? list[0] : combinedCustomer(list)) : null;
    customerIds = list.map((c) => c.id);
  } else {
    const custRes = await supabase
      .from(portal ? "statement_customers" : "customers")
      .select("id, code, name, tax_code, billing_address")
      .in("id", statementCustomerIds(p.kh))
      .order("name");
    if (custRes.error) throw custRes.error;
    const list = (custRes.data ?? []) as StatementCustomer[];
    customer = list.length > 1 ? combinedCustomer(list) : (list[0] ?? null);
    customerIds = list.map((c) => c.id);
  }
  if (!customer) {
    const { columns } = await dispatchExtraColumns(supabase, perms, []);
    return { customer: null, catalog: buildCatalog(columns, feeTypes), rows: [], truncated: false, notDelivered: 0 };
  }

  const notDeliveredRes =
    p.tt === "giao"
      ? await supabase
          .from(listView)
          .select("id", { count: "exact", head: true })
          .in("customer_id", customerIds)
          .gte("pickup_at", from)
          .lt("pickup_at", to)
          .in("status", ["draft", "assigned", "accepted", "in_transit"])
      : { count: 0, error: null };

  const list: (ShipmentListRow & { pickup_billing_address?: string | null; delivery_billing_address?: string | null })[] = [];
  for (let page = 0; page < 3; page++) {
    const { data, error } = await supabase
      .from(listView)
      .select("*")
      .in("customer_id", customerIds)
      .gte("pickup_at", from)
      .lt("pickup_at", to)
      .in("status", [...statuses])
      .order("pickup_at")
      .order("shipment_code")
      .range(page * 1000, page * 1000 + 999);
    if (error) throw error;
    list.push(...((data ?? []) as ShipmentListRow[]));
    if ((data ?? []).length < 1000) break;
  }
  const truncated = list.length > STATEMENT_MAX_ROWS;
  const rowsIn = list.slice(0, STATEMENT_MAX_ROWS);

  // Số tiền từng loại phí của từng chuyến (đọc theo lô 200 mã)
  // kèm số hóa đơn từng phí cho cột "Số hóa đơn" (tài khoản khách: view cần SQL 9065, chưa chạy thì bỏ trống cột)
  const fees = new Map<string, Record<string, number>>();
  const feeRefs = new Map<string, FeeInvoiceRef[]>();
  const feeName = new Map(feeTypes.map((t) => [t.id, t.name]));
  let withRef = true;
  for (let i = 0; i < rowsIn.length; i += 200) {
    const chunk = rowsIn.slice(i, i + 200).map((r) => r.id);
    const read = (cols: string) =>
      supabase
        .from(portal ? "statement_shipment_fees" : "shipment_fees")
        .select(cols)
        .in("shipment_id", chunk);
    let res = await read(withRef ? "shipment_id, fee_type_id, amount, ref_no" : "shipment_id, fee_type_id, amount");
    if (res.error && withRef && portal) {
      withRef = false;
      res = await read("shipment_id, fee_type_id, amount");
    }
    if (res.error) throw res.error;
    for (const f of (res.data ?? []) as unknown as { shipment_id: string; fee_type_id: string | null; amount: number; ref_no?: string | null }[]) {
      if (!f.fee_type_id) continue;
      const m = fees.get(f.shipment_id) ?? {};
      m[`fee_${f.fee_type_id}`] = (m[`fee_${f.fee_type_id}`] ?? 0) + Number(f.amount);
      fees.set(f.shipment_id, m);
      if (f.ref_no?.trim() && Number(f.amount) !== 0) feeRefs.set(f.shipment_id, [...(feeRefs.get(f.shipment_id) ?? []), { feeName: feeName.get(f.fee_type_id) ?? "", ref: f.ref_no }]);
    }
  }

  // Thông tin xuất hóa đơn của điểm nhận / điểm giao (ô "Địa chỉ xuất hóa đơn" của địa điểm)
  // (tài khoản khách: view bảng kê có sẵn hai cột này, không đọc danh mục địa điểm)
  const billing = new Map<string, string | null>();
  if (portal) {
    for (const r of rowsIn) {
      if (r.pickup_location_id) billing.set(r.pickup_location_id, r.pickup_billing_address ?? null);
      if (r.delivery_location_id) billing.set(r.delivery_location_id, r.delivery_billing_address ?? null);
    }
  }
  const locIds = portal ? [] : [...new Set(rowsIn.flatMap((r) => [r.pickup_location_id, r.delivery_location_id]).filter((x): x is string => Boolean(x)))];
  for (let i = 0; i < locIds.length; i += 200) {
    const { data, error } = await supabase
      .from("locations")
      .select("id, billing_address")
      .in("id", locIds.slice(i, i + 200));
    if (error) throw error;
    for (const l of (data ?? []) as { id: string; billing_address: string | null }[]) billing.set(l.id, l.billing_address);
  }

  const [extra, trip] = await Promise.all([dispatchExtraColumns(supabase, perms, rowsIn), loadTripExtras(supabase, rowsIn, portal)]);
  const catalog = buildCatalog(extra.columns, feeTypes);
  const freightFeeKeys = catalog.filter((c) => c.inFreight).map((c) => c.key);
  const feeOrder = new Map(feeTypes.map((t, i) => [t.name, i]));
  const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
  const rows: StatementRow[] = rowsIn.map((r, i) => {
    const f = fees.get(r.id) ?? {};
    const baseFreight = Number(r.freight_amount ?? 0) + Number(r.surcharge_amount ?? 0) + Number(r.fuel_support_amount ?? 0);
    // LE 12/12: Cước vận chuyển = đơn giá × (1 + % dầu) + phụ phí + phụ thu vé + hạ rỗng xa + BOT + neo (nhóm Phí vận chuyển)
    const freightFees = freightFeeKeys.reduce((a, k) => a + Number(f[k] ?? 0), 0);
    const cells: StatementRow["cells"] = {
      stt: i + 1,
      pickup_at: formatDate(r.pickup_at),
      expected_delivery_at: formatDate(r.expected_delivery_at),
      shipment_code: r.shipment_code,
      order_code: r.order_code,
      customer_code: r.customer_code ?? null,
      route_label: statementRouteLabel(r),
      invoice_info: invoiceText(r.pickup_location_id ? billing.get(r.pickup_location_id) : null, r.delivery_location_id ? billing.get(r.delivery_location_id) : null) || null,
      invoice_refs: feeInvoiceText(sortRefs(feeRefs.get(r.id) ?? [], feeOrder)),
      pickup_name: r.pickup_name,
      delivery_name: r.delivery_name,
      empty_return_name: r.empty_return_name ?? null,
      offroute_return_name: r.offroute_return_name ?? null,
      vehicle_type_name: r.vehicle_type_name,
      plate_number: r.plate_number,
      driver_name: r.driver_name,
      trip_count: 1,
      ...tripCells(r, trip),
      quantity: num(r.quantity),
      pricing_unit: PRICING_UNITS[r.pricing_unit] ?? r.pricing_unit,
      unit_price: num(r.unit_price),
      freight_amount: num(r.freight_amount),
      fuel_support_rate: num(r.fuel_support_rate),
      fuel_support_amount: num(r.fuel_support_amount),
      surcharge_amount: num(r.surcharge_amount),
      freight_fuel: baseFreight,
      freight_total: baseFreight + freightFees,
      transport_fee: num(r.transport_fee ?? baseFreight + freightFees),
      pass_through_fee: num(r.pass_through_fee ?? 0),
      declaration_fee: num(r.declaration_fee ?? 0),
      loading_fee: num(r.loading_fee ?? 0),
      other_fee: num(r.other_fee ?? 0),
      total_revenue: num(r.total_revenue),
      amount_due: num(r.amount_due),
      ...f,
    };
    for (const c of extra.columns) {
      const [text, sortVal] = extra.values[r.id]?.[c.key] ?? ["", null];
      cells[c.key] = c.numeric && typeof sortVal === "number" ? sortVal : text || null;
    }
    return { id: r.id, cells, invoiceMissing: invoiceMissingOf(r, billing) };
  });

  // Lý do tính sau khi gộp xe ghép (một dòng / mã chuyến) để khớp đúng số tiền trên dòng
  const merged = mergeStatementGroups(rows, rowsIn, catalog);
  for (const r of merged) r.cells.freight_reason = freightReason(r.cells, catalog);
  return {
    customer,
    catalog,
    rows: merged,
    truncated,
    notDelivered: notDeliveredRes.count ?? 0,
  };
}

/** Số hóa đơn theo thứ tự loại phí (như thứ tự cột phí) */
function sortRefs(refs: FeeInvoiceRef[], order: Map<string, number>): FeeInvoiceRef[] {
  return [...refs].sort((a, b) => (order.get(a.feeName) ?? 999) - (order.get(b.feeName) ?? 999));
}

function buildCatalog(
  extra: { key: string; label: string; numeric: boolean; source: "shipment" | "order" }[],
  feeTypes: FeeTypeRow[],
  base: StatementColumn[] = BASE_STATEMENT_COLUMNS,
): StatementColumn[] {
  return [
    ...base,
    ...extra.map((c) => ({
      key: c.key,
      label: c.label,
      kind: c.numeric ? ("number" as const) : ("text" as const),
      group: c.source === "shipment" ? "Trường bổ sung của chuyến" : "Trường bổ sung của đơn hàng",
      width: c.numeric ? 12 : 16,
    })),
    ...feeTypes.map((f) => ({
      key: `fee_${f.id}`,
      label: f.name,
      kind: "money" as const,
      group: `Từng loại phí${f.fee_group ? ` – ${f.fee_group.name}` : ""}${f.fee_group?.report_role === "freight" ? " (đã gồm trong Cước vận chuyển)" : ""}`,
      width: 13,
      ...(f.fee_group?.report_role === "freight" ? { inFreight: true } : {}),
    })),
  ];
}

// ---------------------------------------------------------------------------
// Bảng kê 3PL: chi phí GHA phải trả một nhà xe thuê ngoài trong kỳ
// ---------------------------------------------------------------------------

/** nx: id nhà xe 3PL; kh: lọc thêm theo khách hàng (trống = mọi khách hàng) */
export type CarrierStatementParams = { nx: string; kh: string; tu: string; den: string; tt: StatementStatusFilter };

/** Nhà xe 3PL có chuyến (theo báo cáo Chuyến 3PL), kèm mọi nhà cung cấp đang có xe thuê ngoài */
export async function loadCarrierSuppliers(supabase: SupabaseClient): Promise<StatementCustomer[]> {
  const [tripRes, vehRes] = await Promise.all([
    supabase.from("report_carrier_trips").select("supplier_id").not("supplier_id", "is", null).limit(20000),
    supabase.from("vehicles").select("supplier_id").not("supplier_id", "is", null).limit(5000),
  ]);
  if (tripRes.error) throw tripRes.error;
  if (vehRes.error) throw vehRes.error;
  const ids = [...new Set([...(tripRes.data ?? []), ...(vehRes.data ?? [])].map((r) => (r as { supplier_id: string }).supplier_id))];
  const out: StatementCustomer[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase
      .from("suppliers")
      .select("id, code, name, tax_code, address")
      .in("id", ids.slice(i, i + 200));
    if (error) throw error;
    for (const r of (data ?? []) as { id: string; code: string; name: string; tax_code: string | null; address: string | null }[])
      out.push({ id: r.id, code: r.code, name: r.name, tax_code: r.tax_code, billing_address: r.address });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, "vi"));
}

type CarrierCostLine = {
  shipment_id: string;
  cost_kind: "freight" | "pass_through" | "other";
  fee_type_id: string | null;
  quantity: number | null;
  unit_price: number | null;
  fuel_pct: number | null;
  amount: number;
  supplier_id: string | null;
  description: string | null;
  note: string | null;
  ref_no: string | null;
};

const PAY_LABEL: Record<string, string> = {
  no_cost: "Chưa nhập chi phí",
  no_payable: "Chưa lập công nợ",
  unpaid: "Chưa trả",
  partial: "Trả một phần",
  paid: "Đã trả đủ",
};

/**
 * Dữ liệu bảng kê 3PL của một nhà xe trong khoảng ngày (theo ngày nhận hàng, giống bảng kê khách hàng):
 * chuyến do nhà xe chạy (nhà xe của chuyến, hoặc xe thuê ngoài thuộc nhà xe khi chuyến chưa ghi nhà xe)
 * và các khoản trả nhà xe đó (cước gồm % dầu, chi hộ, bốc xếp, chi phí khác) – không có cước thu khách.
 */
export async function loadCarrierStatement(supabase: SupabaseClient, perms: Set<string>, p: CarrierStatementParams): Promise<StatementData> {
  const feeTypesRes = await supabase.from("fee_types").select("id, name, sort_order, is_loading, fee_group:fee_groups(name, sort_order, report_role)").eq("is_active", true).order("sort_order").order("name");
  if (feeTypesRes.error) throw feeTypesRes.error;
  const feeTypes = ((feeTypesRes.data ?? []) as unknown as (FeeTypeRow & { is_loading: boolean | null })[]).sort(
    (a, b) => (a.fee_group?.sort_order ?? 999) - (b.fee_group?.sort_order ?? 999) || a.sort_order - b.sort_order || a.name.localeCompare(b.name, "vi"),
  );
  const loadingType = new Set(feeTypes.filter((f) => f.is_loading).map((f) => f.id));

  const empty = async (): Promise<StatementData> => {
    const { columns } = await dispatchExtraColumns(supabase, perms, []);
    return { customer: null, catalog: buildCatalog(columns, feeTypes, CARRIER_BASE_COLUMNS), rows: [], truncated: false, notDelivered: 0 };
  };
  if (!p.nx) return empty();
  const supRes = await supabase.from("suppliers").select("id, code, name, tax_code, address").eq("id", p.nx).maybeSingle();
  if (supRes.error) throw supRes.error;
  const sup = supRes.data as { id: string; code: string; name: string; tax_code: string | null; address: string | null } | null;
  if (!sup) return empty();
  const supplier: StatementCustomer = { id: sup.id, code: sup.code, name: sup.name, tax_code: sup.tax_code, billing_address: sup.address };

  // Xe thuê ngoài của nhà xe: chuyến chưa ghi nhà xe mà chạy xe này cũng là của nhà xe (như báo cáo Chuyến 3PL)
  const vehRes = await supabase.from("vehicles").select("id").eq("supplier_id", sup.id).limit(2000);
  if (vehRes.error) throw vehRes.error;
  const vIds = ((vehRes.data ?? []) as { id: string }[]).map((v) => v.id);
  const ofCarrier = vIds.length ? `carrier_supplier_id.eq.${sup.id},and(carrier_supplier_id.is.null,vehicle_id.in.(${vIds.join(",")}))` : `carrier_supplier_id.eq.${sup.id}`;

  const statuses = STATEMENT_STATUS_OPTIONS.find((o) => o.value === p.tt)?.statuses ?? STATEMENT_STATUS_OPTIONS[0].statuses;
  const from = startOfDayVN(p.tu);
  const to = startOfDayVN(addDaysYMD(p.den, 1));
  const base = () => {
    let q = supabase.from("shipment_list").select("*").or(ofCarrier).gte("pickup_at", from).lt("pickup_at", to);
    if (p.kh) q = q.eq("customer_id", p.kh);
    return q;
  };

  const notDeliveredRes =
    p.tt === "giao"
      ? await (() => {
          let q = supabase.from("shipment_list").select("id", { count: "exact", head: true }).or(ofCarrier).gte("pickup_at", from).lt("pickup_at", to);
          if (p.kh) q = q.eq("customer_id", p.kh);
          return q.in("status", ["draft", "assigned", "accepted", "in_transit"]);
        })()
      : { count: 0, error: null };

  const list: ShipmentListRow[] = [];
  for (let page = 0; page < 3; page++) {
    const { data, error } = await base()
      .in("status", [...statuses])
      .order("pickup_at")
      .order("shipment_code")
      .range(page * 1000, page * 1000 + 999);
    if (error) throw error;
    list.push(...((data ?? []) as ShipmentListRow[]));
    if ((data ?? []).length < 1000) break;
  }
  const truncated = list.length > STATEMENT_MAX_ROWS;
  const rowsIn = list.slice(0, STATEMENT_MAX_ROWS);
  const ids = rowsIn.map((r) => r.id);

  // Khoản trả nhà xe của từng chuyến (bỏ khoản trả đơn vị bốc xếp khác) + tình trạng thanh toán
  const lines = new Map<string, CarrierCostLine[]>();
  const pay = new Map<string, { paid_amount: number; remaining_amount: number; pay_status: string; invoice_no: string | null }>();
  // Số hóa đơn phí thu khách cùng loại (phí hạ / nâng / cược): dùng khi khoản trả 3PL chưa ghi số hóa đơn
  const custRef = new Map<string, string>();
  // Phụ thu nhóm Phí vận chuyển (vé cảng SP-ITC / VICT, hạ rỗng xa + BOT, neo) đang thu khách theo chuyến
  const sTypes = surchargeTypes(feeTypes);
  const custSur = new Map<string, Record<string, number>>();
  const skipped = new Set<string>();
  // Phí dịch vụ GHA giữ lại của nhà xe theo chuyến (SQL 9074; chưa chạy thì coi như không thu)
  const service = new Map<string, { pct: number; base_amount: number; amount: number }>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const [cRes, pRes, fRes, sRes, kRes, vRes] = await Promise.all([
      supabase.from("shipment_carrier_costs").select("shipment_id, cost_kind, fee_type_id, quantity, unit_price, fuel_pct, amount, supplier_id, description, note, ref_no").in("shipment_id", chunk),
      supabase.from("report_carrier_trips").select("id, paid_amount, remaining_amount, pay_status, invoice_no").in("id", chunk),
      supabase.from("shipment_fees").select("shipment_id, fee_type_id, ref_no").in("shipment_id", chunk).not("ref_no", "is", null),
      sTypes.freight.size
        ? supabase.from("shipment_fees").select("shipment_id, fee_type_id, amount").in("shipment_id", chunk).in("fee_type_id", [...sTypes.freight]).gt("amount", 0)
        : { data: [], error: null },
      // Khoản đã đánh dấu "không trả 3PL" (SQL 9055; chưa chạy thì coi như chưa bỏ qua khoản nào)
      supabase.from("shipment_pass_carrier_skip").select("shipment_id, fee_type_id").in("shipment_id", chunk),
      supabase.from("shipment_carrier_service_fees").select("shipment_id, pct, base_amount, amount").eq("supplier_id", sup.id).gt("amount", 0).in("shipment_id", chunk),
    ]);
    for (const v of (vRes.data ?? []) as { shipment_id: string; pct: number; base_amount: number; amount: number }[]) service.set(v.shipment_id, v);
    if (cRes.error) throw cRes.error;
    if (pRes.error) throw pRes.error;
    if (fRes.error) throw fRes.error;
    if (sRes.error) throw sRes.error;
    for (const f of (sRes.data ?? []) as { shipment_id: string; fee_type_id: string; amount: number }[]) {
      const m = custSur.get(f.shipment_id) ?? {};
      m[f.fee_type_id] = (m[f.fee_type_id] ?? 0) + Number(f.amount);
      custSur.set(f.shipment_id, m);
    }
    for (const k of (kRes.data ?? []) as { shipment_id: string; fee_type_id: string }[]) skipped.add(`${k.shipment_id}|${k.fee_type_id}`);
    for (const f of (fRes.data ?? []) as { shipment_id: string; fee_type_id: string | null; ref_no: string | null }[]) {
      if (!f.fee_type_id || !f.ref_no?.trim()) continue;
      const k = `${f.shipment_id}|${f.fee_type_id}`;
      custRef.set(k, [custRef.get(k), f.ref_no.trim()].filter(Boolean).join(", "));
    }
    for (const l of (cRes.data ?? []) as CarrierCostLine[]) {
      if (l.supplier_id && l.supplier_id !== sup.id) continue;
      lines.set(l.shipment_id, [...(lines.get(l.shipment_id) ?? []), l]);
    }
    for (const r of (pRes.data ?? []) as { id: string; paid_amount: number; remaining_amount: number; pay_status: string; invoice_no: string | null }[]) pay.set(r.id, r);
  }

  const [extra, trip, billing] = await Promise.all([dispatchExtraColumns(supabase, perms, rowsIn), loadTripExtras(supabase, rowsIn, false), loadBilling(supabase, rowsIn)]);
  // Nhà xe không thu phí dịch vụ trong kỳ: bỏ hẳn các cột phí dịch vụ khỏi bảng kê
  const catalog = buildCatalog(extra.columns, feeTypes, service.size ? CARRIER_BASE_COLUMNS : CARRIER_BASE_COLUMNS.filter((c) => !c.key.startsWith("c_service_")));
  const feeName = new Map(feeTypes.map((t) => [t.id, t.name]));
  const feeOrder = new Map(feeTypes.map((t, i) => [t.name, i]));
  const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
  const sum = (ls: CarrierCostLine[]) => ls.reduce((a, l) => a + Number(l.amount), 0);
  const single = (vals: (number | null)[]) => {
    const d = [...new Set(vals.filter((v): v is number => v !== null && v !== undefined).map(Number))];
    return d.length === 1 ? d[0] : null;
  };
  const rows: StatementRow[] = rowsIn.map((r, i) => {
    const ls = lines.get(r.id) ?? [];
    // LE 30/12: phụ thu vé cảng / hạ rỗng xa / neo trả nhà xe cộng vào Cước vận chuyển, ghi rõ ở cột Lý do (như bảng kê khách)
    const surOf = new Map(ls.map((l) => [l, surchargeTypeOf(l, sTypes, custSur.get(r.id))]));
    const isSur = (l: CarrierCostLine) => Boolean(surOf.get(l));
    const fr = ls.filter((l) => l.cost_kind === "freight" && !isSur(l));
    const isLoading = (l: CarrierCostLine) => l.cost_kind === "other" && Boolean(l.fee_type_id && loadingType.has(l.fee_type_id));
    const frBase = fr.reduce((a, l) => a + (l.quantity != null && l.unit_price != null ? Number(l.quantity) * Number(l.unit_price) : Number(l.amount) / (1 + Number(l.fuel_pct ?? 0) / 100)), 0);
    const frTotal = sum(fr);
    const qty = fr.filter((l) => l.quantity != null);
    const pm = pay.get(r.id);
    const svc = service.get(r.id);
    const byFee: Record<string, number> = {};
    for (const l of ls) {
      const t = surOf.get(l) ?? l.fee_type_id;
      if (t) byFee[`fee_${t}`] = (byFee[`fee_${t}`] ?? 0) + Number(l.amount);
    }
    const feeRefs: FeeInvoiceRef[] = ls
      .filter((l) => l.fee_type_id && l.cost_kind !== "freight" && Number(l.amount) !== 0)
      .map((l) => ({ feeName: feeName.get(l.fee_type_id!) ?? "", ref: l.ref_no?.trim() || custRef.get(`${r.id}|${l.fee_type_id}`) || "" }));
    const cells: StatementRow["cells"] = {
      stt: i + 1,
      pickup_at: formatDate(r.pickup_at),
      expected_delivery_at: formatDate(r.expected_delivery_at),
      shipment_code: r.shipment_code,
      order_code: r.order_code,
      customer_code: r.customer_code ?? null,
      route_label: statementRouteLabel(r),
      invoice_info: invoiceText(r.pickup_location_id ? billing.get(r.pickup_location_id) : null, r.delivery_location_id ? billing.get(r.delivery_location_id) : null) || null,
      invoice_refs: feeInvoiceText(sortRefs(feeRefs, feeOrder)),
      pickup_name: r.pickup_name,
      delivery_name: r.delivery_name,
      empty_return_name: r.empty_return_name ?? null,
      offroute_return_name: r.offroute_return_name ?? null,
      vehicle_type_name: r.vehicle_type_name,
      plate_number: r.plate_number,
      driver_name: r.driver_name,
      trip_count: 1,
      ...tripCells(r, trip),
      quantity: num(r.quantity),
      pricing_unit: PRICING_UNITS[r.pricing_unit] ?? r.pricing_unit,
      c_quantity: qty.length ? qty.reduce((a, l) => a + Number(l.quantity), 0) : null,
      c_unit_price: single(fr.map((l) => (l.unit_price == null ? null : Number(l.unit_price)))),
      c_freight_base: fr.length ? Math.round(frBase) : null,
      c_fuel_pct: single(fr.map((l) => (l.fuel_pct == null ? null : Number(l.fuel_pct)))),
      c_fuel_amount: fr.length ? frTotal - Math.round(frBase) : null,
      c_freight_fuel: frTotal,
      c_freight: frTotal + sum(ls.filter(isSur)),
      c_pass_through: sum(ls.filter((l) => l.cost_kind === "pass_through" && !isSur(l))),
      c_loading: sum(ls.filter(isLoading)),
      c_other: sum(ls.filter((l) => l.cost_kind === "other" && !isLoading(l) && !isSur(l))),
      c_service_base: svc ? Number(svc.base_amount) : null,
      c_service_pct: svc ? Number(svc.pct) : null,
      c_service_fee: svc ? -Number(svc.amount) : null,
      c_total: sum(ls) - Number(svc?.amount ?? 0),
      c_paid: pm ? Number(pm.paid_amount) : null,
      c_remaining: pm ? Number(pm.remaining_amount) : null,
      c_pay_status: pm ? (PAY_LABEL[pm.pay_status] ?? pm.pay_status) : ls.length ? null : PAY_LABEL.no_cost,
      c_invoice_no: pm?.invoice_no ?? null,
      c_note: [...new Set(ls.map((l) => l.note?.trim()).filter(Boolean))].join("; ") || null,
      ...byFee,
    };
    for (const c of extra.columns) {
      const [text, sortVal] = extra.values[r.id]?.[c.key] ?? ["", null];
      cells[c.key] = c.numeric && typeof sortVal === "number" ? sortVal : text || null;
    }
    return { id: r.id, cells, invoiceMissing: invoiceMissingOf(r, billing) };
  });

  // Lý do tính sau khi gộp xe ghép để khớp đúng số tiền trên dòng
  const merged = mergeStatementGroups(rows, rowsIn, catalog);
  for (const r of merged) r.cells.freight_reason = freightReason(r.cells, catalog);

  // Phụ thu thu khách mà nhà xe chưa được tính (xe ghép: xét theo cả nhóm)
  const grpOf = (r: ShipmentListRow) => r.load_group_id ?? r.id;
  const have = new Set(rowsIn.flatMap((r) => (lines.get(r.id) ?? []).map((l) => `${grpOf(r)}|${surchargeTypeOf(l, sTypes, custSur.get(r.id))}`)));
  const surcharges: PendingSurcharge[] = rowsIn.flatMap((r) =>
    Object.entries(custSur.get(r.id) ?? {})
      .filter(([t]) => !have.has(`${grpOf(r)}|${t}`))
      .map(([t, amount]) => ({
        shipmentId: r.id,
        feeTypeId: t,
        feeName: feeName.get(t) ?? "",
        isTicket: isTicketFee(feeName.get(t) ?? ""),
        code: r.shipment_code,
        pickupAt: r.pickup_at,
        route: statementRouteLabel(r),
        plate: r.plate_number,
        container: trip.get(r.id)?.cont ?? null,
        amount,
        skipped: skipped.has(`${r.id}|${t}`),
      })),
  );
  return {
    customer: supplier,
    catalog,
    rows: merged,
    surcharges,
    truncated,
    notDelivered: notDeliveredRes.count ?? 0,
  };
}

// ---------------------------------------------------------------------------
// Dùng chung hai bảng kê: hàng hóa (số lượng vận chuyển), ghi chú đơn nội bộ, thông tin xuất hóa đơn
// ---------------------------------------------------------------------------

type TripExtra = { tons: number | null; detail: string | null; orderNote: string | null; cont: string | null };

const fmtQty = (n: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(n);

/**
 * Ghi chú đơn hàng do GHA nhập khi tạo đơn. Đơn dán từ Excel (sheet COST CONT) có ghi chú tự sinh
 * "Dán từ Excel · Tờ khai ..." nên bỏ phần đó; ghi chú của khách trong file Excel nằm ở ghi chú chuyến, không lấy.
 */
export function internalOrderNote(note: string | null | undefined): string | null {
  const parts = String(note ?? "")
    .split(" · ")
    .map((x) => x.trim())
    .filter(Boolean);
  const fromExcel = parts.includes("Dán từ Excel");
  const keep = parts.filter((x) => x !== "Dán từ Excel" && !(fromExcel && /^Tờ khai /.test(x)));
  return keep.join(" · ") || null;
}

/** Khối lượng một dòng hàng (kg): cân nặng quy đổi, hoặc số lượng khi ĐVT là kg / tấn */
function itemKg(i: { quantity: number | null; unit: string | null; weight_kg: number | null }): number | null {
  if (i.weight_kg !== null && i.weight_kg !== undefined) return Number(i.weight_kg);
  const u = (i.unit ?? "").trim().toLowerCase();
  if (i.quantity === null || i.quantity === undefined) return null;
  if (/^kg$/.test(u)) return Number(i.quantity);
  if (/^(tấn|tan|t|ton|tons)$/.test(u)) return Number(i.quantity) * 1000;
  return null;
}

/** Mã hàng của từng chuyến (tổng tấn + chi tiết "37MK10: 5 tấn, 190K2M: 5 tấn") và ghi chú đơn nội bộ */
async function loadTripExtras(supabase: SupabaseClient, rows: ShipmentListRow[], portal: boolean): Promise<Map<string, TripExtra>> {
  const out = new Map<string, TripExtra>(rows.map((r) => [r.id, { tons: null, detail: null, orderNote: null, cont: null }]));
  if (!rows.length) return out;
  type Item = { shipment_id: string; item_code: string | null; item_name: string | null; quantity: number | null; unit: string | null; weight_kg: number | null };
  const items = new Map<string, Item[]>();
  const notes = new Map<string, string | null>();
  const conts = new Map<string, string | null>();
  const jobs: Promise<void>[] = [];
  if (portal) {
    // Tài khoản khách không đọc được bảng hàng hóa / đơn hàng gốc: view bảng kê có sẵn số cont + mã hàng (SQL 9052).
    // Ghi chú nội bộ của đơn không đưa cho khách.
    for (const r of rows as (ShipmentListRow & { container_no?: string | null; goods_items?: Omit<Item, "shipment_id">[] | null })[]) {
      conts.set(r.id, r.container_no?.trim() || null);
      items.set(
        r.id,
        (r.goods_items ?? []).map((it) => ({ ...it, shipment_id: r.id })),
      );
    }
  }
  const ids = portal ? [] : rows.map((r) => r.id);
  const orderIds = portal ? [] : [...new Set(rows.map((r) => r.order_id).filter(Boolean))];
  for (let i = 0; i < ids.length; i += 150) {
    const c = ids.slice(i, i + 150);
    jobs.push(
      (async () => {
        for (let page = 0; ; page++) {
          const { data, error } = await supabase
            .from("shipment_items")
            .select("shipment_id, item_code, item_name, quantity, unit, weight_kg")
            .in("shipment_id", c)
            .order("shipment_id")
            .order("line_no")
            .range(page * 1000, page * 1000 + 999);
          if (error) throw error;
          for (const it of (data ?? []) as Item[]) items.set(it.shipment_id, [...(items.get(it.shipment_id) ?? []), it]);
          if ((data ?? []).length < 1000) break;
        }
        const { data, error } = await supabase.from("shipments").select("id, container_no").in("id", c);
        if (error) throw error;
        for (const x of (data ?? []) as { id: string; container_no: string | null }[]) conts.set(x.id, x.container_no?.trim() || null);
      })(),
    );
  }
  for (let i = 0; i < orderIds.length; i += 150) {
    const c = orderIds.slice(i, i + 150);
    jobs.push(
      (async () => {
        const { data, error } = await supabase.from("transport_orders").select("id, notes").in("id", c);
        if (error) throw error;
        for (const o of (data ?? []) as { id: string; notes: string | null }[]) notes.set(o.id, internalOrderNote(o.notes));
      })(),
    );
  }
  await Promise.all(jobs);
  for (const r of rows) {
    const its = items.get(r.id) ?? [];
    const kgs = its.map(itemKg);
    const known = kgs.filter((k): k is number => k !== null);
    // LE 12/12: hiển thị theo KG — dòng "Số lượng tổng" rồi từng mã hàng, mỗi mục một dòng
    const lines = its
      .map((it, k) => {
        const name = it.item_code?.trim() || it.item_name?.trim() || "";
        const kg = kgs[k];
        const qty = kg !== null ? `${fmtQty(Math.round(kg))} KG` : it.quantity !== null ? `${fmtQty(Number(it.quantity))}${it.unit ? ` ${it.unit}` : ""}` : "";
        return [name, qty].filter(Boolean).join(": ");
      })
      .filter(Boolean);
    const totalKg = known.length ? Math.round(known.reduce((a, k) => a + k, 0)) : null;
    const detail = lines.length ? [totalKg !== null ? `Số lượng tổng: ${fmtQty(totalKg)} KG` : null, ...lines].filter(Boolean).join("\n") : "";
    out.set(r.id, {
      tons: totalKg,
      detail: detail || null,
      orderNote: r.order_id ? (notes.get(r.order_id) ?? null) : null,
      cont: conts.get(r.id) ?? null,
    });
  }
  return out;
}

function tripCells(r: ShipmentListRow, trip: Map<string, TripExtra>): StatementRow["cells"] {
  const t = trip.get(r.id);
  return {
    container_no: t?.cont ?? null,
    goods_tons: t?.tons ?? null,
    goods_detail: t?.detail ?? null,
    // Ghi chú = ghi chú đơn hàng GHA nhập khi tạo đơn; ghi chú chuyến (khách trong file Excel / cho tài xế) để cột riêng
    // Chuyến "Không tính tiền khách" (9062): ghi rõ trên bảng kê (không ghi lý do nội bộ)
    notes: [r.no_charge ? "Không tính cước" : null, t?.orderNote ?? null].filter(Boolean).join("; ") || null,
    trip_notes: r.notes ?? null,
  };
}

/** Ô "Địa chỉ xuất hóa đơn" của điểm nhận / điểm giao */
async function loadBilling(supabase: SupabaseClient, rows: ShipmentListRow[]): Promise<Map<string, string | null>> {
  const billing = new Map<string, string | null>();
  const locIds = [...new Set(rows.flatMap((r) => [r.pickup_location_id, r.delivery_location_id]).filter((x): x is string => Boolean(x)))];
  for (let i = 0; i < locIds.length; i += 200) {
    const { data, error } = await supabase
      .from("locations")
      .select("id, billing_address")
      .in("id", locIds.slice(i, i + 200));
    if (error) throw error;
    for (const l of (data ?? []) as { id: string; billing_address: string | null }[]) billing.set(l.id, l.billing_address);
  }
  return billing;
}
