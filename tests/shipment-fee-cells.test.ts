import { describe, expect, it } from "vitest";
import { buildFeeCells, feeKindOf, feeKindTypes, type FeeTypeRow } from "@/lib/shipment-fee-cells";

const t = (id: string, name: string, x: Partial<FeeTypeRow> = {}): FeeTypeRow => ({ id, name, fee_kind: "pass_through", is_loading: false, is_active: true, ...x });
const types = [
  t("ha", "Phí hạ"),
  t("nang", "Phí nâng"),
  t("cuoc", "Phí cược cont"),
  t("bx", "Phí nâng hạ", { is_loading: true }),
  t("xa", "Phụ thu hạ rỗng xa + BOT", { fee_kind: "revenue" }),
  t("tt", "Phụ thu hạ trái tuyến", { fee_kind: "revenue" }),
];

describe("phí hạ / nâng / cược ở Quản lý chuyến", () => {
  it("xếp đúng loại phí, bỏ bốc xếp và phụ thu", () => {
    expect(types.map(feeKindOf)).toEqual(["ha", "nang", "cuoc", null, null, null]);
    expect(feeKindOf(t("x", "Phí nâng hạ"))).toBeNull();
    expect(feeKindOf(t("x", "Phí hạ".normalize("NFD")))).toBe("ha");
  });
  it("nhập mới dùng loại phí đang hoạt động", () => {
    expect(feeKindTypes([t("old", "Phí hạ cũ", { is_active: false }), ...types])).toEqual({ ha: "ha", nang: "nang", cuoc: "cuoc" });
  });
  it("gộp dòng theo chuyến, nhiều dòng thì khóa sửa và nối số hóa đơn", () => {
    const m = buildFeeCells(types, [
      { shipment_id: "a", fee_type_id: "ha", amount: "500000", ref_no: " 00012 " },
      { shipment_id: "a", fee_type_id: "nang", amount: 1300000, ref_no: "N1" },
      { shipment_id: "a", fee_type_id: "nang", amount: 200000, ref_no: "N2" },
      { shipment_id: "a", fee_type_id: "bx", amount: 9, ref_no: null },
      { shipment_id: "b", fee_type_id: null, amount: 9, ref_no: null },
    ]);
    expect(m.get("a")).toEqual({ ha: { typeId: "ha", amount: 500000, ref: "00012" }, nang: { typeId: "nang", amount: 1500000, ref: "N1, N2", multi: true } });
    expect(m.has("b")).toBe(false);
  });
});
