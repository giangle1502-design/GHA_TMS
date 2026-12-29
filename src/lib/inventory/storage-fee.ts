/**
 * Bảng kê phí lưu kho GHA (LE 11/12/2026): tồn kho từng ngày theo mã hàng, cộng dồn thành "tấn-ngày" rồi nhân đơn giá.
 *  - Khách hàng (prev_day): tồn ngày D = tồn đầu + nhập − xuất đến HẾT NGÀY D−1 (hàng nhập ngày D chưa tính phí ngày D,
 *    hàng xuất ngày D vẫn tính phí ngày D).
 *  - 3PL cho thuê kho (same_day): tồn ngày D = tồn đầu + nhập − xuất đến hết ngày D (tính cả phát sinh trong ngày D).
 * Phiếu tồn đầu kỳ (opening) có mặt từ đầu ngày ghi trên phiếu (cả hai cách đều tính phí ngày đó).
 */

export type StorageMethod = "prev_day" | "same_day";
/** ton_day: đ/tấn/ngày; ton_month: đ/tấn/tháng (chia số ngày của tháng); day: đ/ngày có tồn (không theo số tấn) */
export type PriceMode = "ton_day" | "ton_month" | "day";

export const PRICE_MODE_LABEL: Record<PriceMode, string> = {
  ton_day: "đ/tấn/ngày",
  ton_month: "đ/tấn/tháng",
  day: "đ/ngày (cả mã hàng)",
};

export type StorageEntry = {
  id: string;
  entry_date: string;
  kind: "opening" | "receipt" | "issue" | "transfer" | string;
  voucher_no: string | null;
  bin_id: string | null;
  to_bin_id: string | null;
  product_id: string;
  quantity: number;
  owner_customer_id: string | null;
  ref_no: string | null;
  partner: string | null;
  notes: string | null;
};

export type StorageProduct = { id: string; code: string; name: string; unit: string | null };

export type StorageRow = {
  id: string;
  bin_id: string | null;
  owner_customer_id: string | null;
  product_id: string;
  product_code: string;
  product_name: string;
  /** ĐVT gốc của mã hàng */
  unit: string | null;
  /** ĐVT trên bảng kê (KG đổi ra tấn) */
  stock_unit: string;
  /** Tồn từng ngày theo stock_unit, cùng thứ tự với days */
  daily: number[];
  /** Tồn đầu kỳ = phát sinh đến hết ngày tu − 1, theo stock_unit */
  opening: number;
  in_qty: number;
  out_qty: number;
  /** Tổng các ngày (tấn-ngày) */
  total: number;
  /** Số ngày có tồn > 0 */
  stock_days: number;
  amount: number;
};

/** Hệ số đổi số lượng về tấn (KG → tấn); ĐVT khác giữ nguyên */
export function tonFactor(unit: string | null | undefined): { factor: number; unit: string } {
  const u = (unit ?? "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (u === "kg" || u === "kgs" || u === "kilogram") return { factor: 1 / 1000, unit: "Tấn" };
  if (u === "tan" || u === "t" || u === "ton" || u === "tons") return { factor: 1, unit: "Tấn" };
  return { factor: 1, unit: unit?.trim() || "" };
}

/** Các ngày từ tu đến den (YYYY-MM-DD), tối đa 92 ngày */
export function daysBetween(tu: string, den: string): string[] {
  const out: string[] = [];
  const d = new Date(`${tu}T00:00:00Z`);
  const end = new Date(`${den}T00:00:00Z`);
  while (d <= end && out.length < 92) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function daysInMonth(ymd: string): number {
  const [y, m] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Làm tròn số tấn (tránh sai số dấu phẩy động) */
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

/**
 * Các dòng phát sinh (+ vào / − ra) của một phiếu theo phạm vi bảng kê.
 * byBin: tính riêng từng vị trí (chuyển GHA1 → GHA2 = ra ở GHA1, vào ở GHA2); không theo vị trí thì bỏ phiếu chuyển.
 */
export function entryMoves(e: StorageEntry, byBin: boolean, binId: string | null): { bin: string | null; qty: number }[] {
  const q = Number(e.quantity) || 0;
  const raw: { bin: string | null; qty: number }[] =
    e.kind === "transfer"
      ? [
          { bin: e.bin_id, qty: -q },
          { bin: e.to_bin_id, qty: q },
        ]
      : [{ bin: e.bin_id, qty: e.kind === "issue" ? -q : q }];
  const scoped = binId ? raw.filter((m) => m.bin === binId) : raw;
  if (e.kind === "transfer" && !byBin && !binId) return [];
  return scoped.map((m) => ({ bin: byBin ? m.bin : null, qty: m.qty }));
}

export function computeStorage(opts: {
  entries: StorageEntry[];
  products: Map<string, StorageProduct>;
  tu: string;
  den: string;
  method: StorageMethod;
  byBin: boolean;
  binId?: string | null;
  ownerId?: string | null;
  price: number;
  priceMode: PriceMode;
}): { days: string[]; rows: StorageRow[] } {
  const days = daysBetween(opts.tu, opts.den);
  const idx = new Map(days.map((d, i) => [d, i]));
  const last = days[days.length - 1] ?? opts.den;
  const rows = new Map<string, StorageRow & { delta: number[] }>();

  for (const e of opts.entries) {
    if (e.entry_date > last) continue;
    if (opts.ownerId && (e.owner_customer_id ?? "-") !== opts.ownerId) continue;
    const p = opts.products.get(e.product_id);
    const { factor, unit } = tonFactor(p?.unit);
    for (const m of entryMoves(e, opts.byBin, opts.binId ?? null)) {
      const key = `${m.bin ?? ""}|${e.owner_customer_id ?? ""}|${e.product_id}`;
      let row = rows.get(key);
      if (!row) {
        row = {
          id: key,
          bin_id: m.bin,
          owner_customer_id: e.owner_customer_id,
          product_id: e.product_id,
          product_code: p?.code ?? "?",
          product_name: p?.name ?? "",
          unit: p?.unit ?? null,
          stock_unit: unit,
          daily: [],
          opening: 0,
          in_qty: 0,
          out_qty: 0,
          total: 0,
          stock_days: 0,
          amount: 0,
          delta: new Array(days.length).fill(0),
        };
        rows.set(key, row);
      }
      const qty = m.qty * factor;
      // Số nhập / xuất trong kỳ theo ngày ghi trên phiếu
      if (e.kind !== "opening" && e.entry_date >= opts.tu) {
        if (qty >= 0) row.in_qty += qty;
        else row.out_qty -= qty;
      }
      // Ngày bắt đầu ảnh hưởng tới tồn tính phí: phiếu tồn đầu kỳ và cách same_day tính từ chính ngày đó;
      // prev_day: nhập / xuất ngày D tính từ ngày D+1
      const eff = e.kind === "opening" || opts.method === "same_day" ? e.entry_date : addDay(e.entry_date, 1);
      if (e.entry_date < opts.tu) row.opening += qty;
      else {
        const i = idx.get(eff);
        if (i !== undefined) row.delta[i] += qty;
      }
    }
  }

  const out: StorageRow[] = [];
  for (const row of rows.values()) {
    let bal = row.opening;
    row.opening = r6(row.opening);
    const daily: number[] = [];
    for (let i = 0; i < days.length; i++) {
      bal += row.delta[i];
      daily.push(r6(bal));
    }
    row.daily = daily;
    row.total = r6(daily.reduce((a, v) => a + Math.max(0, v), 0));
    row.stock_days = daily.filter((v) => v > 0).length;
    row.in_qty = r6(row.in_qty);
    row.out_qty = r6(row.out_qty);
    row.amount = storageAmount(row, opts.price, opts.priceMode, opts.tu);
    const { delta: _d, ...rest } = row;
    void _d;
    if (rest.total !== 0 || rest.in_qty !== 0 || rest.out_qty !== 0 || daily.some((v) => v !== 0)) out.push(rest);
  }
  out.sort(
    (a, b) =>
      (a.bin_id ?? "").localeCompare(b.bin_id ?? "") ||
      (a.owner_customer_id ?? "").localeCompare(b.owner_customer_id ?? "") ||
      a.product_code.localeCompare(b.product_code),
  );
  return { days, rows: out };
}

export function storageAmount(row: Pick<StorageRow, "total" | "stock_days">, price: number, mode: PriceMode, tu: string): number {
  if (!Number.isFinite(price)) return 0;
  if (mode === "day") return Math.round(row.stock_days * price);
  if (mode === "ton_month") return Math.round((row.total * price) / daysInMonth(tu));
  return Math.round(row.total * price);
}

function addDay(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
