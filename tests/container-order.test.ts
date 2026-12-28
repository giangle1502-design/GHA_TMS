import { describe, expect, it } from "vitest";
import { containerDistance, fixOcrOrderText, parseContainerOrder, withoutToken } from "@/lib/container-order";
import { isValidContainerNo } from "@/lib/container-no";

describe("dán lệnh lấy cont", () => {
  it("hai mẫu LE gửi", () => {
    expect(parseContainerOrder("7D9A21\tCXDU2283488")).toEqual({ order: "7D9A21", conts: ["CXDU2283488"] });
    expect(parseContainerOrder("ITC26121896380-002\nSEKU5498688")).toEqual({ order: "ITC26121896380-002", conts: ["SEKU5498688"] });
    expect(isValidContainerNo("CXDU2283488")).toBe(true);
    expect(isValidContainerNo("SEKU5498688")).toBe(true);
  });
  it("đảo thứ tự, có nhãn, số cont có dấu cách", () => {
    expect(parseContainerOrder("seku 549868-8 | itc26121896380-002")).toEqual({ order: "ITC26121896380-002", conts: ["SEKU5498688"] });
    expect(parseContainerOrder("Lệnh: 7D9A21  Số cont: CXDU2283488")).toEqual({ order: "7D9A21", conts: ["CXDU2283488"] });
    expect(parseContainerOrder("Lệnh 7D9A21 cont CXDU2283488")).toEqual({ order: "7D9A21", conts: ["CXDU2283488"] });
  });
  it("chỉ lệnh, chỉ cont, trống, hai cont", () => {
    expect(parseContainerOrder(" 7d9a21 ")).toEqual({ order: "7D9A21", conts: [] });
    expect(parseContainerOrder("CXDU2283488")).toEqual({ order: null, conts: ["CXDU2283488"] });
    expect(parseContainerOrder(" \n")).toEqual({ order: null, conts: [] });
    expect(parseContainerOrder("7D9A21 CXDU2283488\n7D9A22 SEKU5498688").conts).toHaveLength(2);
  });
  it("bỏ mã chuyến dán kèm", () => {
    expect(withoutToken("S2612-0012 7D9A21", "S2612-0012")).toBe("7D9A21");
    expect(withoutToken("S2612-0012", "S2612-0012")).toBeNull();
  });
  it("sửa chữ đọc nhầm từ ảnh", () => {
    expect(fixOcrOrderText("7D9A21 CXDU22B34B8\n- \nITC26121896380-002 5EKU549868B")).toBe("7D9A21 CXDU2283488\nITC26121896380-002 SEKU5498688");
    // Đọc thật từ hình LE gửi: số 5 thành "S5"
    expect(fixOcrOrderText("ITC26121896380-002 SEKUS5498688")).toBe("ITC26121896380-002 SEKU5498688");
    // Đổi xong vẫn sai chữ số kiểm tra thì giữ nguyên, không đoán
    expect(fixOcrOrderText("8K2B11 CXDU22B34B9")).toBe("8K2B11 CXDU22B34B9");
  });
  it("số cont gần giống", () => {
    expect(containerDistance("CXDU2283488", "CXDU2283488")).toBe(0);
    expect(containerDistance("CXDU2283488", "CXDU2283489")).toBe(1);
    expect(containerDistance("CXDU2283488", "CXDU2238488")).toBe(1);
    expect(containerDistance("CXDU2283488", "CXDU228348")).toBe(1);
    expect(containerDistance("CXDU2283488", "SEKU5498688")).toBeGreaterThan(2);
  });
});
