/**
 * Bảng giá xe tải (SQL 9022, bảng truck_rate_cards): ma trận khoảng km × trọng tải,
 * phí bốc xếp theo trọng tải, hệ số hỗ trợ dầu theo giá dầu.
 *
 * Giá trong bảng cước là ĐƠN GIÁ CHƯA hỗ trợ dầu (LE xác nhận 18/11/2026: tiêu đề "đã điều chỉnh 20%" trong file là ghi nhầm).
 *   Cước = Đơn giá × (1 + % hỗ trợ dầu / 100)
 * % hỗ trợ dầu lấy theo giá dầu (bảng hệ số: hệ số 1.2 = 20%); không nhập giá dầu thì dùng % dầu mặc định của bảng giá.
 */

export type DistanceBand = { from_km: number; to_km: number; label: string };
export type WeightBand = {
  from_ton: number;
  to_ton: number;
  label: string;
  loading_fee: number | null;
};
export type FuelBand = { from_price: number; to_price: number; factor: number };
/** km_ton = ma trận khoảng km × trọng tải (đ/chuyến); zone_ton = theo khu vực giao (đ/tấn, SQL 9050) */
export type CardKind = "km_ton" | "zone_ton";
/** Một dòng bảng giá theo khu vực: điểm lấy hàng → khu vực giao, đơn giá/tấn CHƯA hỗ trợ dầu */
export type ZoneRate = {
  pickup: string;
  destination: string;
  price: number | null;
};

export type TruckRateCard = {
  id?: string | null;
  code?: string | null;
  name: string;
  /** Trống (CSDL chưa chạy SQL 9050) = km_ton */
  card_kind?: CardKind | null;
  /** zone_ton: các dòng khu vực giao */
  zone_rates?: ZoneRate[] | null;
  /** zone_ton: đơn hàng dưới số tấn này tính bằng số tấn này */
  min_tons?: number | null;
  customer_id?: string | null;
  customer_name?: string | null;
  default_fuel_pct: number;
  distance_bands: DistanceBand[];
  weight_bands: WeightBand[];
  /** prices[i][j]: khoảng km i, trọng tải j; null = chưa có giá */
  prices: (number | null)[][];
  fuel_bands: FuelBand[];
  effective_from: string;
  effective_to?: string | null;
  status: "active" | "inactive";
  notes?: string | null;
  source_file?: string | null;
};

export const round0 = (n: number) => Math.round(n);

export const isZoneCard = (c: Pick<TruckRateCard, "card_kind"> | null | undefined) => c?.card_kind === "zone_ton";

export const CARD_KIND_LABEL: Record<CardKind, string> = {
  km_ton: "km × tấn (đ/chuyến)",
  zone_ton: "theo khu vực giao (đ/tấn)",
};

export type ZoneQuote = {
  zoneIndex: number;
  /** Đơn giá/tấn chưa dầu */
  pricePerTon: number | null;
  /** Số tấn tính tiền (không dưới số tấn tối thiểu) */
  billableTons: number | null;
  /** Đơn giá chuyến chưa dầu = đơn giá/tấn × số tấn tính tiền */
  tripPrice: number | null;
  fuelPct: number;
  /** Cước = Đơn giá chuyến × (1 + % dầu) */
  freight: number | null;
  warnings: string[];
};

/** % hỗ trợ dầu theo giá dầu (không nhập giá dầu thì % mặc định của bảng giá) */
export function fuelPctOf(card: Pick<TruckRateCard, "fuel_bands" | "default_fuel_pct">, fuelPrice: number | null | undefined, warnings: string[]): number {
  let fuelPct = Number(card.default_fuel_pct) || 0;
  if (fuelPrice) {
    const f = fuelFactor(card.fuel_bands, fuelPrice);
    if (f) {
      fuelPct = Math.round((f.factor - 1) * 100 * 1000) / 1000;
      if (f.outside === "below") warnings.push("Giá dầu thấp hơn bảng hệ số: lấy hệ số thấp nhất.");
      if (f.outside === "above") warnings.push("Giá dầu cao hơn bảng hệ số: lấy hệ số cao nhất.");
    } else warnings.push("Chưa có bảng hệ số hỗ trợ dầu: dùng % dầu mặc định của bảng giá.");
  }
  return fuelPct;
}

/** Tính cước bảng giá theo khu vực: đơn giá/tấn × max(số tấn, tối thiểu) × (1 + % dầu) */
export function quoteZone(card: TruckRateCard, input: { zoneIndex: number; tons: number | null; fuelPrice?: number | null }): ZoneQuote {
  const warnings: string[] = [];
  const z = (card.zone_rates ?? [])[input.zoneIndex];
  const fuelPct = fuelPctOf(card, input.fuelPrice, warnings);
  const pricePerTon = z && typeof z.price === "number" && Number.isFinite(z.price) ? z.price : null;
  if (z && pricePerTon === null) warnings.push("Dòng này chưa có giá.");
  const min = Number(card.min_tons) || 0;
  let billableTons: number | null = null;
  if (input.tons !== null && input.tons >= 0) {
    billableTons = Math.max(input.tons, min);
    if (min && input.tons < min) warnings.push(`Dưới ${formatTons(min)} tấn: tính ${formatTons(min)} tấn.`);
  } else if (min) billableTons = min;
  const tripPrice = pricePerTon !== null && billableTons !== null ? round0(pricePerTon * billableTons) : null;
  return {
    zoneIndex: z ? input.zoneIndex : -1,
    pricePerTon,
    billableTons,
    tripPrice,
    fuelPct,
    freight: tripPrice === null ? null : round0(tripPrice * (1 + fuelPct / 100)),
    warnings,
  };
}

const formatTons = (n: number) => String(Math.round(n * 1000) / 1000);

/** Rút gọn tên khu vực để so: bỏ dấu, "Quận 8" / "Q.8" / "Q8" → "q8", "TP" bỏ */
function zoneKey(v: string): string {
  return v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/\b(quan|q)\s*\.?\s*(\d+)/g, "q$2")
    .replace(/\b(tp|thanh pho|tinh|huyen|thi xa|tx)\b\.?/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Các dòng khu vực có tên trùng với địa chỉ điểm giao (gợi ý, người dùng vẫn tự chọn).
 * Mỗi khu vực tách theo dấu phẩy: "Bình Tân, Tân Phú, Quận 8" → khớp nếu địa chỉ có "binh tan" / "tan phu" / "q8".
 */
export function suggestZones(card: TruckRateCard, text: string, pickupText?: string): number[] {
  const hay = ` ${zoneKey(text)} `;
  const pick = ` ${zoneKey(pickupText ?? "")} `;
  if (!hay.trim()) return [];
  const out: { i: number; score: number }[] = [];
  (card.zone_rates ?? []).forEach((z, i) => {
    let best = 0;
    for (const part of z.destination.split(/[,;/]|\s-\s/)) {
      const k = zoneKey(part);
      if (k.length < 2) continue;
      if (hay.includes(` ${k} `)) best = Math.max(best, k.length);
    }
    if (!best) return;
    const pk = zoneKey(z.pickup);
    out.push({ i, score: best + (pk && pick.includes(` ${pk} `) ? 100 : 0) });
  });
  return out.sort((a, b) => b.score - a.score).map((x) => x.i);
}

/** Hệ số dầu theo giá dầu (đ/lít). Ngoài bảng thì lấy dòng gần nhất và báo. */
export function fuelFactor(bands: FuelBand[], fuelPrice: number): { factor: number; index: number; outside: "below" | "above" | null } | null {
  const list = [...bands].filter((b) => Number.isFinite(b.factor)).sort((a, b) => a.from_price - b.from_price);
  if (!list.length) return null;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (fuelPrice >= b.from_price && fuelPrice <= b.to_price) return { factor: b.factor, index: bands.indexOf(b), outside: null };
    // khoảng hở giữa 2 dòng (vd 21,999.5): lấy dòng dưới
    if (i + 1 < list.length && fuelPrice > b.to_price && fuelPrice < list[i + 1].from_price) return { factor: b.factor, index: bands.indexOf(b), outside: null };
  }
  if (fuelPrice < list[0].from_price)
    return {
      factor: list[0].factor,
      index: bands.indexOf(list[0]),
      outside: "below",
    };
  const last = list[list.length - 1];
  return { factor: last.factor, index: bands.indexOf(last), outside: "above" };
}

/** Vị trí khoảng: dòng đầu tiên có giá trị <= cận trên */
function bandIndex<T>(bands: T[], value: number, to: (b: T) => number): number {
  if (!(value >= 0)) return -1;
  // Khoảng ghi 15.001 - 25: 15.0005 km vẫn thuộc dòng 15.001 - 25 (dòng đầu tiên có cận trên >= giá trị)
  for (let i = 0; i < bands.length; i++) if (value <= to(bands[i]) + 1e-9) return i;
  return -1;
}

export type TruckQuote = {
  distanceIndex: number;
  weightIndex: number;
  /** Giá trong bảng = đơn giá chưa dầu */
  cardPrice: number | null;
  /** Đơn giá chưa dầu (= giá trong bảng) */
  unitPrice: number | null;
  /** % hỗ trợ dầu áp dụng */
  fuelPct: number;
  /** Cước = Đơn giá × (1 + % dầu) */
  freight: number | null;
  loadingFee: number | null;
  warnings: string[];
};

export function quoteTruck(
  card: Pick<TruckRateCard, "distance_bands" | "weight_bands" | "prices" | "fuel_bands" | "default_fuel_pct">,
  input: { km: number | null; tons: number | null; fuelPrice?: number | null },
): TruckQuote {
  const warnings: string[] = [];
  const di = input.km === null ? -1 : bandIndex(card.distance_bands, input.km, (b) => b.to_km);
  const wi = input.tons === null ? -1 : bandIndex(card.weight_bands, input.tons, (b) => b.to_ton);
  if (input.km !== null && di < 0) {
    const max = card.distance_bands.at(-1)?.to_km;
    warnings.push(max !== undefined && input.km > max ? `Quãng đường vượt bảng giá (tối đa ${max} km).` : "Quãng đường không hợp lệ.");
  }
  if (input.tons !== null && wi < 0) {
    const max = card.weight_bands.at(-1)?.to_ton;
    warnings.push(max !== undefined && input.tons > max ? `Trọng lượng vượt bảng giá (tối đa ${max} tấn).` : "Trọng lượng không hợp lệ.");
  }
  let fuelPct = card.default_fuel_pct || 0;
  if (input.fuelPrice) {
    const f = fuelFactor(card.fuel_bands, input.fuelPrice);
    if (f) {
      fuelPct = Math.round((f.factor - 1) * 100 * 1000) / 1000;
      if (f.outside === "below") warnings.push("Giá dầu thấp hơn bảng hệ số: lấy hệ số thấp nhất.");
      if (f.outside === "above") warnings.push("Giá dầu cao hơn bảng hệ số: lấy hệ số cao nhất.");
    } else warnings.push("Chưa có bảng hệ số hỗ trợ dầu: dùng % dầu mặc định của bảng giá.");
  }
  const raw = di >= 0 && wi >= 0 ? card.prices[di]?.[wi] : null;
  const cardPrice = typeof raw === "number" && Number.isFinite(raw) ? raw : null;
  if (di >= 0 && wi >= 0 && cardPrice === null) warnings.push("Ô giá này chưa có giá.");
  const unitPrice = cardPrice;
  const freight = unitPrice === null ? null : round0(unitPrice * (1 + fuelPct / 100));
  const loadingFee = wi >= 0 ? (card.weight_bands[wi].loading_fee ?? null) : null;
  return {
    distanceIndex: di,
    weightIndex: wi,
    cardPrice,
    unitPrice: unitPrice === null ? null : round0(unitPrice),
    fuelPct,
    freight,
    loadingFee,
    warnings,
  };
}

/** Kiểm tra bảng giá trước khi lưu: trả về danh sách lỗi (rỗng = hợp lệ) */
export function validateCard(card: TruckRateCard): string[] {
  const errs: string[] = [];
  if (!card.name.trim()) errs.push("Chưa nhập tên bảng giá.");
  if (isZoneCard(card)) {
    if (!(card.default_fuel_pct >= 0 && card.default_fuel_pct <= 100)) errs.push("% hỗ trợ dầu mặc định phải từ 0 đến 100.");
    const zones = card.zone_rates ?? [];
    if (!zones.length) errs.push("Chưa có dòng khu vực giao nào.");
    zones.forEach((z, i) => {
      if (!z.destination.trim()) errs.push(`Dòng ${i + 1}: chưa nhập khu vực giao.`);
      if (z.price !== null && !(z.price >= 0)) errs.push(`Dòng ${i + 1}: đơn giá không hợp lệ.`);
    });
    if (card.min_tons !== null && card.min_tons !== undefined && !(card.min_tons >= 0)) errs.push("Số tấn tối thiểu không hợp lệ.");
    card.fuel_bands.forEach((b, i) => {
      if (!Number.isFinite(b.from_price) || !Number.isFinite(b.to_price) || b.to_price < b.from_price) errs.push(`Giá dầu dòng ${i + 1}: "từ" phải nhỏ hơn hoặc bằng "đến".`);
      if (i > 0 && b.from_price < card.fuel_bands[i - 1].to_price) errs.push(`Giá dầu dòng ${i + 1} chồng lên dòng trên.`);
      if (!(b.factor > 0)) errs.push(`Hệ số dầu dòng ${i + 1} không hợp lệ.`);
    });
    return errs;
  }
  if (!card.distance_bands.length) errs.push("Chưa có khoảng km nào.");
  if (!card.weight_bands.length) errs.push("Chưa có trọng tải nào.");
  if (!(card.default_fuel_pct >= 0 && card.default_fuel_pct <= 100)) errs.push("% hỗ trợ dầu mặc định phải từ 0 đến 100.");
  const asc = <T>(list: T[], from: (b: T) => number, to: (b: T) => number, what: string) => {
    list.forEach((b, i) => {
      if (!Number.isFinite(from(b)) || !Number.isFinite(to(b)) || to(b) < from(b)) errs.push(`${what} dòng ${i + 1}: "từ" phải nhỏ hơn hoặc bằng "đến".`);
      if (i > 0 && from(b) < to(list[i - 1])) errs.push(`${what} dòng ${i + 1} chồng lên dòng trên.`);
    });
  };
  asc(
    card.distance_bands,
    (b) => b.from_km,
    (b) => b.to_km,
    "Khoảng km",
  );
  asc(
    card.weight_bands,
    (b) => b.from_ton,
    (b) => b.to_ton,
    "Trọng tải",
  );
  asc(
    card.fuel_bands,
    (b) => b.from_price,
    (b) => b.to_price,
    "Giá dầu",
  );
  card.fuel_bands.forEach((b, i) => {
    if (!(b.factor > 0)) errs.push(`Hệ số dầu dòng ${i + 1} không hợp lệ.`);
  });
  if (card.prices.length !== card.distance_bands.length) errs.push("Số dòng giá không khớp số khoảng km.");
  card.prices.forEach((row, i) => {
    if (row.length !== card.weight_bands.length) errs.push(`Dòng giá ${i + 1} không đủ cột trọng tải.`);
    row.forEach((v, j) => {
      if (v !== null && !(v >= 0)) errs.push(`Giá dòng ${i + 1}, cột ${j + 1} không hợp lệ.`);
    });
  });
  return errs;
}

// -----------------------------------------------------------------------------
// Đọc file Excel theo mẫu BANG_GIA_NOI_BO.xlsx
// -----------------------------------------------------------------------------

/** Ô Excel đã đọc: số, chữ, hoặc công thức chưa có kết quả lưu sẵn */
export type GridCell = string | number | null | { formula: string };
export type Grid = GridCell[][];

const colIndex = (letters: string) =>
  letters
    .toUpperCase()
    .split("")
    .reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/** Tính công thức đơn giản dạng =B30+4000, =B18+0.001, =A5, =B3*1.2 (đủ cho mẫu bảng giá) */
export function resolveGrid(grid: Grid): (string | number | null)[][] {
  const memo = new Map<string, string | number | null>();
  const get = (r: number, c: number, depth = 0): string | number | null => {
    const key = `${r}:${c}`;
    if (memo.has(key)) return memo.get(key)!;
    const v = grid[r]?.[c] ?? null;
    let out: string | number | null;
    if (v !== null && typeof v === "object") {
      out = depth > 50 ? null : evalFormula(v.formula, (rr, cc) => get(rr, cc, depth + 1));
    } else out = v;
    memo.set(key, out);
    return out;
  };
  return grid.map((row, r) => row.map((_, c) => get(r, c)));
}

function evalFormula(f: string, get: (r: number, c: number) => string | number | null): number | null {
  const m = /^=?\s*\$?([A-Z]{1,3})\$?(\d+)\s*(?:([+\-*/])\s*(-?\d+(?:\.\d+)?))?\s*$/i.exec(f);
  if (!m) return null;
  const base = toNum(get(Number(m[2]) - 1, colIndex(m[1])));
  if (base === null) return null;
  if (!m[3]) return base;
  const k = Number(m[4]);
  switch (m[3]) {
    case "+":
      return base + k;
    case "-":
      return base - k;
    case "*":
      return base * k;
    default:
      return k === 0 ? null : base / k;
  }
}

export function toNum(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const s = v.trim().replace(/,/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const norm = (v: unknown) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

function findCell(grid: (string | number | null)[][], re: RegExp, startRow = 0): { r: number; c: number } | null {
  for (let r = startRow; r < grid.length; r++) {
    const row = grid[r] ?? [];
    for (let c = 0; c < row.length; c++) if (typeof row[c] === "string" && re.test(norm(row[c]))) return { r, c };
  }
  return null;
}

/** "Dưới 2.5 tấn" → 0..2.5; "2.5 - 3.5 tấn" → 2.5..3.5; "5.0 tấn - 6.0 tấn" → 5..6 */
export function parseWeightLabel(label: string): { from: number; to: number } | null {
  const s = norm(label).replace(/tan/g, "");
  const below = /^(duoi|<)\s*(\d+(?:\.\d+)?)/.exec(s);
  if (below) return { from: 0, to: Number(below[2]) };
  const range = /(\d+(?:\.\d+)?)\s*(?:-|den|–)\s*(\d+(?:\.\d+)?)/.exec(s);
  if (range) return { from: Number(range[1]), to: Number(range[2]) };
  const above = /^(tren|>)\s*(\d+(?:\.\d+)?)/.exec(s);
  if (above) return { from: Number(above[2]), to: 999 };
  return null;
}

export type ParsedCard = { card: TruckRateCard; warnings: string[] };

/** Đọc một sheet theo mẫu: bảng cước (Từ (KM) / Đến (KM) / Khoảng cách / các cột trọng tải), bảng phí bốc xếp, bảng hỗ trợ dầu */
export function parseRateSheet(rawGrid: Grid, opts: { sheetName?: string; fileName?: string; today: string }): ParsedCard {
  const grid = resolveGrid(rawGrid);
  const warnings: string[] = [];
  const head = findCell(grid, /^tu\s*\(?km\)?$/);
  if (!head) throw new Error('Không thấy bảng cước: cần ô tiêu đề "Từ (KM)" như file mẫu.');

  // Tiêu đề (số % ghi trong tiêu đề KHÔNG dùng: giá trong bảng là đơn giá chưa dầu)
  let title = "";
  for (let r = head.r - 1; r >= 0 && !title; r--) {
    const t = (grid[r] ?? []).find((v) => typeof v === "string" && v.trim());
    if (typeof t === "string") title = t.trim();
  }

  // Cột trọng tải: các ô có chữ bên phải cột "Khoảng cách"
  const hr = grid[head.r];
  const labelCol = head.c + 2;
  const weightCols: number[] = [];
  for (let c = labelCol + 1; c < hr.length; c++) {
    if (typeof hr[c] === "string" && String(hr[c]).trim()) weightCols.push(c);
    else if (weightCols.length) break;
  }
  if (!weightCols.length) throw new Error('Không thấy các cột trọng tải bên phải cột "Khoảng cách".');

  const distance_bands: DistanceBand[] = [];
  const prices: (number | null)[][] = [];
  for (let r = head.r + 1; r < grid.length; r++) {
    const row = grid[r] ?? [];
    const from = toNum(row[head.c]);
    const to = toNum(row[head.c + 1]);
    if (from === null || to === null) break;
    const label = typeof row[labelCol] === "string" && String(row[labelCol]).trim() ? String(row[labelCol]).trim() : `Từ ${from} - ${to} KM`;
    distance_bands.push({ from_km: from, to_km: to, label });
    prices.push(weightCols.map((c) => toNum(row[c])));
  }
  if (!distance_bands.length) throw new Error("Bảng cước chưa có dòng khoảng km nào.");

  // Bảng phí bốc xếp theo trọng tải (nếu có)
  type Load = {
    from: number | null;
    to: number | null;
    label: string;
    fee: number | null;
  };
  const loads: Load[] = [];
  const lh = findCell(grid, /^tu\s*\(?tan\)?$/);
  if (lh) {
    const lhr = grid[lh.r];
    let feeCol = -1;
    for (let c = lh.c + 1; c < lhr.length; c++) if (/boc xep/.test(norm(lhr[c]))) feeCol = c;
    for (let r = lh.r + 1; r < grid.length; r++) {
      const row = grid[r] ?? [];
      const to = toNum(row[lh.c + 1]);
      const label = typeof row[lh.c + 2] === "string" ? String(row[lh.c + 2]).trim() : "";
      if (to === null && !label) break;
      if (to === null) continue;
      loads.push({
        from: toNum(row[lh.c]),
        to,
        label,
        fee: feeCol >= 0 ? toNum(row[feeCol]) : null,
      });
    }
  } else warnings.push('Không thấy bảng phí bốc xếp (ô "Từ (Tấn)"): để trống phí bốc xếp.');

  const weight_bands: WeightBand[] = weightCols.map((c, j) => {
    const label = String(hr[c]).trim();
    const byLabel = loads.find((l) => l.label && norm(l.label) === norm(label));
    const l = byLabel ?? (loads.length === weightCols.length ? loads[j] : undefined);
    const parsed = parseWeightLabel(label);
    let from = l?.from ?? null;
    let to = l?.to ?? null;
    if (to === null && parsed) to = parsed.to;
    if (from === null && parsed) from = j === 0 ? parsed.from : parsed.from + 0.001;
    if (to === null || from === null) {
      warnings.push(`Không hiểu trọng tải "${label}": cần sửa "từ/đến" bằng tay.`);
      from = from ?? 0;
      to = to ?? 0;
    }
    return { from_ton: from, to_ton: to, label, loading_fee: l?.fee ?? null };
  });

  // Hệ số hỗ trợ dầu theo giá dầu
  const fuel_bands: FuelBand[] = [];
  const fh = findCell(grid, /^tu\s*\(?(vnd|dong|d)\)?$/);
  if (fh) {
    for (let r = fh.r + 1; r < grid.length; r++) {
      const row = grid[r] ?? [];
      const from = toNum(row[fh.c]);
      const to = toNum(row[fh.c + 1]);
      let f = toNum(row[fh.c + 2]);
      if (from === null || to === null || f === null) break;
      if (f >= 3)
        f = 1 + f / 100; // ghi 20 (%) thay vì 1.2
      else if (f < 0.9) f = 1 + f; // ghi 0.2 thay vì 1.2
      fuel_bands.push({
        from_price: from,
        to_price: to,
        factor: Math.round(f * 10000) / 10000,
      });
    }
  } else warnings.push('Không thấy bảng hệ số hỗ trợ dầu (ô "Từ (VNĐ)").');

  return {
    card: {
      id: null,
      name: title || opts.sheetName || "Bảng giá xe tải",
      default_fuel_pct: 0,
      distance_bands,
      weight_bands,
      prices,
      fuel_bands,
      effective_from: opts.today,
      effective_to: null,
      status: "active",
      notes: opts.fileName ? `Nhập từ file ${opts.fileName}${opts.sheetName ? ` (sheet ${opts.sheetName})` : ""}.` : null,
      source_file: opts.fileName ?? null,
    },
    warnings,
  };
}

/** Bảng giá trống để bắt đầu (cùng khung km/tấn với bảng đang có nếu đưa vào) */
export function blankCard(today: string, like?: TruckRateCard | null, kind: CardKind = "km_ton"): TruckRateCard {
  if (like ? isZoneCard(like) : kind === "zone_ton") {
    return {
      id: null,
      name: like ? `${like.name} (bản sao)` : "Bảng giá xe tải theo khu vực mới",
      card_kind: "zone_ton",
      customer_id: like?.customer_id ?? null,
      customer_name: like?.customer_name ?? null,
      default_fuel_pct: like?.default_fuel_pct ?? 0,
      min_tons: like ? (like.min_tons ?? null) : 4,
      zone_rates: like?.zone_rates?.map((z) => ({ ...z })) ?? [{ pickup: "", destination: "", price: null }],
      distance_bands: [],
      weight_bands: [],
      prices: [],
      fuel_bands: like?.fuel_bands.map((b) => ({ ...b })) ?? [],
      effective_from: today,
      effective_to: null,
      status: "active",
      notes: like?.notes ?? null,
      source_file: null,
    };
  }
  const distance_bands = like?.distance_bands.map((b) => ({ ...b })) ?? [{ from_km: 0, to_km: 15, label: "Từ 0 - 15 KM" }];
  const weight_bands = like?.weight_bands.map((b) => ({ ...b })) ?? [{ from_ton: 0, to_ton: 2.5, label: "Dưới 2.5 tấn", loading_fee: null }];
  return {
    id: null,
    name: like ? `${like.name} (bản sao)` : "Bảng giá xe tải mới",
    card_kind: "km_ton",
    customer_id: like?.customer_id ?? null,
    customer_name: like?.customer_name ?? null,
    default_fuel_pct: like?.default_fuel_pct ?? 0,
    distance_bands,
    weight_bands,
    prices: like ? like.prices.map((r) => [...r]) : distance_bands.map(() => weight_bands.map(() => null)),
    fuel_bands: like?.fuel_bands.map((b) => ({ ...b })) ?? [],
    effective_from: today,
    effective_to: null,
    status: "active",
    notes: null,
    source_file: null,
  };
}

// -----------------------------------------------------------------------------
// Đọc file báo giá theo khu vực giao (mẫu BẢNG CƯỚC VẬN CHUYỂN XE TẢI.xlsx, SQL 9050):
// cột Địa điểm lấy hàng / Địa điểm giao hàng / Đơn vị tính / Giá tiền/tấn, các cột "Giá sau x%" theo giá dầu.
// -----------------------------------------------------------------------------

/** "Từ 22.000 - 25.000" → 22000..25000; "Trên 30.000 - 34.000" → 30001..34000; "Từ 19.250" → 19250..null */
export function parseFuelLabel(label: string): { from: number; to: number | null } | null {
  const s = norm(label);
  const nums = [...s.matchAll(/\d{1,3}(?:[.,]\d{3})+|\d+/g)].map((m) => Number(m[0].replace(/[.,]/g, "")));
  if (!nums.length) return null;
  const above = /^(tren|>)/.test(s);
  return {
    from: above ? nums[0] + 1 : nums[0],
    to: nums.length > 1 ? nums[1] : null,
  };
}

/** Đọc một sheet báo giá theo khu vực giao; không phải mẫu này thì báo lỗi */
export function parseZoneSheet(rawGrid: Grid, opts: { sheetName?: string; fileName?: string; today: string }): ParsedCard {
  const grid = resolveGrid(rawGrid);
  const warnings: string[] = [];
  const head = findCell(grid, /gia tien\s*\/?\s*tan/);
  if (!head) throw new Error('Không thấy cột "Giá tiền/tấn".');
  const hr = grid[head.r] ?? [];
  const colOf = (re: RegExp) => hr.findIndex((v) => typeof v === "string" && re.test(norm(v)));
  const destCol = colOf(/dia diem giao/);
  const pickCol = colOf(/dia diem lay/);
  if (destCol < 0) throw new Error('Không thấy cột "Địa điểm giao hàng".');

  const zone_rates: ZoneRate[] = [];
  let pickup = "";
  for (let r = head.r + 1; r < grid.length; r++) {
    const row = grid[r] ?? [];
    if (row.some((v) => typeof v === "string" && /^ghi chu/.test(norm(v)))) break;
    if (pickCol >= 0 && typeof row[pickCol] === "string" && String(row[pickCol]).trim()) {
      const p = String(row[pickCol]).replace(/\s+/g, " ").trim();
      // "LONG AN" → "Long An"
      pickup = p === p.toUpperCase() ? p.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase()) : p;
    }
    const dest =
      typeof row[destCol] === "string"
        ? String(row[destCol])
            .replace(/\s*,\s*/g, ", ")
            .replace(/\s+/g, " ")
            .trim()
            .replace(/^[,\s]+|[,\s]+$/g, "")
        : "";
    const price = toNum(row[head.c]);
    if (!dest || price === null) continue;
    zone_rates.push({ pickup, destination: dest, price: Math.round(price) });
  }
  if (!zone_rates.length) throw new Error("Bảng giá theo khu vực chưa có dòng nào.");

  // Hệ số dầu: dòng "Giá dầu" (khoảng giá) + dòng "% tăng" (Mốc chuẩn, 8%, 12%…)
  const fuel_bands: FuelBand[] = [];
  const fh = findCell(grid, /^gia dau$/);
  const ph = findCell(grid, /^% ?tang$/);
  if (fh) {
    const fr = grid[fh.r] ?? [];
    const pr = ph ? (grid[ph.r] ?? []) : [];
    const raw: { from: number; to: number | null; pct: number }[] = [];
    for (let c = fh.c + 1; c < fr.length; c++) {
      if (typeof fr[c] !== "string" || /gia sau/.test(norm(fr[c]))) continue;
      const band = parseFuelLabel(String(fr[c]));
      if (!band) continue;
      const pv = pr[c];
      let pct: number | null = null;
      if (typeof pv === "number") pct = pv < 1 ? pv * 100 : pv;
      else if (typeof pv === "string") pct = /moc chuan/.test(norm(pv)) ? 0 : toNum(pv.replace("%", ""));
      if (pct === null) {
        const m = /(\d+(?:\.\d+)?)\s*%/.exec(String(fr[c + 1] ?? ""));
        pct = m ? Number(m[1]) : raw.length ? null : 0;
      }
      if (pct === null) {
        warnings.push(`Không đọc được % dầu của khoảng "${fr[c]}".`);
        continue;
      }
      raw.push({ ...band, pct });
    }
    raw.forEach((b, i) => {
      const prev = fuel_bands.at(-1);
      let from = b.from;
      if (prev && from <= prev.to_price) from = prev.to_price + 1;
      const to = b.to ?? (raw[i + 1] ? raw[i + 1].from - 1 : from + 3999);
      fuel_bands.push({
        from_price: from,
        to_price: Math.max(to, from),
        factor: Math.round((1 + b.pct / 100) * 10000) / 10000,
      });
    });
  } else warnings.push('Không thấy dòng "Giá dầu": chưa có hệ số hỗ trợ dầu.');

  // Ghi chú, số tấn tối thiểu, ngày báo giá
  const texts = grid.flat().filter((v): v is string => typeof v === "string");
  const noteLines = texts.filter((t) => /^\s*-/.test(t)).map((t) => t.trim());
  let min_tons: number | null = null;
  for (const t of noteLines) {
    const m = /(?:nho hon|duoi)\s*(\d+(?:\.\d+)?)\s*tan/.exec(norm(t));
    if (m) min_tons = Number(m[1]);
  }
  let effective_from = opts.today;
  for (const t of texts) {
    const m = /ngay\s*(\d{1,2})\s*thang\s*(\d{1,2})\s*nam\s*(\d{4})/.exec(norm(t));
    if (m) effective_from = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }

  return {
    card: {
      id: null,
      name: opts.sheetName?.trim() || "Bảng giá xe tải theo khu vực",
      card_kind: "zone_ton",
      default_fuel_pct: 0,
      min_tons,
      zone_rates,
      distance_bands: [],
      weight_bands: [],
      prices: [],
      fuel_bands,
      effective_from,
      effective_to: null,
      status: "active",
      notes: [opts.fileName ? `Nhập từ file ${opts.fileName}${opts.sheetName ? ` (sheet ${opts.sheetName.trim()})` : ""}.` : "", ...noteLines].filter(Boolean).join("\n").slice(0, 2000) || null,
      source_file: opts.fileName ?? null,
    },
    warnings,
  };
}
