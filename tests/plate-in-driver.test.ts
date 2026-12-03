import { describe, expect, it } from "vitest";
import { looksLikePlate, splitPlateFromDriver } from "@/lib/plate-in-driver";

describe("looksLikePlate", () => {
  it("nhận ra biển số", () => {
    for (const p of ["50E20596", "50E-205.96", "51C 123.45", "29LD12345", "61K31295", "51F112345"]) expect(looksLikePlate(p)).toBe(true);
  });
  it("không nhầm tên người", () => {
    for (const n of ["BÙI KHẮC THẾ", "Tài xế 3PL Thế Bùi", "Nguyen Van A", "0909123456", "", null]) expect(looksLikePlate(n)).toBe(false);
  });
});

describe("splitPlateFromDriver", () => {
  it("chuyển số xe gõ nhầm ở ô tài xế sang ô số xe", () => {
    expect(splitPlateFromDriver(null, "50E20596")).toEqual({ plate: "50E20596", driverName: null, moved: true });
    expect(splitPlateFromDriver("50E-20596", "50E20596")).toEqual({ plate: "50E20596", driverName: null, moved: true });
  });
  it("giữ tên tài xế thật", () => {
    expect(splitPlateFromDriver("50E20596", "BÙI KHẮC THẾ")).toEqual({ plate: "50E20596", driverName: "BÙI KHẮC THẾ", moved: false });
  });
  it("báo lỗi khi số xe ở ô tài xế khác số xe đang ghi", () => {
    expect(splitPlateFromDriver("50E20596", "51C12345").error).toBeTruthy();
  });
});
