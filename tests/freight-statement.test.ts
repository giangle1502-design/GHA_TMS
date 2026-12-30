import { describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
vi.mock("server-only", () => ({}));
import { buildStatementWorkbook } from "@/lib/freight-statement-excel";
import {
  BASE_STATEMENT_COLUMNS,
  defaultStatementConfig,
  formatStatementCell,
  invoiceText,
  monthRange,
  parseStatementConfig,
  statementRouteLabel,
  resolveColumns,
  statementCustomerIds,
  statementHeading,
  statementTotals,
  vndInWords,
} from "@/lib/freight-statement";

describe("vndInWords", () => {
  it("đọc số tiền tiếng Việt", () => {
    expect(vndInWords(0)).toBe("Không đồng");
    expect(vndInWords(15)).toBe("Mười lăm đồng");
    expect(vndInWords(21)).toBe("Hai mươi mốt đồng");
    expect(vndInWords(105)).toBe("Một trăm linh năm đồng");
    expect(vndInWords(1_250_000)).toBe("Một triệu hai trăm năm mươi nghìn đồng");
    expect(vndInWords(1_000_005)).toBe("Một triệu không trăm linh năm đồng");
    expect(vndInWords(34_514_000)).toBe("Ba mươi tư triệu năm trăm mười bốn nghìn đồng");
    expect(vndInWords(2_000_000_000)).toBe("Hai tỷ đồng");
  });
});

describe("bảng kê", () => {
  it("tiêu đề theo tháng và khoảng ngày", () => {
    expect(statementHeading("BẢNG KÊ CƯỚC PHÍ VẬN CHUYỂN", "2026-11-01", "2026-11-30")).toEqual({
      title: "BẢNG KÊ CƯỚC PHÍ VẬN CHUYỂN 11-2026",
      range: "(Từ ngày 01/11/2026 đến ngày 30/11/2026)",
    });
    expect(statementHeading("", "2026-10-26", "2026-11-25").title).toBe("BẢNG KÊ CƯỚC PHÍ VẬN CHUYỂN 10-2026 – 11-2026");
  });
  it("khoảng tháng", () => {
    expect(monthRange("2026-02-10")).toEqual({ tu: "2026-02-01", den: "2026-02-28" });
    expect(monthRange("2026-01-10", -1)).toEqual({ tu: "2025-12-01", den: "2025-12-31" });
  });
  it("cột theo mẫu, đổi tên, bỏ cột không còn, cộng tổng", () => {
    const catalog = [...BASE_STATEMENT_COLUMNS, { key: "cf_so_cont", label: "Số cont", kind: "text" as const, group: "x", width: 14 }];
    const def = defaultStatementConfig(catalog);
    expect(def.columns.slice(0, 3)).toEqual(["stt", "pickup_at", "cf_so_cont"]);
    const cols = resolveColumns(catalog, { columns: ["stt", "khong_co", "quantity", "amount_due", "quantity"], labels: { amount_due: "Thành tiền" }, widths: { stt: 5 } });
    expect(cols.map((c) => c.title)).toEqual(["STT", "SL tính cước", "Thành tiền"]);
    expect(cols[0].w).toBe(5);
    const t = statementTotals(cols, [
      { id: "a", cells: { stt: 1, quantity: 2, amount_due: 1_000_000 } },
      { id: "b", cells: { stt: 2, quantity: 1, amount_due: null } },
    ]);
    expect(t).toEqual({ quantity: 3, amount_due: 1_000_000 });
  });
  it("tổng thanh toán theo khoản chọn, bỏ cộng tổng từng cột", async () => {
    const { paymentSummary } = await import("@/lib/freight-statement");
    const rows = [
      { id: "a", cells: { transport_fee: 1000, pass_through_fee: 200, loading_fee: 0, quantity: 1 } },
      { id: "b", cells: { transport_fee: 500, pass_through_fee: 0, loading_fee: 0, quantity: 2 } },
    ];
    const p = paymentSummary(BASE_STATEMENT_COLUMNS, { payColumns: ["transport_fee", "pass_through_fee", "loading_fee", "quantity"], labels: { transport_fee: "Cước vận chuyển" } }, rows);
    expect(p.lines).toEqual([
      { key: "transport_fee", label: "Cước vận chuyển", amount: 1500 },
      { key: "pass_through_fee", label: "Phí chi hộ", amount: 200 },
    ]);
    expect(p.total).toBe(1700);
    const cols = resolveColumns(BASE_STATEMENT_COLUMNS, { columns: ["quantity", "transport_fee"], labels: {}, widths: {} });
    expect(statementTotals(cols, rows, ["quantity"])).toEqual({ transport_fee: 1500 });
  });
  it("định dạng số: dấu phẩy hàng nghìn", () => {
    expect(formatStatementCell("money", 3500000)).toBe("3,500,000");
    expect(formatStatementCell("percent", 39.5)).toBe("39.5%");
    expect(formatStatementCell("text", null)).toBe("");
  });
});

describe("Excel bảng kê", () => {
  it("đầu trang 3 khối, bảng, tổng, bằng chữ, chữ ký", async () => {
    const catalog = BASE_STATEMENT_COLUMNS;
    const cfg = defaultStatementConfig(catalog);
    const cols = resolveColumns(catalog, cfg);
    const rows = [
      { cells: { stt: 1, pickup_at: "01/11/2026", route_label: "Cát Lái → Bình Dương", plate_number: "61K31295", quantity: 1, unit_price: 2_000_000, fuel_support_rate: 39, transport_fee: 2_780_000, pass_through_fee: 500_000, declaration_fee: 0, loading_fee: 0, amount_due: 3_280_000, notes: null } },
      { cells: { stt: 2, pickup_at: "02/11/2026", route_label: "Cát Lái → Đồng Nai", plate_number: "51C12345", quantity: 2, unit_price: 1_500_000, fuel_support_rate: 39, transport_fee: 4_170_000, pass_through_fee: 0, declaration_fee: 300_000, loading_fee: 0, amount_due: 4_470_000, notes: "Ghi chú" } },
    ];
    const buf = await buildStatementWorkbook(cfg, { name: "Công ty ABC", tax_code: "0301234567", billing_address: "1 Lê Lợi, Q1" }, "2026-11-01", "2026-11-30", cols, rows, catalog);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as ArrayBuffer);
    const ws = wb.worksheets[0];
    const texts: string[] = [];
    ws.eachRow((r) => r.eachCell((c) => texts.push(String(c.value))));
    expect(ws.getCell(1, 1).value).toBe("CÔNG TY ABC");
    expect(texts).toContain("BẢNG KÊ CƯỚC PHÍ VẬN CHUYỂN 11-2026");
    expect(texts).toContain("(Từ ngày 01/11/2026 đến ngày 30/11/2026)");
    expect(texts).toContain("CÔNG TY TNHH GHA LOGISTICS & SERVICE");
    expect(texts).toContain("Mã số thuế: 3703489735");
    expect(texts).toContain("TỔNG CỘNG");
    expect(texts).toContain("7750000");
    expect(texts.some((t) => t === "Bằng chữ: Bảy triệu bảy trăm năm mươi nghìn đồng.")).toBe(true);
    expect(texts).toContain("ĐẠI DIỆN KHÁCH HÀNG");
    expect(texts).toContain("   - Phí vận chuyển: 6,950,000 đồng");
    expect(texts).toContain("   - Phí chi hộ: 500,000 đồng");
    expect(texts).not.toContain("   - Phí bốc xếp: 0 đồng");
    expect(texts).toContain("Tổng số tiền thanh toán: 7,750,000 đồng");
    // Tiêu đề cột nền đen chữ trắng
    const head = ws.getRow(5).getCell(1);
    expect(head.value).toBe("STT");
    expect((head.fill as { fgColor: { argb: string } }).fgColor.argb).toBe("FF000000");
    expect(ws.pageSetup.orientation).toBe("landscape");
  });
});

describe("bảng kê: tuyến có điểm hạ rỗng và thông tin xuất hóa đơn", () => {
  it("cont lấy từ cảng nối Điểm nhận → Điểm giao → Điểm hạ rỗng", () => {
    expect(statementRouteLabel({ route_label: "Cát Lái → VAP", empty_return_name: "Depot Phước Long" })).toBe("Cát Lái → VAP → Depot Phước Long");
    expect(statementRouteLabel({ route_label: null, pickup_name: "Kho A", delivery_name: "Kho B", empty_return_name: null })).toBe("Kho A → Kho B");
    // Mã giao hàng (SQL 9070, 9071)
    expect(statementRouteLabel({ route_label: null, pickup_name: "Cát Lái", delivery_name: "Kho VAP", delivery_code: "VAP-01", empty_return_name: "Depot" })).toBe("Cát Lái → Kho VAP (VAP-01) → Depot");
    expect(statementRouteLabel({ route_label: "Cát Lái → Kho VAP (VAP-01)", delivery_code: "VAP-01", empty_return_name: "Depot" })).toBe("Cát Lái → Kho VAP (VAP-01) → Depot");
  });
  it("thông tin xuất hóa đơn giống app QLVT", () => {
    expect(invoiceText("Cảng Cát Lái", "KCN Bàu Bàng")).toBe("Cước vận chuyển hạt nhựa từ Cảng Cát Lái đến KCN Bàu Bàng");
    expect(invoiceText("", "KCN Bàu Bàng")).toBe("Cước vận chuyển hạt nhựa đến KCN Bàu Bàng");
    expect(invoiceText(null, " ")).toBe("");
  });
  it("mẫu cũ tự thêm 2 cột mới sau Tuyến đường, mẫu mới giữ nguyên", () => {
    const old = parseStatementConfig({ columns: ["stt", "route_label", "plate_number"] }, BASE_STATEMENT_COLUMNS);
    expect(old.columns).toEqual(["stt", "container_no", "route_label", "empty_return_name", "invoice_info", "plate_number", "trip_count", "goods_tons", "goods_detail", "invoice_refs"]);
    // Bản 6 (LE 14/12): mẫu cũ hơn đều được thêm cột Số hóa đơn (invoice_refs)
    // Bản 3: SL tính cước đổi thành SL chuyến + Số lượng vận chuyển, thêm Số cont sau Ngày
    const v2 = parseStatementConfig({ columns: ["stt", "pickup_at", "route_label", "quantity", "amount_due"], v: 2 }, BASE_STATEMENT_COLUMNS);
    expect(v2.columns).toEqual(["stt", "pickup_at", "container_no", "route_label", "trip_count", "goods_tons", "goods_detail", "amount_due", "invoice_refs"]);
    const kept = parseStatementConfig({ columns: ["stt", "route_label"], v: 3 }, BASE_STATEMENT_COLUMNS);
    expect(kept.columns).toEqual(["stt", "route_label", "invoice_refs"]);
    expect(defaultStatementConfig(BASE_STATEMENT_COLUMNS).columns).toContain("invoice_info");
  });
});

describe("bảng kê 3PL", () => {
  it("mẫu mặc định chỉ có cột chi phí trả nhà xe, không lộ cước thu khách", async () => {
    const m = await import("@/lib/freight-statement");
    const cfg = m.defaultCarrierStatementConfig(m.CARRIER_BASE_COLUMNS);
    expect(cfg.columns).toContain("c_freight");
    expect(cfg.columns).toContain("c_total");
    expect(cfg.payColumns).toEqual(["c_freight", "c_pass_through", "c_loading", "c_other", "c_service_fee"]);
    expect(cfg.leftSign).toBe("ĐẠI DIỆN NHÀ XE");
    const keys = m.CARRIER_BASE_COLUMNS.map((c) => c.key);
    expect(cfg.columns).toEqual(expect.arrayContaining(["container_no", "invoice_info", "trip_count", "goods_tons"]));
    for (const k of ["unit_price", "freight_amount", "transport_fee", "amount_due", "total_revenue"]) expect(keys).not.toContain(k);
    expect(m.carrierStatementFileName("NX01", "2026-11-01", "2026-11-30")).toBe("Bang-ke-3PL_NX01_11-2026");
  });
  it("mẫu hỏng thì dùng mẫu mặc định 3PL", async () => {
    const m = await import("@/lib/freight-statement");
    expect(m.parseStatementConfig({ columns: [] }, m.CARRIER_BASE_COLUMNS, "carrier").payColumns).toContain("c_freight");
  });
});

describe("bảng kê: căn lề, ghi chú nội bộ, xe ghép", () => {
  it("căn lề mặc định theo kiểu cột, đổi được từng cột", async () => {
    const m = await import("@/lib/freight-statement");
    const cols = m.resolveColumns(m.BASE_STATEMENT_COLUMNS, { columns: ["stt", "route_label", "amount_due"], labels: {}, widths: {}, align: { amount_due: "center" }, valign: { route_label: "top" } });
    expect(cols.map((c) => [c.h, c.v])).toEqual([["center", "middle"], ["left", "top"], ["center", "middle"]]);
  });
  it("ghi chú đơn bỏ phần tự sinh khi dán từ Excel", async () => {
    const { internalOrderNote } = await import("@/lib/freight-statement-data");
    expect(internalOrderNote("Dán từ Excel · Tờ khai 1234")).toBeNull();
    expect(internalOrderNote("Giao trước 8h")).toBe("Giao trước 8h");
    expect(internalOrderNote(null)).toBeNull();
  });
  it("xe ghép: SL chuyến = 1, số lượng vận chuyển cộng lại", async () => {
    const { mergeStatementGroups } = await import("@/lib/load-group");
    const m = await import("@/lib/freight-statement");
    const rows = [
      { id: "a", cells: { stt: 1, trip_count: 1, goods_tons: 5500, goods_detail: "Số lượng tổng: 5,500 KG\n37MK10: 5,500 KG" } },
      { id: "b", cells: { stt: 2, trip_count: 1, goods_tons: 10000, goods_detail: "Số lượng tổng: 10,000 KG\nHHM5502: 10,000 KG" } },
    ];
    const src = [
      { id: "a", load_group_id: "g", pricing_unit: "trip" },
      { id: "b", load_group_id: "g", pricing_unit: "trip" },
    ];
    const out = mergeStatementGroups(rows, src, m.BASE_STATEMENT_COLUMNS);
    expect(out).toHaveLength(1);
    expect(out[0].cells.trip_count).toBe(1);
    expect(out[0].cells.goods_tons).toBe(15500);
    expect(out[0].cells.goods_detail).toBe("Số lượng tổng: 15,500 KG\n37MK10: 5,500 KG\nHHM5502: 10,000 KG");
  });
});

describe("chọn nhiều khách hàng trên bảng kê", () => {
  const a = "11111111-1111-4111-8111-111111111111";
  const b = "22222222-2222-4222-8222-222222222222";
  it("đọc các id cách nhau dấu phẩy, bỏ trùng và giá trị hỏng", () => {
    expect(statementCustomerIds(`${a},${b}`)).toEqual([a, b]);
    expect(statementCustomerIds(`${a}, ${a},x`)).toEqual([a]);
    expect(statementCustomerIds("all")).toEqual([]);
    expect(statementCustomerIds("")).toEqual([]);
  });
});

describe("bảng kê 3PL: phụ thu vé cảng cộng vào cước, cột Lý do (30/12)", () => {
  const TICKET = "11111111-1111-4111-8111-111111111111";
  const FAR = "22222222-2222-4222-8222-222222222222";
  const PASS = "33333333-3333-4333-8333-333333333333";
  it("nhận ra khoản phụ thu trả nhà xe", async () => {
    const { surchargeTypeOf, surchargeTypes } = await import("@/lib/carrier-surcharge");
    const types = surchargeTypes([
      { id: FAR, name: "Phụ thu hạ rỗng xa + BOT", fee_group: { report_role: "freight" } },
      { id: TICKET, name: "Phụ thu vé (SP-ITC...)", fee_group: { report_role: "freight" } },
      { id: PASS, name: "Phí hạ", fee_group: { report_role: "pass_through" } },
    ]);
    const l = (o: object) => ({ cost_kind: "other", fee_type_id: null, description: null, amount: 260000, ...o });
    expect(types.ticket).toBe(TICKET);
    expect(surchargeTypeOf(l({ fee_type_id: FAR }), types)).toBe(FAR);
    expect(surchargeTypeOf(l({ fee_type_id: PASS }), types)).toBeNull();
    expect(surchargeTypeOf(l({ description: "Vé VICT" }), types)).toBe(TICKET);
    expect(surchargeTypeOf(l({ description: "Chi phí khác 3PL" }), types, { [TICKET]: 260000 })).toBe(TICKET);
    expect(surchargeTypeOf(l({ description: "Phí gửi xe" }), types, { [TICKET]: 260000 })).toBeNull();
    expect(surchargeTypeOf(l({ description: "Chi phí khác 3PL", amount: 300000 }), types, { [TICKET]: 260000 })).toBeNull();
    expect(surchargeTypeOf(l({ cost_kind: "freight", description: "Cước SP-ITC" }), types, { [TICKET]: 260000 })).toBeNull();
  });
  it("mẫu 3PL cũ tự thêm Lý do sau Cước vận chuyển và bỏ cột phụ thu riêng; Lý do ghi tên cảng", async () => {
    const m = await import("@/lib/freight-statement");
    const catalog = [...m.CARRIER_BASE_COLUMNS, { key: `fee_${TICKET}`, label: "Phụ thu vé (SP-ITC...)", kind: "money" as const, group: "", width: 13, inFreight: true }];
    const cfg = m.parseStatementConfig({ columns: ["stt", "c_freight", `fee_${TICKET}`, "c_total"], payColumns: ["c_freight", `fee_${TICKET}`], v: 6 }, catalog, "carrier");
    expect(cfg.columns).toEqual(["stt", "c_freight", "freight_reason", "c_service_pct", "c_service_fee", "c_total"]);
    expect(cfg.payColumns).toEqual(["c_freight", "c_service_fee"]);
    expect(m.defaultCarrierStatementConfig(catalog).columns).toContain("freight_reason");
    expect(m.freightReason({ pickup_name: "CẢNG VICT", [`fee_${TICKET}`]: 500000 }, catalog)).toBe("Phụ thu VICT 500,000 VNĐ");
  });

  it("bảng kê 3PL: mẫu cũ tự thêm phí dịch vụ và trừ vào Tổng tiền thanh toán", async () => {
    const m = await import("@/lib/freight-statement");
    const cfg = m.parseStatementConfig({ columns: ["stt", "c_freight", "c_pass_through", "c_total", "notes"], payColumns: ["c_freight", "c_pass_through"], v: 7 }, m.CARRIER_BASE_COLUMNS, "carrier");
    expect(cfg.columns).toEqual(["stt", "c_freight", "c_pass_through", "c_service_pct", "c_service_fee", "c_total", "notes"]);
    const rows = [{ id: "a", cells: { c_freight: 3_100_000, c_pass_through: 1_782_000, c_service_pct: 8, c_service_fee: -248_000, c_total: 4_634_000 } }];
    expect(m.paymentSummary(m.CARRIER_BASE_COLUMNS, cfg, rows).total).toBe(4_634_000);
    // Thanh toán đã chọn cột Tổng cộng (đã trừ phí) thì không trừ lần nữa
    expect(m.parseStatementConfig({ columns: ["c_total"], payColumns: ["c_total"], v: 7 }, m.CARRIER_BASE_COLUMNS, "carrier").payColumns).toEqual(["c_total"]);
    // Mẫu bảng kê khách không đổi; nhà xe không thu phí thì cột tự ẩn
    expect(m.parseStatementConfig({ columns: ["stt", "freight_total"], v: 7 }, m.BASE_STATEMENT_COLUMNS).columns).toEqual(["stt", "freight_total"]);
    const noFee = m.CARRIER_BASE_COLUMNS.filter((c) => !c.key.startsWith("c_service_"));
    expect(m.resolveColumns(noFee, m.defaultCarrierStatementConfig(noFee)).some((c) => c.key.startsWith("c_service_"))).toBe(false);
    expect(m.defaultCarrierStatementConfig(noFee).columns).toContain("c_service_fee");
  });
});
