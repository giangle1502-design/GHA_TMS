/**
 * Trang trước để quay về (tham số ?ve=): mở chuyến / sửa đơn từ Điều phối thì Đóng, Lưu xong quay lại
 * đúng Điều phối với bộ lọc, tab đang xem. Chỉ nhận đường dẫn trong app (bắt đầu bằng "/", không phải "//").
 */
export function safeReturnTo(v: string | string[] | undefined | null): string | null {
  const s = Array.isArray(v) ? v[0] : v;
  if (!s || !s.startsWith("/") || s.startsWith("//") || s.includes("\\") || s.length > 2000) return null;
  return s;
}

/** Gắn ?ve=<trang hiện tại> vào liên kết */
export function withReturnTo(href: string, returnTo: string | null | undefined) {
  if (!returnTo) return href;
  const [path, hash] = href.split("#");
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}ve=${encodeURIComponent(returnTo)}${hash !== undefined ? `#${hash}` : ""}`;
}

/** Tên trang để hiện trên nút quay lại */
export function returnLabel(returnTo: string) {
  if (returnTo.startsWith("/dieu-phoi/don-hang")) return "Đơn hàng";
  if (returnTo.startsWith("/dieu-phoi")) return "Điều phối";
  if (returnTo.startsWith("/chuyen-xe")) return "Quản lý chuyến xe";
  if (returnTo.startsWith("/thue-ngoai")) return "Xe thuê ngoài 3PL";
  if (returnTo.startsWith("/bao-cao")) return "Báo cáo";
  return "Trang trước";
}
