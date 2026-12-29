import { describe, expect, it } from "vitest";
import { ENTITIES } from "@/lib/entities/definitions";
import { filterRefList, REF_LISTS, refListColumns, type RefList } from "@/lib/entities/ref-list";

const loc = ENTITIES.delivery_places;
const cols = refListColumns(loc);
const KH = "10000000-0000-0000-0000-000000000001";
const row = (o: Record<string, string>) => cols.map((c) => o[c] ?? null);
const list = (rows: (string | null)[][]): RefList => ({ version: "v", rows });
const prefer = { col: "customer_id", value: KH, label: "Điểm giao của khách hàng", otherLabel: "Địa điểm khác" };

describe("danh mục lưu tạm cho ô chọn", () => {
  it("tìm không phân biệt hoa thường, theo mọi cột tìm kiếm, bỏ ký tự đặc biệt", () => {
    const l = list([row({ id: "1", code: "DD1", name: "Kho Hải Quân", full_address: "Bình Dương" }), row({ id: "2", code: "DD2", name: "Cảng Cát Lái", province: "TP HCM" })]);
    expect(filterRefList(loc, l, "HẢI q").map((o) => o.value)).toEqual(["1"]);
    expect(filterRefList(loc, l, "tp hcm").map((o) => o.value)).toEqual(["2"]);
    expect(filterRefList(loc, l, "%dd2,").map((o) => o.value)).toEqual(["2"]);
    expect(filterRefList(loc, l, "không có")).toEqual([]);
    expect(filterRefList(loc, l, "")[0].label).toBe("Kho Hải Quân – Bình Dương");
  });

  it("tối đa 30 dòng; điểm giao của khách đứng đầu, không lặp lại", () => {
    const rows = Array.from({ length: 60 }, (_, i) => row({ id: String(i), name: `Điểm ${i}`, ...(i === 5 || i === 50 ? { customer_id: KH } : {}) }));
    expect(filterRefList(loc, list(rows), "")).toHaveLength(30);
    const r = filterRefList(loc, list(rows), "", prefer);
    expect(r.slice(0, 3).map((o) => [o.value, o.group])).toEqual([["5", prefer.label], ["50", prefer.label], ["0", prefer.otherLabel]]);
    expect(new Set(r.map((o) => o.value)).size).toBe(r.length);
    expect(filterRefList(loc, list([row({ id: "1", name: "A" })]), "", prefer)[0].group).toBeUndefined();
  });

  it("gõ Mã giao hàng ra đúng điểm giao; danh sách cũ chưa có cột mã vẫn tìm được", () => {
    const l = list([row({ id: "1", name: "Kho A", customer_id: KH, delivery_code: "VAP-01" }), row({ id: "2", name: "Kho B", customer_id: KH })]);
    expect(filterRefList(loc, l, "vap-01", prefer)).toEqual([{ value: "1", label: "Kho A", group: prefer.label, code: "VAP-01" }]);
    expect(filterRefList(loc, l, "kho b")[0].code).toBeUndefined();
    expect(cols.at(-1)).toBe("delivery_code");
    const old = list([row({ id: "1", name: "Kho A" }).slice(0, -1)]);
    expect(filterRefList(loc, old, "kho a").map((o) => o.value)).toEqual(["1"]);
  });

  it("chỉ lưu danh mục; dữ liệu có 3PL, khách hàng, số điện thoại không ghi xuống máy", () => {
    const tables = Object.keys(REF_LISTS).map((k) => ENTITIES[k].table);
    expect([...new Set(tables)].sort()).toEqual(["customers", "drivers", "locations", "products", "suppliers", "vehicle_types", "vehicles"]);
    for (const k of ["vehicles", "vehicles_3pl", "suppliers", "customers", "drivers", "drivers_internal"]) expect(REF_LISTS[k]).toBe("phien");
  });
});
