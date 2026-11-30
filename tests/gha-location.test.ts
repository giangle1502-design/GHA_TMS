import { describe, expect, it } from "vitest";
import { isGhaStockPlace } from "@/lib/inventory/gha-location";

describe("isGhaStockPlace", () => {
  it("nhận bãi / kho GHA", () => {
    for (const n of ["Bãi xe GHA", "BÃI XE GHA - Tân Uyên", "Kho GHA", "GHA1", "gha 2", "Bãi GHA (KCN)"]) expect(isGhaStockPlace(n)).toBe(true);
  });
  it("không nhầm tên khác", () => {
    for (const n of ["Cảng Cát Lái", "Kho Nghĩa", "Ghana Trading", "SGHA", null, ""]) expect(isGhaStockPlace(n)).toBe(false);
  });
});
