import { describe, expect, it } from "vitest";
import { chiHoError, chiHoMismatch } from "@/lib/chi-ho";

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
