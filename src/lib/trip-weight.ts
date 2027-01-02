import { parseNumberVN } from "@/lib/entities/record";

/**
 * Trọng tải của chuyến tính từ các dòng hàng, giống trigger SQL 9068:
 *   ĐVT KG → Số lượng; ĐVT khác → Quy đổi (kg / 1 đơn vị) của mã hàng; Tấn chưa khai quy đổi → 1,000 KG.
 */
export type WeightLine = {
  item_code?: string | null;
  item_name?: string | null;
  quantity: number | string | null;
  unit: string | null;
  weight_kg?: number | string | null;
  kg_per_unit?: number | string | null;
};

const num = (v: unknown) => {
  const n = typeof v === "string" ? parseNumberVN(v) : v === null || v === undefined ? null : Number(v);
  return n === null || Number.isNaN(n) ? null : n;
};

/** Số KG của một dòng hàng; null = không biết (chưa nhập số lượng hoặc ĐVT chưa có quy đổi) */
export function lineKg(l: WeightLine): number | null {
  const saved = num(l.weight_kg);
  if (saved !== null) return saved;
  const q = num(l.quantity);
  if (q === null) return null;
  const u = (l.unit ?? "").trim().normalize("NFC").toLowerCase();
  const per = u === "kg" ? 1 : (num(l.kg_per_unit) ?? (u === "tấn" || u === "tan" ? 1000 : null));
  return per === null ? null : q * per;
}

export const linesTons = (lines: WeightLine[]) => Math.round(lines.reduce((a, l) => a + (lineKg(l) ?? 0), 0)) / 1000;

/** Vì sao chuyến chưa có trọng tải; null = đã có */
export function missingWeightReason(lines: WeightLine[]): string | null {
  if (lines.some((l) => (lineKg(l) ?? 0) > 0)) return null;
  const used = lines.filter((l) => l.item_code?.trim() || l.item_name?.trim() || num(l.quantity) !== null);
  if (!used.length) return "chưa nhập hàng hóa";
  const noUnit = used.find((l) => (num(l.quantity) ?? 0) > 0);
  if (noUnit) return `ĐVT "${noUnit.unit?.trim() || "trống"}" chưa có Quy đổi ra KG trong Danh mục mã hàng`;
  return "chưa nhập Số lượng";
}
