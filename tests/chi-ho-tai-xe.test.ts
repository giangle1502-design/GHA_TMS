import { describe, expect, it } from "vitest";
import { chiHoError, chiHoListMatch, chiHoListState, chiHoMismatch } from "@/lib/chi-ho";

const line = (cat: string) => ({ cat });
const cats = ["nang-ha", "cuoc"];

describe("cảnh báo chi hộ trên app tài xế", () => {
  it("chuyến có tick chi hộ: không cảnh báo", () => {
    const chiHo = { required: true, categoryIds: cats, otherCodes: [] };
    expect(chiHoMismatch([line("nang-ha")], chiHo)).toBe(false);
    expect(chiHoError([line("nang-ha")], chiHo, false, "SNOV-1")).toBeNull();
  });
  it("chuyến không tick chi hộ mà nhập loại chi hộ: chặn tới khi xác nhận, gợi ý mã đúng", () => {
    const chiHo = { required: false, categoryIds: cats, otherCodes: ["SNOV-2"] };
    expect(chiHoMismatch([line("dau"), line("cuoc")], chiHo)).toBe(true);
    expect(chiHoError([line("cuoc")], chiHo, false, "SNOV-1")).toContain("SNOV-2");
    expect(chiHoError([line("cuoc")], chiHo, true, "SNOV-1")).toBeNull();
  });
  it("loại thường hoặc CSDL chưa nâng cấp: không cảnh báo", () => {
    expect(chiHoMismatch([line("dau")], { required: false, categoryIds: cats, otherCodes: [] })).toBe(false);
    expect(chiHoMismatch([line("cuoc")], null)).toBe(false);
  });
});

describe("Tab Cont chờ nhập phí chi hộ (9064)", () => {
  const base = { shipment_id: "a", shipment_code: "SDEC-0012", container_no: "CSQU3054383", driver_amount: 0, office_amount: 0, sheet_count: 0, container: null };
  it("chưa có khoản chi hộ nào là chưa nhập", () => {
    expect(chiHoListState(base, false)).toBe("missing");
  });
  it("tài xế nhập, văn phòng ghi, hoặc có phí hạ rỗng / cược là đã nhập", () => {
    expect(chiHoListState({ ...base, driver_amount: "500000" }, false)).toBe("entered");
    expect(chiHoListState({ ...base, office_amount: 300000 }, false)).toBe("entered");
    expect(chiHoListState({ ...base, container: { empty_amount: null, deposit_amount: "1000000" } }, false)).toBe("entered");
  });
  it("chế độ chụp phiếu: đã gửi ảnh mà văn phòng chưa ghi", () => {
    expect(chiHoListState({ ...base, sheet_count: 2 }, true)).toBe("sheet");
    expect(chiHoListState({ ...base, sheet_count: 2 }, false)).toBe("missing");
  });
  it("tìm theo số cont có khoảng trắng, vài số cuối, hoặc mã chuyến", () => {
    expect(chiHoListMatch(base, "csqu 305438-3")).toBe(true);
    expect(chiHoListMatch(base, "3054383")).toBe(true);
    expect(chiHoListMatch(base, "sdec0012")).toBe(true);
    expect(chiHoListMatch(base, "TGHU")).toBe(false);
    expect(chiHoListMatch({ ...base, container_no: null }, "")).toBe(true);
  });
});
