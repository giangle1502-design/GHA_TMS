/**
 * Ô "Tài xế 3PL" bị gõ nhầm số xe (VD "50E20596"): CSDL sẽ tạo tài xế tên "50E20596" và chuyến KHÔNG gắn xe,
 * nên ứng dụng tài xế (đăng nhập theo số xe) không thấy chuyến. Nhận ra số xe trong ô tài xế để chuyển sang ô Số xe.
 */

/** Biển số Việt Nam đã bỏ dấu cách/gạch: 2 số tỉnh + 1-2 chữ (+1 số) + 4-5 số, VD 50E20596, 51C12345, 29LD12345, 51F112345 */
const PLATE_RE = /^\d{2}[A-Z]{1,2}\d?\d{4,5}$/;

export function compactPlate(v: string | null | undefined): string {
  return (v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function looksLikePlate(v: string | null | undefined): boolean {
  const s = (v ?? "").trim();
  // Tên người có dấu cách giữa chữ; số xe chỉ có số, chữ, dấu chấm, gạch, cách
  if (!s || /[^A-Za-z0-9.\-\s]/.test(s)) return false;
  return PLATE_RE.test(compactPlate(s));
}

/**
 * Tách số xe gõ nhầm vào ô tài xế.
 * - Chưa có số xe: số xe trong ô tài xế thành số xe, bỏ tên tài xế.
 * - Đã có số xe trùng: bỏ tên tài xế.
 * - Đã có số xe khác: báo lỗi (error) để người dùng sửa.
 */
export function splitPlateFromDriver(plate: string | null | undefined, driverName: string | null | undefined): {
  plate: string | null;
  driverName: string | null;
  moved: boolean;
  error?: string;
} {
  const p = compactPlate(plate) || null;
  const name = (driverName ?? "").trim() || null;
  if (!name || !looksLikePlate(name)) return { plate: p, driverName: name, moved: false };
  const fromName = compactPlate(name);
  if (!p || p === fromName) return { plate: fromName, driverName: null, moved: true };
  return { plate: p, driverName: name, moved: false, error: `Ô Tài xế đang ghi số xe "${name}" (khác số xe ${p}). Nhập tên tài xế, số xe nhập ở ô Số xe.` };
}
