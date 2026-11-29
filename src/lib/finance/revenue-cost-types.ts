// Kiểu dữ liệu dùng chung (máy chủ + trình duyệt) của màn hình "Nhập doanh thu và chi phí".
// KHÔNG đặt "use client" / "server-only" ở đây.

/** Nhóm phí thu khách: freight = cộng vào Tổng cước; pass_through = chi hộ; còn lại = doanh thu khác (tờ khai, bốc xếp…) */
export type RcFeeRole = "freight" | "pass_through" | "declaration" | "loading" | "other";

/** Một loại phí thu khách thành một cột nhập */
export type RcFeeCol = { id: string; name: string; role: RcFeeRole; used: boolean };

/** Ô nhập được trên bảng / trong file Excel */
export type RcField =
  | "price" // Đơn giá cước thu khách (shipments.unit_price)
  | "fuel" // % hỗ trợ dầu thu khách (shipments.fuel_support_rate)
  | "c3price" // Đơn giá cước trả 3PL (dòng cước 3PL)
  | "c3fuel" // % dầu 3PL (dòng cước 3PL)
  | "c3pass" // Chi hộ trả 3PL
  | "c3other" // Chi phí khác trả 3PL (không gồm bốc xếp)
  | `fee:${string}`; // Phí thu khách theo loại

/** Một thay đổi gửi lên máy chủ: ghi vào chuyến đầu (đại diện) của dòng */
export type RcChange = { shipmentId: string; code: string; field: RcField; value: number | null };

export type RcChangeResult = RcChange & { ok: boolean; error?: string };

/** Một dòng = một mã chuyến (đơn ghép chung xe gộp 1 dòng, ghi vào chuyến đầu) */
export type RcRow = {
  id: string;
  /** Các chuyến trong dòng (chuyến đầu trước) */
  ids: string[];
  code: string;
  orderCode: string;
  pickupAt: string;
  status: string;
  customer: string;
  route: string;
  plate: string;
  driver: string;
  carrier: string;
  is3pl: boolean;
  billed: boolean;
  quantity: number;
  pricingUnit: string;
  unitPrice: number;
  fuelRate: number | null;
  fuelAmount: number;
  transportTotal: number;
  revenue: number;
  passThrough: number;
  /** Lý do không sửa được đơn giá / % dầu ở bảng (trống = sửa được) */
  priceLock: string;
  /** Phí thu khách theo loại: tiền, số HĐ, lý do khóa */
  fees: Record<string, { amount: number; ref: string; lock?: string }>;
  /** Lý do khóa mọi ô phí thu khách (đã lập công nợ, chuyến hủy) */
  feeLock: string;
  c3: {
    price: number | null;
    fuel: number | null;
    freight: number;
    pass: number;
    other: number;
    loading: number;
    lock: { freight?: string; pass?: string; other?: string };
  };
  expApproved: number;
  expPending: number;
  cost: number;
  profit: number;
  hasRevenue: boolean;
  hasCost: boolean;
  state: string;
};

/** Giá trị hiện tại của một ô nhập được (null = trống) */
export function rcValue(r: RcRow, f: RcField): number | null {
  if (f === "price") return r.unitPrice || null;
  if (f === "fuel") return r.fuelRate;
  if (f === "c3price") return r.c3.price;
  if (f === "c3fuel") return r.c3.fuel;
  if (f === "c3pass") return r.c3.pass || null;
  if (f === "c3other") return r.c3.other || null;
  const a = r.fees[f.slice(4)]?.amount;
  return a ? a : null;
}

/** Lý do ô này không sửa được (trống = sửa được) */
export function rcLock(r: RcRow, f: RcField): string {
  if (f === "price" || f === "fuel") return r.priceLock;
  if (f.startsWith("fee:")) return r.feeLock || r.fees[f.slice(4)]?.lock || "";
  if (!r.is3pl) return "Xe nội bộ: không có cước trả 3PL";
  if (f === "c3price" || f === "c3fuel") return r.c3.lock.freight ?? "";
  if (f === "c3pass") return r.c3.lock.pass ?? "";
  return r.c3.lock.other ?? "";
}
