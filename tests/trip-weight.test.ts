import { describe, expect, it } from "vitest";
import { linesTons, missingWeightReason } from "@/lib/trip-weight";

const line = (quantity: string | number | null, unit: string | null, more = {}) => ({ item_code: "PB150G2M", quantity, unit, ...more });

describe("Trọng tải của chuyến", () => {
  it("cộng theo ĐVT", () => {
    expect(linesTons([line("26,000", "KG"), line(10, "Bao", { kg_per_unit: 25 }), line(2, "Tấn")])).toBe(28.25);
    expect(linesTons([line(5, "Bao", { weight_kg: 100 })])).toBe(0.1);
  });
  it("nói đúng vì sao thiếu", () => {
    expect(missingWeightReason([])).toBe("chưa nhập hàng hóa");
    expect(missingWeightReason([{ item_code: "", item_name: "", quantity: "", unit: "KG" }])).toBe("chưa nhập hàng hóa");
    expect(missingWeightReason([line("", "KG")])).toBe("chưa nhập Số lượng");
    expect(missingWeightReason([line(0, "KG", { weight_kg: 0 })])).toBe("chưa nhập Số lượng");
    expect(missingWeightReason([line(3, "Cái")])).toContain("Quy đổi");
    expect(missingWeightReason([line(1, "KG"), line("", "KG")])).toBeNull();
  });
});
