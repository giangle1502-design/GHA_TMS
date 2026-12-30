// Phụ thu vận chuyển (vé cảng SP-ITC / VICT, hạ rỗng xa + BOT, neo) trả nhà xe 3PL trên bảng kê 3PL.
// Dùng chung máy chủ và trình duyệt nên KHÔNG đặt "use client" / "server-only" ở đây.

/** Phụ thu thu khách của chuyến 3PL mà chi phí trả nhà xe chưa có */
export type PendingSurcharge = {
  shipmentId: string;
  feeTypeId: string;
  feeName: string;
  isTicket: boolean;
  code: string;
  pickupAt: string | null;
  route: string;
  plate: string | null;
  container: string | null;
  amount: number;
  skipped: boolean;
};

export type SurchargeTypes = {
  /** Loại phí thuộc nhóm "Phí vận chuyển" (fee_groups.report_role = 'freight') */
  freight: Set<string>;
  /** Loại phí "Phụ thu vé" */
  ticket: string | null;
};

type FeeTypeLike = { id: string; name: string; fee_group: { report_role?: string | null } | null };
export const isTicketFee = (name: string) => /^phụ thu vé/i.test(name.trim());

export function surchargeTypes(types: FeeTypeLike[]): SurchargeTypes {
  const fr = types.filter((t) => t.fee_group?.report_role === "freight");
  return { freight: new Set(fr.map((t) => t.id)), ticket: fr.find((t) => isTicketFee(t.name))?.id ?? null };
}

const TICKET_RE = /phụ thu vé|(^|[^\p{L}\p{N}])(sp\s*-?\s*itc|vict)(?![\p{L}\p{N}])/iu;
const GENERIC_RE = /^(chi phí khác( 3pl)?)?$/i;

/**
 * Khoản trả 3PL này là phụ thu vận chuyển loại nào (null = không phải phụ thu):
 * - ghi đúng loại phí nhóm Phí vận chuyển;
 * - chưa ghi loại phí nhưng nội dung ghi phụ thu vé / SP-ITC / VICT;
 * - "Chi phí khác" không ghi gì (gõ ở Nhập doanh thu và chi phí) và đúng bằng phụ thu thu khách của chuyến.
 */
export function surchargeTypeOf(
  l: { cost_kind: string; fee_type_id: string | null; description?: string | null; amount: number | null },
  types: SurchargeTypes,
  customer: Record<string, number> = {},
): string | null {
  if (l.fee_type_id) return types.freight.has(l.fee_type_id) ? l.fee_type_id : null;
  if (l.cost_kind === "freight") return null;
  const desc = l.description?.trim() ?? "";
  if (types.ticket && TICKET_RE.test(desc)) return types.ticket;
  if (l.cost_kind !== "other" || !GENERIC_RE.test(desc)) return null;
  const amount = Number(l.amount ?? 0);
  return amount > 0 ? (Object.keys(customer).find((t) => customer[t] === amount) ?? null) : null;
}
