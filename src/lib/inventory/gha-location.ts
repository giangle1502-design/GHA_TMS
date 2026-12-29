/**
 * Địa điểm là bãi / kho GHA (để tự cộng / trừ tồn kho GHA theo điểm nhận, điểm giao – LE 30/11/2026).
 * Khớp với private.is_gha_location (SQL 9043): tên hoặc mã có chữ "GHA" đứng riêng, VD "Bãi xe GHA", "Kho GHA", "GHA1".
 * (SQL còn tính địa điểm đã gắn với kho / vị trí trong tab Kho.)
 */
export function isGhaStockPlace(name: string | null | undefined): boolean {
  if (!name) return false;
  const n = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[đĐ]/g, "d")
    .toUpperCase();
  return /(^|[^A-Z0-9])GHA([^A-Z]|$)/.test(n);
}

/** Nhãn chiều kho tự suy khi chưa chọn trên đơn / chuyến */
export function derivedStockLabel(kind: string | null | undefined): string {
  if (kind === "receipt") return "Theo điểm giao bãi GHA: Nhập kho";
  if (kind === "issue") return "Theo điểm nhận bãi GHA: Xuất kho";
  if (kind === "transfer") return "Theo địa điểm: Chuyển vị trí";
  return "Theo địa điểm gắn với kho";
}
