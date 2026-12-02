/**
 * Chi hộ của chuyến đang nhập chi phí trên app tài xế (9047): chuyến có tick "Có chi hộ" hay không,
 * loại chi phí nào là chi hộ, và các mã chuyến khác của xe đang có chi hộ.
 */
export type ChiHo = { required: boolean; categoryIds: string[]; otherCodes: string[] };

/** Có khoản loại chi hộ nhập vào chuyến KHÔNG tick "Có chi hộ" → phải xác nhận đúng chuyến */
export function chiHoMismatch(lines: { cat: string }[], chiHo?: ChiHo | null): boolean {
  return !!chiHo && !chiHo.required && lines.some((l) => chiHo.categoryIds.includes(l.cat));
}

export function chiHoError(lines: { cat: string }[], chiHo: ChiHo | null | undefined, confirmed: boolean, code: string): string | null {
  if (!chiHo || !chiHoMismatch(lines, chiHo) || confirmed) return null;
  const other = chiHo.otherCodes.length ? ` Chuyến có chi hộ: ${chiHo.otherCodes.join(", ")}.` : "";
  return `Chuyến ${code} KHÔNG có phí chi hộ.${other} Kiểm tra lại mã chuyến, hoặc tick "Tôi đã kiểm tra: phí chi hộ này đúng chuyến ${code}" rồi gửi.`;
}
