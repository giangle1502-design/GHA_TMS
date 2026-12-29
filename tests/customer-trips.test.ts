import { describe, expect, it } from "vitest";
import { buildCustomerTripRows, customerTripStatus, goodsLine, type CustomerTripDbRow } from "@/lib/customer-trips";

const base: CustomerTripDbRow = {
  id: "a",
  shipment_code: "C1",
  order_code: "D1",
  customer_id: "k1",
  customer_code: "VAP",
  customer_name: "VAP",
  pickup_at: "2026-12-01T01:00:00Z",
  expected_delivery_at: "2026-12-02T01:00:00Z",
  delivered_at: null,
  pickup_name: "Cảng Cát Lái",
  delivery_name: "Kho VAP",
  empty_return_name: null,
  vehicle_type_name: "Đầu kéo",
  plate_number: "51C12345",
  container_no: "ABCU1234567",
  status: "in_transit",
  load_group_id: null,
  goods_items: [{ item_code: "ENI1998SS", item_name: "HDPE", quantity: 5500, unit: "KG", weight_kg: 5500, bags: 220 }],
};

describe("Theo dõi chuyến hàng (tài khoản khách)", () => {
  it("tình trạng nói theo cách của khách", () => {
    expect(customerTripStatus("draft").label).toBe("Chờ xếp xe");
    expect(customerTripStatus("accepted").label).toBe("Đã xếp xe");
    expect(customerTripStatus("in_transit").label).toBe("Đang vận chuyển");
    expect(customerTripStatus("closed").label).toBe("Đã giao");
  });
  it("một ô hàng hóa: mã – tên – số bao (số lượng)", () => {
    expect(goodsLine(base.goods_items![0])).toBe("ENI1998SS – HDPE – 220 bao (5,500 KG)");
    expect(goodsLine({ item_code: "X", item_name: null, quantity: 40, unit: "BAO", weight_kg: null, bags: null })).toBe("X – 40 bao");
  });
  it("đơn ghép chung xe gộp 1 dòng, không có tài xế / 3PL / cước", () => {
    const rows = buildCustomerTripRows([
      { ...base, load_group_id: "g" },
      { ...base, id: "b", shipment_code: "C2", delivery_name: "Kho PLA", load_group_id: "g", goods_items: [{ item_code: "Y", item_name: "PP", quantity: 1000, unit: "KG", weight_kg: 1000, bags: 40 }] },
      { ...base, id: "c", shipment_code: "C3" },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0].shipment_code).toBe("C1 + C2");
    expect(rows[0].total_bags).toBe(260);
    expect(rows[0].goods.split("\n")).toHaveLength(2);
    expect(rows[0].route).toBe("Cảng Cát Lái → Kho VAP | Cảng Cát Lái → Kho PLA");
    expect(Object.keys(rows[0]).some((k) => /driver|carrier|freight|price|cost/.test(k))).toBe(false);
  });
});
