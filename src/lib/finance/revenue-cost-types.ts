// Kiểu dữ liệu dùng chung (máy chủ + trình duyệt) của màn hình "Nhập doanh thu và chi phí".
// KHÔNG đặt "use client" / "server-only" ở đây.

/** Nhóm phí thu khách: freight = cộng vào Tổng cước; pass_through = chi hộ; còn lại = doanh thu khác (tờ khai, bốc xếp…) */
export type RcFeeRole = "freight" | "pass_through" | "declaration" | "loading" | "other";

/** Một loại phí thu khách thành một cột nhập */
export type RcFeeCol = {
  id: string;
  name: string;
  role: RcFeeRole;
  used: boolean;
  refUsed: boolean;
  /** Có dòng chi hộ trả 3PL thuộc loại phí này */
  c3Used?: boolean;
};

/** Ô nhập được trên bảng / trong file Excel */
export type RcField =
  | "price" // Đơn giá cước thu khách (shipments.unit_price)
  | "fuel" // % hỗ trợ dầu thu khách (shipments.fuel_support_rate)
  | "c3price" // Đơn giá cước trả 3PL (dòng cước 3PL)
  | "c3fuel" // % dầu 3PL (dòng cước 3PL)
  | "c3pass" // Chi hộ trả 3PL
  | "c3other" // Chi phí khác trả 3PL (không gồm bốc xếp)
  | `fee:${string}` // Phí thu khách theo loại
  | `feeref:${string}` // Số hóa đơn / chứng từ của phí thu khách (chữ)
  | `paid:${string}` // Phí chi hộ GHA đã thanh toán ("Có" / trống; shipment_fee_paid, SQL 9049)
  | "invoice" // Số hóa đơn cước GHA xuất cho khách (shipments.invoice_no, chữ)
  | "c3inv" // Số HĐ nhà xe 3PL xuất cho GHA (payables.invoice_no, chữ)
  | "c3passref" // Số HĐ khoản chi hộ 3PL trả thay (dòng chi hộ 3PL, chữ)
  | "cont" // Số cont (shipments.container_no, chữ)
  | "emptyret"; // Điểm hạ rỗng: gõ tên, ghép với danh mục điểm hạ rỗng (shipments.empty_return_location_id)

/** Ô chữ (số hóa đơn), các ô còn lại là số */
export const isTextField = (f: RcField) => f === "invoice" || f === "c3inv" || f === "c3passref" || f === "cont" || f === "emptyret" || f.startsWith("feeref:") || isPaidField(f);
/** Ô tick "Đã thanh toán" của phí chi hộ */
export const isPaidField = (f: RcField) => f.startsWith("paid:");
/** Chữ trong ô / file Excel có nghĩa là đã thanh toán (Có, x, 1, ✓, đã TT…) */
export const isPaidText = (v: string | null | undefined) => {
  const t = (v ?? "").trim().toLowerCase();
  return Boolean(t) && !["0", "khong", "không", "chua", "chưa", "no", "false", "-"].includes(t);
};

/** Một thay đổi gửi lên máy chủ: ghi vào chuyến đầu (đại diện) của dòng */
export type RcChange = { shipmentId: string; code: string; field: RcField; value: number | string | null };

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
  /** Điểm giao kèm mã giao hàng trong tuyến, và dòng địa điểm đang gắn (null = xe ghép giao nhiều nơi) */
  delivery: string;
  deliveryId: string | null;
  plate: string;
  /** Số cont (shipments.container_no; xe ghép: gộp các cont, cách bằng dấu phẩy) */
  containerNo: string;
  /** Điểm hạ rỗng (trả rỗng) */
  emptyReturn: string;
  driver: string;
  carrier: string;
  /** Nhà xe 3PL của chuyến (carrier_supplier_id; trống nếu chưa chọn) */
  carrierId: string | null;
  is3pl: boolean;
  billed: boolean;
  /** Chuyến đã hủy */
  cancelled: boolean;
  quantity: number;
  pricingUnit: string;
  unitPrice: number;
  fuelRate: number | null;
  fuelAmount: number;
  transportTotal: number;
  revenue: number;
  passThrough: number;
  /** Tổng phí chi hộ thu khách GHA chưa tick đã thanh toán */
  passUnpaid: number;
  /** Tick "Có chi hộ" của chuyến (shipments.requires_pass_through; xe ghép: chuyến nào trong dòng có tick) */
  passFlag: boolean;
  /** Lý do không sửa được đơn giá / % dầu ở bảng (trống = sửa được) */
  priceLock: string;
  /** Phí thu khách theo loại: tiền, số HĐ, lý do khóa */
  fees: Record<string, { amount: number; ref: string; lock?: string; paid?: boolean }>;
  /** Lý do khóa mọi ô phí thu khách (đã lập công nợ, chuyến hủy) */
  feeLock: string;
  /** Số hóa đơn cước (GHA xuất cho khách) và lý do không sửa được */
  invoiceNo: string;
  invoiceLock: string;
  /** Số HĐ nhà xe 3PL (công nợ phải trả) và số HĐ của các khoản chi hộ 3PL */
  c3Invoice: string;
  c3PassRef: string;
  /** Đã có công nợ phải trả nhà xe 3PL (để gắn số HĐ nhà xe) */
  c3HasPayable: boolean;
  c3: {
    price: number | null;
    fuel: number | null;
    freight: number;
    pass: number;
    other: number;
    loading: number;
    /** Phí dịch vụ GHA giữ lại của nhà xe (SQL 9074): trừ vào số phải trả và chi phí tính lời/lỗ */
    serviceFee: number;
    /** Cước tính phí dịch vụ (cước gồm % dầu + phụ thu) */
    serviceBase: number;
    servicePct: number | null;
    /** % sửa riêng cho chuyến (không theo mức chung của nhà xe) */
    serviceManual: boolean;
    lock: { freight?: string; pass?: string; other?: string };
  };
  /** Chi hộ trả 3PL theo loại phí ("" = dòng chưa ghi loại phí) */
  c3PassBy: Record<string, number>;
  /** Chênh lệch chi hộ thu khách ↔ trả 3PL theo loại phí (trống = khớp / không phải xe 3PL) */
  passDiff: string;
  /** Chi hộ thu khách − chi hộ trả 3PL (xe 3PL) */
  passDiffAmount: number;
  expApproved: number;
  expPending: number;
  cost: number;
  profit: number;
  hasRevenue: boolean;
  hasCost: boolean;
  state: string;
};

/** Số HĐ của phí thu khách (ô chữ) */
export function rcText(r: RcRow, f: RcField): string {
  if (f === "invoice") return r.invoiceNo;
  if (f === "c3inv") return r.c3Invoice;
  if (f === "c3passref") return r.c3PassRef;
  if (f === "cont") return r.containerNo;
  if (f === "emptyret") return r.emptyReturn;
  if (isPaidField(f)) return r.fees[f.slice(5)]?.paid ? "Có" : "";
  return r.fees[f.slice(7)]?.ref ?? "";
}

/** Tất cả số HĐ của chuyến: HĐ cước + HĐ các phí thu khách (gộp, để gửi khách) */
export function rcAllRefs(r: RcRow): string {
  return [...new Set([r.invoiceNo, ...Object.values(r.fees).map((x) => x.ref)].flatMap((x) => x.split(", ").filter(Boolean)))].join(", ");
}

/** Giá trị hiện tại của một ô nhập được (null = trống) */
export function rcValue(r: RcRow, f: RcField): number | null {
  if (isTextField(f)) return null;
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
  if (f === "invoice") return r.invoiceLock;
  if (f === "cont" || f === "emptyret") {
    if (r.cancelled) return "Chuyến đã hủy";
    if (f === "cont" && r.containerNo.includes(",")) return "Xe ghép nhiều cont: sửa số cont ở Điều phối / Quản lý chuyến";
    return "";
  }
  if (isPaidField(f)) {
    // Đánh dấu đã thanh toán không đổi tiền: tick được cả khi chuyến đã lập công nợ
    if (r.cancelled) return "Chuyến đã hủy";
    return r.fees[f.slice(5)]?.amount ? "" : "Chưa có phí này: nhập số tiền trước";
  }
  if (f.startsWith("fee:")) return r.feeLock || r.fees[f.slice(4)]?.lock || "";
  if (f.startsWith("feeref:")) {
    // Số HĐ là chữ, không đổi tiền: sửa được cả khi chuyến đã lập công nợ (SQL 9048)
    if (r.cancelled) return "Chuyến đã hủy";
    const x = r.fees[f.slice(7)];
    if (x) return x.lock ?? "";
    return r.feeLock ? "Chuyến đã lập công nợ và chưa có phí này nên không thêm số HĐ được" : "";
  }
  if (!r.is3pl) return "Xe nội bộ: không có cước trả 3PL";
  if (f === "c3inv") return r.cancelled ? "Chuyến đã hủy" : r.c3HasPayable ? "" : "Chưa có công nợ nhà xe 3PL: nhập Cước trả 3PL trước";
  if (f === "c3passref") return r.cancelled ? "Chuyến đã hủy" : r.c3.lock.pass ?? (r.c3.pass ? "" : "Nhập Chi hộ trả 3PL trước rồi mới nhập số HĐ");
  if (f === "c3price" || f === "c3fuel") return r.c3.lock.freight ?? "";
  if (f === "c3pass") return r.c3.lock.pass ?? "";
  return r.c3.lock.other ?? "";
}
