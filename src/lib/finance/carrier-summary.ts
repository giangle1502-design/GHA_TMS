// Tổng hợp xe thuê ngoài 3PL theo nhà xe từ dòng bảng Nhập doanh thu và chi phí (dùng chung máy chủ + trình duyệt)
import type { RcRow } from "@/lib/finance/revenue-cost-types";

/** Đã trả / còn nợ nhà xe theo chuyến (công nợ phải trả kind = carrier) */
export type CarrierPaid = Record<string, { amount: number; paid: number }>;

export type SumRow = {
  id: string;
  name: string;
  trips: number;
  revenue: number;
  custPass: number;
  freight: number;
  pass: number;
  other: number;
  loading: number;
  /** Phí dịch vụ GHA giữ lại của nhà xe */
  serviceFee: number;
  payable: number;
  paid: number;
  remaining: number;
  noFreight: number;
  passDiff: number;
  passDiffAmount: number;
  profit: number;
};

export const NONE = "__none__";

/** Gộp các dòng của bảng Nhập doanh thu và chi phí (chỉ xe thuê ngoài 3PL) theo nhà xe */
export function summarizeByCarrier(rows: RcRow[], paidBy: CarrierPaid): SumRow[] {
  const m = new Map<string, SumRow>();
  for (const r of rows) {
    if (!r.is3pl || r.cancelled) continue;
    const id = r.carrierId ?? (r.carrier ? `name:${r.carrier}` : NONE);
    const s =
      m.get(id) ??
      ({
        id,
        name: r.carrier || "(chưa chọn nhà xe)",
        trips: 0,
        revenue: 0,
        custPass: 0,
        freight: 0,
        pass: 0,
        other: 0,
        loading: 0,
        serviceFee: 0,
        payable: 0,
        paid: 0,
        remaining: 0,
        noFreight: 0,
        passDiff: 0,
        passDiffAmount: 0,
        profit: 0,
      } satisfies SumRow);
    s.trips++;
    s.revenue += r.revenue;
    s.custPass += r.passThrough;
    s.freight += r.c3.freight;
    s.pass += r.c3.pass;
    s.other += r.c3.other;
    s.loading += r.c3.loading;
    s.serviceFee += r.c3.serviceFee;
    const payable = r.c3.freight + r.c3.pass + r.c3.other - r.c3.serviceFee;
    s.payable += payable;
    const p = r.ids.reduce((a, id) => a + (paidBy[id]?.paid ?? 0), 0);
    s.paid += p;
    s.remaining += Math.max(payable - p, 0);
    if (!r.c3.freight) s.noFreight++;
    if (r.passDiff) s.passDiff++;
    s.passDiffAmount += r.passDiffAmount;
    s.profit += r.profit;
    m.set(id, s);
  }
  return [...m.values()].sort((a, b) => b.payable - a.payable || a.name.localeCompare(b.name, "vi"));
}

export const SUM_KEYS = ["trips", "revenue", "custPass", "freight", "pass", "other", "loading", "serviceFee", "payable", "paid", "remaining", "noFreight", "passDiff", "passDiffAmount", "profit"] as const;

