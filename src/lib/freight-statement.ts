// Bảng kê cước phí vận chuyển gửi khách hàng: định nghĩa cột, mẫu bảng kê, tiêu đề, số tiền bằng chữ.
// Dùng chung cho máy chủ (xuất Excel) và trình duyệt (xem trước, in / lưu PDF) nên KHÔNG đặt "use client" ở đây.
import { z } from "zod";

/** Kiểu cột: quyết định căn lề, định dạng số và có cộng ở dòng Tổng cộng hay không */
/** price = số tiền nhưng không cộng ở dòng Tổng cộng (đơn giá) */
export type StatementColumnKind = "text" | "money" | "price" | "number" | "percent" | "index";

export type StatementColumn = {
  key: string;
  label: string;
  kind: StatementColumnKind;
  /** Nhóm để dễ tìm trong hộp chọn cột */
  group: string;
  /** Độ rộng mặc định (ký tự Excel) */
  width: number;
  /** Cột từng loại phí thuộc nhóm "Phí vận chuyển" (phụ thu vé, hạ rỗng xa + BOT, neo): đã cộng vào Cước vận chuyển */
  inFreight?: boolean;
};

/** Điểm nhận / điểm giao của chuyến chưa có "Thông tin xuất hóa đơn" (LE 18/12: cảnh báo khi lập bảng kê) */
export type InvoiceMissing = { side: "pickup" | "delivery"; locationId: string | null; name: string | null };
export type StatementRow = { id: string; cells: Record<string, string | number | null>; invoiceMissing?: InvoiceMissing[] };

export type StatementCustomer = { id: string; code: string; name: string; tax_code: string | null; billing_address: string | null };

/** Công ty phát hành bảng kê (góc phải); người dùng sửa được trong mẫu */
export const COMPANY_DEFAULT = {
  name: "CÔNG TY TNHH GHA LOGISTICS & SERVICE",
  address: "",
  taxCode: "3703489735",
};

/** Giá trị ô Khách hàng: "Tất cả khách hàng được gán" (chỉ tài khoản khách gắn nhiều công ty) */
export const STATEMENT_ALL_CUSTOMERS = "all";

/** Số khách hàng tối đa gộp trong một bảng kê */
export const STATEMENT_MAX_CUSTOMERS = 50;
const CUSTOMER_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Ô Khách hàng chọn được nhiều khách cùng chủ (LE 29/12): kh = các id cách nhau dấu phẩy.
 * Trả về các id hợp lệ, không trùng; "all" hoặc trống thì trả về rỗng.
 */
export function statementCustomerIds(kh: string): string[] {
  return [...new Set(kh.split(",").map((x) => x.trim()).filter((x) => CUSTOMER_ID_RE.test(x)))].slice(0, STATEMENT_MAX_CUSTOMERS);
}

/** Mẫu bảng kê lưu trong table_view_preferences với table_key này (không cần nâng cấp CSDL) */
export const STATEMENT_TABLE_KEY = "freight_statement";

/** Lọc chuyến đưa vào bảng kê */
export const STATEMENT_STATUS_OPTIONS = [
  { value: "giao", label: "Chuyến đã giao và đã đóng", statuses: ["driver_completed", "closed"] },
  { value: "tat-ca", label: "Tất cả chuyến (trừ chuyến hủy)", statuses: ["draft", "assigned", "accepted", "in_transit", "driver_completed", "closed"] },
] as const;
export type StatementStatusFilter = (typeof STATEMENT_STATUS_OPTIONS)[number]["value"];

/** Các cột có sẵn (ngoài trường bổ sung và từng loại phí, sinh theo dữ liệu) */
export const BASE_STATEMENT_COLUMNS: StatementColumn[] = [
  { key: "stt", label: "STT", kind: "index", group: "Chung", width: 6 },
  { key: "pickup_at", label: "Ngày", kind: "text", group: "Chung", width: 12 },
  { key: "expected_delivery_at", label: "Ngày giao", kind: "text", group: "Chung", width: 12 },
  { key: "shipment_code", label: "Mã chuyến", kind: "text", group: "Chung", width: 14 },
  { key: "container_no", label: "Số cont", kind: "text", group: "Chung", width: 14 },
  { key: "order_code", label: "Mã đơn hàng", kind: "text", group: "Chung", width: 14 },
  { key: "customer_code", label: "Khách hàng", kind: "text", group: "Chung", width: 10 },
  { key: "route_label", label: "Tuyến đường", kind: "text", group: "Tuyến", width: 32 },
  { key: "invoice_info", label: "Thông tin xuất hóa đơn", kind: "text", group: "Tuyến", width: 34 },
  { key: "invoice_refs", label: "Số hóa đơn", kind: "text", group: "Chung", width: 26 },
  { key: "pickup_name", label: "Điểm nhận", kind: "text", group: "Tuyến", width: 22 },
  { key: "delivery_name", label: "Điểm giao", kind: "text", group: "Tuyến", width: 22 },
  { key: "empty_return_name", label: "Điểm hạ rỗng", kind: "text", group: "Tuyến", width: 20 },
  { key: "offroute_return_name", label: "Hạ rỗng trái tuyến", kind: "text", group: "Tuyến", width: 20 },
  { key: "vehicle_type_name", label: "Loại xe", kind: "text", group: "Xe", width: 12 },
  { key: "plate_number", label: "Số xe", kind: "text", group: "Xe", width: 12 },
  { key: "driver_name", label: "Tài xế", kind: "text", group: "Xe", width: 18 },
  { key: "trip_count", label: "SL chuyến", kind: "number", group: "Chung", width: 8 },
  { key: "goods_tons", label: "Số lượng vận chuyển (KG)", kind: "number", group: "Hàng hóa", width: 12 },
  { key: "goods_detail", label: "Mã hàng", kind: "text", group: "Hàng hóa", width: 26 },
  { key: "quantity", label: "SL tính cước", kind: "number", group: "Cước", width: 7 },
  { key: "pricing_unit", label: "ĐVT", kind: "text", group: "Cước", width: 8 },
  { key: "unit_price", label: "Đơn giá", kind: "price", group: "Cước", width: 13 },
  { key: "freight_amount", label: "Cước (đơn giá × SL)", kind: "money", group: "Cước", width: 14 },
  { key: "fuel_support_rate", label: "% dầu", kind: "percent", group: "Cước", width: 8 },
  { key: "fuel_support_amount", label: "Hỗ trợ dầu", kind: "money", group: "Cước", width: 13 },
  { key: "surcharge_amount", label: "Phụ phí bảng giá", kind: "money", group: "Cước", width: 13 },
  { key: "freight_fuel", label: "Cước gồm dầu (chưa phụ thu)", kind: "money", group: "Cước", width: 14 },
  { key: "freight_total", label: "Cước vận chuyển", kind: "money", group: "Cước", width: 14 },
  { key: "freight_reason", label: "Lý do", kind: "text", group: "Cước", width: 30 },
  { key: "transport_fee", label: "Phí vận chuyển", kind: "money", group: "Tổng theo nhóm phí", width: 14 },
  { key: "pass_through_fee", label: "Phí chi hộ", kind: "money", group: "Tổng theo nhóm phí", width: 13 },
  { key: "declaration_fee", label: "Phí tờ khai", kind: "money", group: "Tổng theo nhóm phí", width: 13 },
  { key: "loading_fee", label: "Phí bốc xếp", kind: "money", group: "Tổng theo nhóm phí", width: 13 },
  { key: "other_fee", label: "Phí khác", kind: "money", group: "Tổng theo nhóm phí", width: 13 },
  { key: "total_revenue", label: "Doanh thu (chưa gồm chi hộ)", kind: "money", group: "Tổng theo nhóm phí", width: 15 },
  { key: "amount_due", label: "Tổng cộng", kind: "money", group: "Tổng theo nhóm phí", width: 15 },
  { key: "notes", label: "Ghi chú", kind: "text", group: "Chung", width: 24 },
  { key: "trip_notes", label: "Ghi chú chuyến (file Excel / cho tài xế)", kind: "text", group: "Chung", width: 24 },
];

/** Cột mẫu mặc định khi chưa có mẫu nào */
export const DEFAULT_STATEMENT_COLUMNS = [
  "stt",
  "pickup_at",
  "route_label",
  "empty_return_name",
  "invoice_info",
  "plate_number",
  "trip_count",
  "goods_tons",
  "goods_detail",
  "unit_price",
  "fuel_support_rate",
  "transport_fee",
  "freight_reason",
  "pass_through_fee",
  "invoice_refs",
  "declaration_fee",
  "loading_fee",
  "amount_due",
  "notes",
];

/** Tên điểm giao kèm Mã giao hàng (SQL 9070): "Kho VAP (VAP-01)". Không có mã thì chỉ tên. */
export function deliveryWithCode(name: string | null | undefined, code: string | null | undefined): string {
  const n = name?.trim() ?? "";
  const c = code?.trim();
  return n && c ? `${n} (${c})` : n;
}

/** Điểm nhận 1 → Điểm nhận 2 → ... (SQL 9073). Chuyến một điểm nhận thì chỉ tên điểm đó. */
export function pickupChain(r: { pickup_name?: string | null; extra_pickup_names?: string | null }): string {
  return [r.pickup_name?.trim(), r.extra_pickup_names?.trim()].filter(Boolean).join(" → ");
}

/** Trường bổ sung có tên "Số cont" được đưa vào mẫu mặc định ngay sau Ngày */
/**
 * Tuyến đường trên bảng kê. Chuyến container lấy từ cảng (có Điểm hạ rỗng) nối thêm điểm hạ rỗng:
 * "Điểm nhận (các điểm nhận) → Điểm giao (Mã giao hàng) → Điểm hạ rỗng"; route_label từ CSDL đã kèm mã (SQL 9071) và đủ các điểm nhận (SQL 9073). Chuyến không có điểm hạ rỗng giữ tuyến như cũ.
 */
export function statementRouteLabel(r: { route_label?: string | null; pickup_name?: string | null; extra_pickup_names?: string | null; delivery_name?: string | null; delivery_code?: string | null; empty_return_name?: string | null }): string {
  const base = r.route_label?.trim() || [pickupChain(r), deliveryWithCode(r.delivery_name, r.delivery_code)].filter(Boolean).join(" → ");
  const er = r.empty_return_name?.trim();
  if (!er) return base;
  return base ? `${base} → ${er}` : er;
}

/**
 * "Thông tin xuất hóa đơn" giống app QLVT cũ: Cước vận chuyển hạt nhựa từ <TT HĐ điểm nhận> đến <TT HĐ điểm giao>.
 * Thông tin lấy ở ô "Địa chỉ xuất hóa đơn" của địa điểm. Thiếu phần nào thì bỏ phần đó và bảng kê cảnh báo (invoiceMissingOf).
 */
export function invoiceText(fromInfo: string | null | undefined, toInfo: string | null | undefined): string {
  const f = String(fromInfo ?? "").trim();
  const t = String(toInfo ?? "").trim();
  if (!f && !t) return "";
  return `Cước vận chuyển hạt nhựa${f ? ` từ ${f}` : ""}${t ? ` đến ${t}` : ""}`;
}

/**
 * Thông tin xuất hóa đơn phải đủ "Cước vận chuyển hạt nhựa từ … đến …": trả về phía còn thiếu
 * (điểm chưa chọn hoặc ô "Thông tin xuất hóa đơn" của địa điểm để trống). Rỗng = đủ.
 */
export function invoiceMissingOf(
  r: { pickup_location_id?: string | null; delivery_location_id?: string | null; pickup_name?: string | null; delivery_name?: string | null },
  billing: Map<string, string | null>,
): InvoiceMissing[] {
  const out: InvoiceMissing[] = [];
  const has = (id: string | null | undefined) => Boolean(id && String(billing.get(id) ?? "").trim());
  if (!has(r.pickup_location_id)) out.push({ side: "pickup", locationId: r.pickup_location_id ?? null, name: r.pickup_name ?? null });
  if (!has(r.delivery_location_id)) out.push({ side: "delivery", locationId: r.delivery_location_id ?? null, name: r.delivery_name ?? null });
  return out;
}

export const CONT_NO_RE = /s[oố]\s*cont/i;

export const statementConfigSchema = z.object({
  columns: z.array(z.string().min(1).max(80)).min(1).max(60),
  labels: z.record(z.string().max(80), z.string().max(120)).default({}),
  widths: z.record(z.string().max(80), z.number().min(4).max(80)).default({}),
  /** Căn ngang từng cột (trống = mặc định: STT giữa, chữ trái, số phải) */
  align: z.record(z.string().max(80), z.enum(["left", "center", "right"])).default({}),
  /** Căn dọc từng cột (trống = giữa dòng) */
  valign: z.record(z.string().max(80), z.enum(["top", "middle", "bottom"])).default({}),
  title: z.string().max(150).default("BẢNG KÊ CƯỚC PHÍ VẬN CHUYỂN"),
  companyName: z.string().max(200).default(COMPANY_DEFAULT.name),
  companyAddress: z.string().max(400).default(COMPANY_DEFAULT.address),
  companyTaxCode: z.string().max(40).default(COMPANY_DEFAULT.taxCode),
  leftSign: z.string().max(120).default("ĐẠI DIỆN KHÁCH HÀNG"),
  rightSign: z.string().max(120).default("ĐẠI DIỆN CÔNG TY GHA"),
  signPlace: z.string().max(80).default("TP. Hồ Chí Minh"),
  note: z.string().max(1000).default(""),
  showWords: z.boolean().default(true),
  /** Cột tiền/số lượng KHÔNG cộng ở dòng TỔNG CỘNG của bảng */
  noSum: z.array(z.string().max(80)).max(100).default([]),
  /** Các khoản ghi rõ trong phần "Tổng tiền thanh toán"; tổng thanh toán = cộng các khoản này */
  payColumns: z.array(z.string().max(80)).max(30).default(["transport_fee", "pass_through_fee", "declaration_fee", "loading_fee", "other_fee"]),
  /** Mẫu tự chọn khi chọn khách hàng này */
  customerId: z.string().uuid().nullable().default(null),
  /** Phiên bản mẫu: mẫu lưu trước bản 2 được tự thêm cột Điểm hạ rỗng + Thông tin xuất hóa đơn một lần */
  v: z.number().int().min(1).max(99).default(1),
});
export type StatementConfig = z.infer<typeof statementConfigSchema>;

/** Cột số cont: trường bổ sung "Số cont" (nếu có) hoặc số cont của chuyến */
function contColumn(catalog: StatementColumn[]): string {
  const cf = catalog.find((c) => c.key.startsWith("cf_") && CONT_NO_RE.test(c.label)) ?? catalog.find((c) => c.key.startsWith("ocf_") && CONT_NO_RE.test(c.label));
  return cf?.key ?? "container_no";
}

/**
 * Mẫu mặc định ghi CHI TIẾT từng loại phí (LE 04/12/2026): Cước vận chuyển (gồm dầu) + một cột cho mỗi loại phí
 * có số liệu trong kỳ (phí hạ, phí nâng, phí cược cont, bốc xếp…) thay cho các cột tổng theo nhóm phí.
 * feeKeys = các cột fee_<id> có số tiền trong kỳ (không truyền thì giữ các cột tổng theo nhóm như cũ).
 */
export function defaultStatementConfig(catalog: StatementColumn[], feeKeys?: string[]): StatementConfig {
  let cols = [...DEFAULT_STATEMENT_COLUMNS];
  if (feeKeys) {
    const groupTotals = ["transport_fee", "pass_through_fee", "declaration_fee", "loading_fee"];
    const at = cols.indexOf("transport_fee");
    cols = cols.filter((k) => !groupTotals.includes(k));
    cols = cols.filter((k) => k !== "freight_reason");
    // Phụ thu nhóm Phí vận chuyển đã cộng vào Cước vận chuyển và ghi ở cột Lý do: không hiện cột riêng (tránh cộng trùng)
    cols.splice(at, 0, "freight_total", "freight_reason", ...catalog.filter((c) => feeKeys.includes(c.key) && !c.inFreight).map((c) => c.key));
  }
  cols.splice(2, 0, contColumn(catalog));
  return statementConfigSchema.parse({ columns: cols.filter((k) => catalog.some((c) => c.key === k)), v: STATEMENT_CONFIG_VERSION });
}

export const STATEMENT_CONFIG_VERSION = 8;

/** Một dòng của cột "Số hóa đơn": số HĐ của một loại phí (phí hạ, phí nâng, phí cược...) */
export type FeeInvoiceRef = { feeName: string; ref: string };

/** Thứ tự LE 14/12: hạ, nâng, cược trước, các phí khác sau (giữ thứ tự loại phí) */
function feeRefRank(name: string): number {
  const n = name.toLowerCase();
  if (/(^|\s)hạ(\s|$)/.test(n) && !/rỗng|trái tuyến/.test(n)) return 0;
  if (/(^|\s)nâng(\s|$)/.test(n)) return 1;
  if (/(^|\s)cược(\s|$)/.test(n)) return 2;
  return 3;
}

/**
 * Cột "Số hóa đơn" (LE 14/12): gộp số hóa đơn của các loại phí có tiền vào một ô, mỗi phí một dòng:
 * "Số hóa đơn hạ: 11112" / "Số hóa đơn nâng: 23434" / "Số hóa đơn cược: 44556".
 * refs theo thứ tự loại phí; phí không có số hóa đơn thì không hiện dòng.
 */
export function feeInvoiceText(refs: FeeInvoiceRef[]): string | null {
  const byFee = new Map<string, string[]>();
  for (const r of refs) {
    const ref = r.ref?.trim();
    if (!ref) continue;
    const list = byFee.get(r.feeName) ?? [];
    for (const x of ref.split(/\s*,\s*/)) if (x && !list.includes(x)) list.push(x);
    byFee.set(r.feeName, list);
  }
  const lines = [...byFee.entries()]
    .map(([name, list], i) => ({ i, rank: feeRefRank(name), name, list }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(({ name, list }) => {
      const short = name
        .trim()
        .replace(/^phí\s+/i, "")
        .replace(/\s+(cont|container)$/i, "")
        .trim();
      const label = short ? `Số hóa đơn ${short.charAt(0).toLowerCase()}${short.slice(1)}` : "Số hóa đơn";
      return `${label}: ${list.join(", ")}`;
    });
  return lines.join("\n") || null;
}

/**
 * Nâng mẫu cũ một lần:
 * - bản 2: thêm cột Điểm hạ rỗng và Thông tin xuất hóa đơn ngay sau Tuyến đường (nếu chưa có)
 * - bản 3: thêm SL chuyến + Số lượng vận chuyển (tấn) thay chỗ cột SL tính cước (cột SL tính cước vẫn chọn lại được),
 *   thêm Số cont sau cột Ngày nếu mẫu chưa có cột số cont
 */
function upgradeConfig(c: StatementConfig, catalog: StatementColumn[]): StatementConfig {
  if (c.v >= STATEMENT_CONFIG_VERSION) return c;
  let cols = [...c.columns];
  if (c.v < 2) {
    const add = ["empty_return_name", "invoice_info"].filter((k) => !cols.includes(k));
    const at = cols.indexOf("route_label");
    cols.splice(at >= 0 ? at + 1 : cols.length, 0, ...add);
  }
  if (c.v < 3) {
    const add = ["trip_count", "goods_tons"].filter((k) => !cols.includes(k));
    const q = cols.indexOf("quantity");
    const plate = cols.indexOf("plate_number");
    if (q >= 0) cols.splice(q, 1, ...add);
    else cols.splice(plate >= 0 ? plate + 1 : cols.length, 0, ...add);
    // Số cont: mẫu chưa có cột số cont nào thì thêm ngay sau Ngày
    const contKeys = new Set(["container_no", ...catalog.filter((x) => CONT_NO_RE.test(x.label)).map((x) => x.key)]);
    if (!cols.some((k) => contKeys.has(k))) {
      const d = cols.indexOf("pickup_at");
      cols.splice(d >= 0 ? d + 1 : Math.min(1, cols.length), 0, contColumn(catalog));
    }
    cols = [...new Set(cols)];
  }
  if (c.v < 4 && !cols.includes("goods_detail")) {
    // v4 (LE 12/12): cột Mã hàng (Số lượng tổng + từng mã, theo KG) ngay sau Số lượng vận chuyển
    const g = cols.indexOf("goods_tons");
    if (g >= 0) cols.splice(g + 1, 0, "goods_detail");
  }
  let payColumns = c.payColumns;
  if (c.v < 5) {
    // v5 (LE 12/12): Cước vận chuyển = đơn giá × (1 + % dầu) + phụ thu vé + hạ rỗng xa + BOT + neo.
    // Bỏ các cột phụ thu riêng (đã nằm trong Cước vận chuyển, tránh cộng trùng), thêm cột Lý do ngay sau cột cước.
    const freightFees = new Set(catalog.filter((x) => x.inFreight).map((x) => x.key));
    if (cols.includes("freight_total")) {
      cols = cols.filter((k) => !freightFees.has(k));
      payColumns = payColumns.filter((k) => !freightFees.has(k));
    }
    const anchor = ["freight_total", "transport_fee"].find((k) => cols.includes(k));
    if (anchor && !cols.includes("freight_reason")) cols.splice(cols.indexOf(anchor) + 1, 0, "freight_reason");
  }
  if (c.v < 6 && !cols.includes("invoice_refs")) {
    // v6 (LE 14/12): cột Số hóa đơn (gộp số HĐ phí hạ / nâng / cược) ngay sau cột phí chi hộ, không có thì trước Ghi chú
    const anchor = ["pass_through_fee", "c_pass_through"].find((k) => cols.includes(k));
    const at = anchor ? cols.indexOf(anchor) + 1 : cols.includes("notes") ? cols.indexOf("notes") : cols.length;
    cols.splice(at, 0, "invoice_refs");
  }
  if (c.v < 7 && cols.includes("c_freight")) {
    // v7 (LE 30/12): bảng kê 3PL cộng phụ thu vé cảng / hạ rỗng xa / neo vào Cước vận chuyển, thêm cột Lý do như bảng kê khách.
    // Bỏ cột phụ thu riêng (đã nằm trong cước, tránh cộng trùng).
    const freightFees = new Set(catalog.filter((x) => x.inFreight).map((x) => x.key));
    cols = cols.filter((k) => !freightFees.has(k));
    payColumns = payColumns.filter((k) => !freightFees.has(k));
    if (!cols.includes("freight_reason")) cols.splice(cols.indexOf("c_freight") + 1, 0, "freight_reason");
  }
  if (c.v < 8 && cols.some((k) => k.startsWith("c_"))) {
    // v8 (LE 30/12): phí dịch vụ GHA thu nhà xe (8%) hiện trước Tổng cộng và trừ vào Tổng tiền thanh toán.
    // Nhà xe không thu phí thì cột không có trong danh mục nên tự ẩn.
    if (!cols.includes("c_service_fee")) {
      const at = [cols.indexOf("c_total"), cols.indexOf("notes")].find((i) => i >= 0) ?? cols.length;
      cols.splice(at, 0, "c_service_pct", "c_service_fee");
    }
    if (!payColumns.includes("c_total") && !payColumns.includes("c_service_fee")) payColumns = [...payColumns, "c_service_fee"];
  }
  return { ...c, columns: cols.slice(0, 60), payColumns, v: STATEMENT_CONFIG_VERSION };
}

/** Đọc mẫu đã lưu (bỏ qua giá trị hỏng, giữ phần dùng được) */
export function parseStatementConfig(raw: unknown, catalog: StatementColumn[], variant: StatementVariant = "customer"): StatementConfig {
  const r = statementConfigSchema.safeParse(raw);
  if (variant === "carrier") return r.success ? upgradeConfig(r.data, catalog) : defaultCarrierStatementConfig(catalog);
  return r.success ? upgradeConfig(r.data, catalog) : defaultStatementConfig(catalog);
}

// ---------------------------------------------------------------------------
// Bảng kê 3PL: chi phí GHA phải trả nhà xe thuê ngoài (cùng bố cục, cùng cách tick / cộng dồn như bảng kê khách hàng)
// ---------------------------------------------------------------------------

/** customer = bảng kê GHA gửi khách hàng; carrier = bảng kê chi phí trả nhà xe 3PL */
export type StatementVariant = "customer" | "carrier";

/** Mẫu bảng kê 3PL lưu trong table_view_preferences với table_key này (không cần nâng cấp CSDL) */
export const CARRIER_STATEMENT_TABLE_KEY = "carrier_statement";

/** Cột chung (không gồm cước / phí thu khách: bảng kê 3PL không lộ doanh thu GHA) */
const CARRIER_COMMON_KEYS = [
  "stt",
  "pickup_at",
  "expected_delivery_at",
  "shipment_code",
  "container_no",
  "order_code",
  "customer_code",
  "route_label",
  "pickup_name",
  "delivery_name",
  "empty_return_name",
  "offroute_return_name",
  "vehicle_type_name",
  "plate_number",
  "driver_name",
  "trip_count",
  "goods_tons",
  "goods_detail",
  "invoice_info",
  "invoice_refs",
  "quantity",
  "pricing_unit",
  "freight_reason",
  "notes",
  "trip_notes",
];

/** Các khoản trả nhà xe 3PL (từ Nhập chi phí 3PL của chuyến) */
export const CARRIER_MONEY_COLUMNS: StatementColumn[] = [
  { key: "c_quantity", label: "SL tính cước 3PL", kind: "number", group: "Chi phí trả 3PL", width: 8 },
  { key: "c_unit_price", label: "Đơn giá 3PL", kind: "price", group: "Chi phí trả 3PL", width: 13 },
  { key: "c_freight_base", label: "Cước 3PL chưa dầu", kind: "money", group: "Chi phí trả 3PL", width: 14 },
  { key: "c_fuel_pct", label: "% dầu", kind: "percent", group: "Chi phí trả 3PL", width: 8 },
  { key: "c_fuel_amount", label: "Hỗ trợ dầu 3PL", kind: "money", group: "Chi phí trả 3PL", width: 13 },
  { key: "c_freight_fuel", label: "Cước gồm dầu (chưa phụ thu)", kind: "money", group: "Chi phí trả 3PL", width: 14 },
  { key: "c_freight", label: "Cước vận chuyển", kind: "money", group: "Chi phí trả 3PL", width: 14 },
  { key: "c_pass_through", label: "Phí chi hộ", kind: "money", group: "Chi phí trả 3PL", width: 13 },
  { key: "c_loading", label: "Phí bốc xếp", kind: "money", group: "Chi phí trả 3PL", width: 13 },
  { key: "c_other", label: "Chi phí khác", kind: "money", group: "Chi phí trả 3PL", width: 13 },
  { key: "c_service_base", label: "Cước tính phí dịch vụ", kind: "money", group: "Chi phí trả 3PL", width: 14 },
  { key: "c_service_pct", label: "% phí dịch vụ", kind: "percent", group: "Chi phí trả 3PL", width: 8 },
  { key: "c_service_fee", label: "Trừ phí dịch vụ", kind: "money", group: "Chi phí trả 3PL", width: 13 },
  { key: "c_total", label: "Tổng cộng", kind: "money", group: "Chi phí trả 3PL", width: 15 },
  { key: "c_paid", label: "Đã trả", kind: "money", group: "Thanh toán 3PL", width: 14 },
  { key: "c_remaining", label: "Còn phải trả", kind: "money", group: "Thanh toán 3PL", width: 14 },
  { key: "c_pay_status", label: "Tình trạng thanh toán", kind: "text", group: "Thanh toán 3PL", width: 16 },
  { key: "c_invoice_no", label: "Số hóa đơn 3PL", kind: "text", group: "Thanh toán 3PL", width: 14 },
  { key: "c_note", label: "Ghi chú chi phí 3PL", kind: "text", group: "Chi phí trả 3PL", width: 24 },
];

export const CARRIER_BASE_COLUMNS: StatementColumn[] = [...CARRIER_COMMON_KEYS.map((k) => BASE_STATEMENT_COLUMNS.find((c) => c.key === k)!).filter(Boolean), ...CARRIER_MONEY_COLUMNS];

export const DEFAULT_CARRIER_COLUMNS = [
  "stt",
  "pickup_at",
  "route_label",
  "invoice_info",
  "plate_number",
  "trip_count",
  "goods_tons",
  "goods_detail",
  "c_quantity",
  "c_unit_price",
  "c_fuel_pct",
  "c_freight",
  "freight_reason",
  "c_pass_through",
  "invoice_refs",
  "c_loading",
  "c_other",
  "c_service_pct",
  "c_service_fee",
  "c_total",
  "notes",
];

export function defaultCarrierStatementConfig(catalog: StatementColumn[]): StatementConfig {
  const cols = [...DEFAULT_CARRIER_COLUMNS];
  cols.splice(2, 0, contColumn(catalog));
  return statementConfigSchema.parse({
    // Giữ cột phí dịch vụ cả khi nhà xe đang xem không thu phí: mẫu lưu lại dùng được cho nhà xe có thu
    columns: cols.filter((k) => k.startsWith("c_service_") || catalog.some((c) => c.key === k)),
    leftSign: "ĐẠI DIỆN NHÀ XE",
    rightSign: "ĐẠI DIỆN CÔNG TY GHA",
    payColumns: ["c_freight", "c_pass_through", "c_loading", "c_other", "c_service_fee"],
    v: STATEMENT_CONFIG_VERSION,
  });
}

/** Tên tệp: Bang-ke-3PL_NX01_11-2026 */
export function carrierStatementFileName(supplierCode: string, tu: string, den: string) {
  return statementFileName(supplierCode, tu, den).replace(/^Bang-ke-cuoc_/, "Bang-ke-3PL_");
}

export type StatementHAlign = "left" | "center" | "right";
export type StatementVAlign = "top" | "middle" | "bottom";
export type ResolvedColumn = StatementColumn & { title: string; w: number; h: StatementHAlign; v: StatementVAlign };

/** Căn ngang mặc định theo kiểu cột */
export const defaultHAlign = (kind: StatementColumnKind): StatementHAlign => (kind === "index" ? "center" : kind === "text" ? "left" : "right");

/** Các cột đang hiện theo đúng thứ tự trong mẫu, với tên và độ rộng người dùng đặt */
export function resolveColumns(catalog: StatementColumn[], config: Pick<StatementConfig, "columns" | "labels" | "widths"> & Partial<Pick<StatementConfig, "align" | "valign">>): ResolvedColumn[] {
  const byKey = new Map(catalog.map((c) => [c.key, c]));
  const seen = new Set<string>();
  const out: ResolvedColumn[] = [];
  for (const k of config.columns) {
    const c = byKey.get(k);
    if (!c || seen.has(k)) continue;
    seen.add(k);
    out.push({
      ...c,
      title: config.labels[k]?.trim() || c.label,
      w: config.widths[k] ?? c.width,
      h: config.align?.[k] ?? defaultHAlign(c.kind),
      v: config.valign?.[k] ?? "middle",
    });
  }
  return out;
}

/** Cột được cộng ở dòng Tổng cộng */
export const isSummed = (c: Pick<StatementColumn, "kind">) => c.kind === "money" || c.kind === "number";

/** Cột có số tổng ở dòng TỔNG CỘNG (người dùng bỏ được từng cột) */
export const sumsInTable = (c: Pick<StatementColumn, "kind" | "key">, noSum: string[] = []) => isSummed(c) && !noSum.includes(c.key);

export function statementTotals(cols: StatementColumn[], rows: StatementRow[], noSum: string[] = []): Record<string, number> {
  const t: Record<string, number> = {};
  for (const c of cols) {
    if (!sumsInTable(c, noSum)) continue;
    t[c.key] = rows.reduce((a, r) => a + (typeof r.cells[c.key] === "number" ? (r.cells[c.key] as number) : 0), 0);
  }
  return t;
}

/** Cột chọn được cho phần Tổng tiền thanh toán: các cột tiền (không gồm đơn giá) */
export const isPayable = (c: Pick<StatementColumn, "kind">) => c.kind === "money";

/**
 * Phần "Tổng tiền thanh toán": từng khoản người dùng chọn (khoản bằng 0 được ẩn) và tổng cộng.
 * Tổng = cộng các khoản được chọn, nên không chọn trùng (ví dụ "Tổng cộng" cùng "Phí vận chuyển").
 */
export function paymentSummary(
  catalog: StatementColumn[],
  cfg: Pick<StatementConfig, "payColumns" | "labels">,
  rows: StatementRow[],
): { lines: { key: string; label: string; amount: number }[]; total: number } {
  const byKey = new Map(catalog.map((c) => [c.key, c]));
  const all = [...new Set(cfg.payColumns)]
    .map((k) => byKey.get(k))
    .filter((c): c is StatementColumn => Boolean(c && isPayable(c)))
    .map((c) => ({
      key: c.key,
      label: cfg.labels[c.key]?.trim() || c.label,
      amount: rows.reduce((a, r) => a + (typeof r.cells[c.key] === "number" ? (r.cells[c.key] as number) : 0), 0),
    }));
  const total = all.reduce((a, l) => a + l.amount, 0);
  const nonZero = all.filter((l) => l.amount !== 0);
  return { lines: nonZero.length ? nonZero : all, total };
}

const pad = (n: number) => String(n).padStart(2, "0");
const dmy = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`;

/** "BẢNG KÊ CƯỚC PHÍ VẬN CHUYỂN 11-2026" và "(Từ ngày 01/11/2026 đến ngày 30/11/2026)" */
export function statementHeading(title: string, tu: string, den: string) {
  const m1 = `${tu.slice(5, 7)}-${tu.slice(0, 4)}`;
  const m2 = `${den.slice(5, 7)}-${den.slice(0, 4)}`;
  return {
    title: `${title.trim() || "BẢNG KÊ CƯỚC PHÍ VẬN CHUYỂN"} ${m1 === m2 ? m1 : `${m1} – ${m2}`}`,
    range: `(Từ ngày ${dmy(tu)} đến ngày ${dmy(den)})`,
  };
}

/** Ngày đầu và cuối tháng chứa ngày ymd, dịch đi `shift` tháng */
export function monthRange(ymd: string, shift = 0): { tu: string; den: string } {
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(5, 7)) - 1 + shift;
  const first = new Date(Date.UTC(y, m, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
  const f = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return { tu: f(first), den: f(last) };
}

/** Tên tệp: Bang-ke-cuoc_KH001_11-2026 */
export function statementFileName(customerCode: string, tu: string, den: string) {
  const m1 = `${tu.slice(5, 7)}-${tu.slice(0, 4)}`;
  const m2 = `${den.slice(5, 7)}-${den.slice(0, 4)}`;
  const code = customerCode.replace(/[^\p{L}\p{N}_-]/gu, "").slice(0, 80) || "KH";
  return `Bang-ke-cuoc_${code}_${m1 === m2 ? m1 : `${tu}_${den}`}`;
}

/** Hiển thị một ô: số có dấu phẩy ngăn cách hàng nghìn, % dầu kèm ký hiệu % */
export function formatStatementCell(kind: StatementColumnKind, v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "string") return v;
  if (kind === "percent") return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(v)}%`;
  if (kind === "money" || kind === "price") return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(v);
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(v);
}

const DIGITS = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];
const UNITS = ["", " nghìn", " triệu", " tỷ", " nghìn tỷ", " triệu tỷ"];

/** Đọc một nhóm 3 chữ số; `full` = phải đọc đủ "không trăm ... linh" vì có nhóm lớn hơn đứng trước */
function readTriple(n: number, full: boolean): string {
  const h = Math.floor(n / 100);
  const t = Math.floor((n % 100) / 10);
  const u = n % 10;
  const parts: string[] = [];
  if (h > 0 || full) parts.push(`${DIGITS[h]} trăm`);
  if (t === 0) {
    if (u > 0 && (h > 0 || full)) parts.push("linh");
  } else if (t === 1) parts.push("mười");
  else parts.push(`${DIGITS[t]} mươi`);
  if (u > 0) {
    if (u === 1 && t > 1) parts.push("mốt");
    else if (u === 5 && t > 0) parts.push("lăm");
    else if (u === 4 && t > 1) parts.push("tư");
    else parts.push(DIGITS[u]);
  }
  return parts.join(" ");
}

/** 1,250,000 → "Một triệu hai trăm năm mươi nghìn đồng" (làm tròn đến đồng) */
export function vndInWords(amount: number): string {
  let n = Math.round(Math.abs(amount));
  if (!Number.isFinite(n)) return "";
  if (n === 0) return "Không đồng";
  const groups: number[] = [];
  while (n > 0) {
    groups.push(n % 1000);
    n = Math.floor(n / 1000);
  }
  const words: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (g === 0) continue;
    words.push(readTriple(g, i < groups.length - 1) + (UNITS[i] ?? ""));
  }
  const s = `${amount < 0 ? "âm " : ""}${words.join(" ")} đồng`.replace(/\s+/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Các cột "từng loại phí" (fee_<id>) có số tiền khác 0 ở ít nhất một chuyến */
export function feeKeysWithData(catalog: StatementColumn[], rows: { cells: Record<string, unknown> }[]): string[] {
  return catalog.filter((c) => c.key.startsWith("fee_") && !c.inFreight && rows.some((r) => Number(r.cells[c.key] ?? 0) !== 0)).map((c) => c.key);
}

/**
 * Cột "Lý do" của Cước vận chuyển: ghi rõ từng khoản phụ thu đã cộng vào cước, ví dụ
 * "Phụ thu SP-ITC 260,000 VNĐ + Phụ thu hạ rỗng xa + BOT 400,000 VNĐ".
 * Phụ thu vé lấy tên cảng ở điểm nhận ("CẢNG SP-ITC" → "Phụ thu SP-ITC").
 */
export function freightReason(cells: StatementRow["cells"], catalog: StatementColumn[]): string | null {
  const money = (n: number) => `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(n)} VNĐ`;
  const parts: string[] = [];
  const sur = Number(cells.surcharge_amount ?? 0);
  if (sur) parts.push(`Phụ phí ${money(sur)}`);
  const port = String(cells.pickup_name ?? "")
    .split(",")[0]
    .trim()
    .replace(/^c[ảa]ng\s+/i, "")
    .trim();
  for (const c of catalog) {
    if (!c.inFreight) continue;
    const v = Number(cells[c.key] ?? 0);
    if (!v) continue;
    const isTicket = /^phụ thu vé/i.test(c.label);
    const name = isTicket && port && /c[ảa]ng/i.test(String(cells.pickup_name ?? "")) ? `Phụ thu ${port}` : c.label.replace(/\s*\([^)]*\)\s*$/, "").trim();
    parts.push(`${name} ${money(v)}`);
  }
  return parts.join(" + ") || null;
}
