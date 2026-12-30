import { describe, expect, it } from "vitest";
import { summarizeByCarrier } from "@/lib/finance/carrier-summary";
import { rcAllRefs, rcLock, rcText, rcValue, type RcRow } from "@/lib/finance/revenue-cost-types";

const row = (p: Partial<RcRow> = {}): RcRow => ({
  id: "a",
  ids: ["a"],
  code: "SHD-1",
  orderCode: "DH-1",
  pickupAt: "2026-11-20T01:00:00Z",
  status: "closed",
  customer: "VAP",
  route: "A → B", delivery: "", deliveryId: null,
  plate: "61H",
  containerNo: "TGHU1234567",
  emptyReturn: "",
  driver: "",
  carrier: "",
  carrierId: null,
  is3pl: false,
  billed: false,
  cancelled: false,
  quantity: 1,
  pricingUnit: "trip",
  unitPrice: 2_200_000,
  fuelRate: null,
  fuelAmount: 0,
  transportTotal: 2_200_000,
  revenue: 2_200_000,
  passThrough: 0,
  passFlag: false,
  passUnpaid: 0,
  priceLock: "",
  fees: { f1: { amount: 150_000, ref: "" } },
  feeLock: "",
  invoiceNo: "",
  invoiceLock: "",
  c3Invoice: "",
  c3PassRef: "",
  c3HasPayable: false,
  c3: { price: null, fuel: null, freight: 0, pass: 0, other: 0, loading: 0, serviceFee: 0, serviceBase: 0, servicePct: null, serviceManual: false, lock: {} },
  c3PassBy: {},
  passDiff: "",
  passDiffAmount: 0,
  expApproved: 0,
  expPending: 0,
  cost: 0,
  profit: 2_200_000,
  hasRevenue: true,
  hasCost: false,
  state: "Thiếu chi phí",
  ...p,
});

describe("Nhập doanh thu và chi phí", () => {
  it("đọc giá trị ô nhập", () => {
    const r = row();
    expect(rcValue(r, "price")).toBe(2_200_000);
    expect(rcValue(r, "fuel")).toBeNull();
    expect(rcValue(r, "fee:f1")).toBe(150_000);
    expect(rcValue(r, "fee:khac")).toBeNull();
    expect(rcValue(r, "c3pass")).toBeNull();
  });
  it("khóa ô: xe nội bộ không có cước 3PL, đã lập công nợ, nhiều dòng phí", () => {
    expect(rcLock(row(), "c3price")).toMatch(/nội bộ/);
    expect(rcLock(row({ is3pl: true }), "c3price")).toBe("");
    expect(rcLock(row({ priceLock: "Đã lập công nợ" }), "price")).toMatch(/công nợ/);
    expect(rcLock(row({ fees: { f1: { amount: 1, ref: "", lock: "Nhiều dòng" } } }), "fee:f1")).toBe("Nhiều dòng");
    expect(rcLock(row({ feeLock: "Chuyến đã hủy" }), "fee:f2")).toBe("Chuyến đã hủy");
    expect(rcLock(row(), "feeref:f1")).toBe("");
    // Số HĐ nhập được cả khi chưa có phí (tạo dòng 0 đ) và khi đã lập công nợ (nếu đã có phí)
    expect(rcLock(row(), "feeref:f2")).toBe("");
    expect(rcLock(row({ feeLock: "Đã lập công nợ", billed: true }), "feeref:f1")).toBe("");
    expect(rcLock(row({ feeLock: "Đã lập công nợ", billed: true }), "feeref:f2")).toMatch(/chưa có phí/);
    expect(rcLock(row({ cancelled: true, feeLock: "Chuyến đã hủy" }), "feeref:f1")).toMatch(/hủy/);
  });
  it("số cont, điểm hạ rỗng: ô chữ, khóa khi hủy hoặc xe ghép nhiều cont", () => {
    expect(rcText(row({ containerNo: "ABCU1234567" }), "cont")).toBe("ABCU1234567");
    expect(rcText(row({ emptyReturn: "TP-MT DEPOT" }), "emptyret")).toBe("TP-MT DEPOT");
    expect(rcLock(row(), "emptyret")).toBe("");
    expect(rcLock(row({ containerNo: "A1, B2" }), "cont")).toMatch(/nhiều cont/);
    expect(rcLock(row({ cancelled: true }), "cont")).toMatch(/hủy/);
  });
  it("số HĐ 3PL: nhà xe cần có công nợ, chi hộ cần có dòng chi hộ", () => {
    expect(rcLock(row(), "c3inv")).toMatch(/nội bộ/);
    expect(rcLock(row({ is3pl: true }), "c3inv")).toMatch(/Cước trả 3PL trước/);
    expect(rcLock(row({ is3pl: true, c3HasPayable: true, c3Invoice: "123" }), "c3inv")).toBe("");
    expect(rcText(row({ c3Invoice: "123" }), "c3inv")).toBe("123");
    expect(rcLock(row({ is3pl: true }), "c3passref")).toMatch(/Chi hộ trả 3PL trước/);
  });
  it("số hóa đơn: đọc từng phí và gộp", () => {
    const r = row({ fees: { f1: { amount: 1, ref: "0001, 0002" }, f2: { amount: 2, ref: "0002" }, f3: { amount: 3, ref: "" } } });
    expect(rcText(r, "feeref:f1")).toBe("0001, 0002");
    expect(rcValue(r, "feeref:f1")).toBeNull();
    expect(rcAllRefs(r)).toBe("0001, 0002");
    const r2 = row({ invoiceNo: "0009", fees: { f1: { amount: 1, ref: "0001" } } });
    expect(rcText(r2, "invoice")).toBe("0009");
    expect(rcLock(r2, "invoice")).toBe("");
    expect(rcAllRefs(r2)).toBe("0009, 0001");
  });
});

describe("Xe thuê ngoài 3PL: tổng hợp theo nhà xe từ bảng Nhập doanh thu và chi phí", () => {
  it("gộp theo nhà xe, bỏ xe nội bộ và chuyến hủy, tính đã trả / còn nợ", () => {
    const c3 = (freight: number, pass: number, other = 0, loading = 0) => ({ price: null, fuel: null, freight, pass, other, loading, serviceFee: 0, serviceBase: 0, servicePct: null, serviceManual: false, lock: {} });
    const rows = [
      row({ id: "a", ids: ["a", "a2"], is3pl: true, carrierId: "n1", carrier: "Nhà xe 1", revenue: 5_000_000, profit: 1_000_000, c3: c3(3_000_000, 500_000, 0, 200_000) }),
      row({ id: "b", ids: ["b"], is3pl: true, carrierId: "n1", carrier: "Nhà xe 1", revenue: 2_000_000, profit: 2_000_000, passDiff: "lệch", c3: c3(0, 0) }),
      row({ id: "c", ids: ["c"], is3pl: false, revenue: 9_000_000, c3: c3(0, 0) }),
      row({ id: "d", ids: ["d"], is3pl: true, cancelled: true, carrierId: "n1", carrier: "Nhà xe 1", c3: c3(1_000_000, 0) }),
    ];
    const [s, ...rest] = summarizeByCarrier(rows, { a2: { amount: 3_500_000, paid: 1_000_000 } });
    expect(rest).toHaveLength(0);
    expect(s).toMatchObject({ id: "n1", trips: 2, revenue: 7_000_000, freight: 3_000_000, pass: 500_000, loading: 200_000, payable: 3_500_000, paid: 1_000_000, remaining: 2_500_000, noFreight: 1, passDiff: 1, profit: 3_000_000 });
  });
  it("phí dịch vụ 3PL trừ vào phải trả nhà xe", () => {
    const c3 = { price: null, fuel: null, freight: 3_100_000, pass: 1_782_000, other: 0, loading: 0, serviceFee: 248_000, serviceBase: 3_100_000, servicePct: 8, serviceManual: false, lock: {} };
    const [s] = summarizeByCarrier([row({ is3pl: true, carrierId: "n1", carrier: "Thế Bùi", c3 })], {});
    expect(s).toMatchObject({ serviceFee: 248_000, payable: 4_634_000, remaining: 4_634_000 });
  });
});
