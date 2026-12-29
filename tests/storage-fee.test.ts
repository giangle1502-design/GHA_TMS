import { describe, expect, it } from "vitest";
import { computeStorage, daysBetween, tonFactor, type StorageEntry } from "@/lib/inventory/storage-fee";

const products = new Map([["p1", { id: "p1", code: "PP37MK10", name: "Hạt PP", unit: "KG" }]]);
const e = (id: string, entry_date: string, kind: string, quantity: number, bin = "b1", to_bin_id: string | null = null): StorageEntry => ({
  id, entry_date, kind, voucher_no: id, bin_id: bin, to_bin_id, product_id: "p1", quantity, owner_customer_id: "vap", ref_no: null, partner: null, notes: null,
});
const entries = [e("o", "2026-11-01", "opening", 10000), e("n", "2026-11-02", "receipt", 5000), e("x", "2026-11-03", "issue", 15000)];

describe("bảng kê phí lưu kho", () => {
  it("đổi KG ra tấn", () => {
    expect(tonFactor("KG")).toEqual({ factor: 0.001, unit: "Tấn" });
    expect(daysBetween("2026-11-30", "2026-12-02")).toEqual(["2026-11-30", "2026-12-01", "2026-12-02"]);
  });
  it("khách hàng: tồn ngày D = phát sinh đến hết ngày D−1", () => {
    const { rows } = computeStorage({ entries, products, tu: "2026-11-01", den: "2026-11-05", method: "prev_day", byBin: false, price: 32000, priceMode: "ton_day" });
    expect(rows[0].daily).toEqual([10, 10, 15, 0, 0]);
    expect(rows[0].total).toBe(35);
    expect(rows[0].amount).toBe(35 * 32000);
    expect(rows[0].in_qty).toBe(5);
    expect(rows[0].out_qty).toBe(15);
  });
  it("3PL: tồn ngày D tính cả phát sinh trong ngày D", () => {
    const { rows } = computeStorage({ entries, products, tu: "2026-11-01", den: "2026-11-05", method: "same_day", byBin: false, price: 2500, priceMode: "ton_day" });
    expect(rows[0].daily).toEqual([10, 15, 0, 0, 0]);
    expect(rows[0].amount).toBe(25 * 2500);
  });
  it("kỳ bắt đầu giữa tháng lấy tồn trước kỳ; chuyển vị trí chỉ tính khi xem từng vị trí", () => {
    const list = [...entries.slice(0, 2), e("t", "2026-11-02", "transfer", 4000, "b1", "b2")];
    const all = computeStorage({ entries: list, products, tu: "2026-11-03", den: "2026-11-03", method: "prev_day", byBin: false, price: 1, priceMode: "ton_day" });
    expect(all.rows[0].opening).toBe(15);
    const bins = computeStorage({ entries: list, products, tu: "2026-11-03", den: "2026-11-03", method: "prev_day", byBin: true, price: 1, priceMode: "ton_day" });
    expect(bins.rows.map((r) => [r.bin_id, r.daily[0]])).toEqual([["b1", 11], ["b2", 4]]);
  });
});
