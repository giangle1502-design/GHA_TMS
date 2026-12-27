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

/** Một chuyến trong tab "Cont chờ nhập phí chi hộ" (9064 driver_link_pass_through_list) */
export type ChiHoListItem = {
  shipment_id: string;
  shipment_code: string;
  container_no: string | null;
  driver_amount: number | string | null;
  office_amount: number | string | null;
  sheet_count: number | string | null;
  container: { empty_amount: number | string | null; deposit_amount: number | string | null } | null;
  /** Chuyến chạy xe thuê ngoài 3PL (9066): phí ghi vào chi hộ của chuyến, không phải chi phí tài xế */
  outsourced?: boolean;
  /** Phí nâng đang ghi trên chuyến (9066) */
  lift_amount?: number | string | null;
  lift_ref?: string | null;
  /** Đã lập công nợ: không sửa phí được (9066) */
  locked?: boolean;
};

export type ChiHoListState = "missing" | "sheet" | "entered";

/**
 * Trạng thái chi hộ: "entered" = tài xế đã nhập khoản chi hộ / văn phòng đã ghi chi hộ / đã có phí hạ rỗng, cược cont;
 * "sheet" = chế độ chụp phiếu, đã gửi ảnh phiếu nhưng văn phòng chưa ghi chi hộ; còn lại "missing".
 */
export function chiHoListState(x: ChiHoListItem, sheetMode: boolean): ChiHoListState {
  const n = (v: number | string | null | undefined) => Number(v ?? 0) || 0;
  if (n(x.driver_amount) > 0 || n(x.office_amount) > 0 || n(x.container?.empty_amount) > 0 || n(x.container?.deposit_amount) > 0) return "entered";
  if (sheetMode && n(x.sheet_count) > 0) return "sheet";
  return "missing";
}

/** Tìm theo số cont (bỏ khoảng trắng, gạch; gõ vài số cuối cũng được) hoặc mã chuyến */
export function chiHoListMatch(x: ChiHoListItem, query: string): boolean {
  const q = query.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (!q) return true;
  const cont = (x.container_no ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const code = x.shipment_code.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return cont.includes(q) || code.includes(q);
}
