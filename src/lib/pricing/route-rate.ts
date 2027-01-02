/** Giá theo tuyến (SQL 9076): cước thu khách và cước trả nhà xe 3PL, đơn giá CHƯA hỗ trợ dầu */
export type RateKind = "customer" | "carrier";

export type RouteRate = {
  id: string;
  rate_kind: RateKind;
  party_id: string;
  party_name: string;
  pickup_location_id: string;
  pickup_name: string;
  delivery_location_id: string;
  delivery_name: string;
  empty_return_location_id: string | null;
  empty_return_name: string | null;
  vehicle_class: "cont" | "truck";
  container_size: string | null;
  max_tons: number | null;
  pricing_unit: "trip" | "ton";
  unit_price: number;
  fuel_pct: number | null;
  source: string;
  trip_count: number;
  price_min: number | null;
  price_max: number | null;
  last_trip_date: string | null;
  last_shipment_code: string | null;
  status: "active" | "inactive";
  notes: string | null;
};

/** Một dòng giá lấy từ chuyến đã chạy, kèm giá đang có trong bảng */
export type TripRate = Omit<RouteRate, "id" | "party_id" | "unit_price" | "fuel_pct" | "source" | "status" | "notes"> & {
  customer_id: string | null;
  supplier_id: string | null;
  last_price: number;
  common_price: number;
  price_count: number;
  current_id: string | null;
  current_price: number | null;
  current_unit: string | null;
  current_source: string | null;
};

/** Chuyến còn trống cước thu khách hoặc cước trả 3PL */
export type PendingTrip = {
  id: string;
  shipment_code: string;
  trip_date: string;
  customer_name: string | null;
  carrier_name: string | null;
  pickup_name: string | null;
  delivery_name: string | null;
  empty_return_name: string | null;
  container_no: string | null;
  plate_number: string | null;
  tons: number | null;
  vehicle_class: string | null;
  need_customer: boolean;
  need_carrier: boolean;
  customer_price: number | null;
  customer_unit: string | null;
  carrier_price: number | null;
  carrier_unit: string | null;
};

/** Giá theo tuyến gợi ý cho chuyến đang nhập trên form */
export type RateHint = { unit_price: number; pricing_unit: "trip" | "ton"; fuel_pct: number | null; trip_count: number; last_trip_date: string | null };
export type RateHints = { customer?: RateHint; carrier?: RateHint; customer_prices?: number; carrier_prices?: number };

/** Bậc trọng tải xe tải, giống private.ton_band trong SQL 9076 */
export const TON_BANDS: { value: number; label: string }[] = [
  { value: 2.5, label: "Đến 2.5 tấn" },
  { value: 3.5, label: "2.5 - 3.5 tấn" },
  { value: 5, label: "3.5 - 5 tấn" },
  { value: 6, label: "5 - 6 tấn" },
  { value: 8, label: "6 - 8 tấn" },
  { value: 10, label: "8 - 10 tấn" },
  { value: 15, label: "10 - 15 tấn" },
  { value: 20, label: "15 - 20 tấn" },
  { value: 999, label: "Trên 20 tấn" },
];

/** Cột Loại xe: "Cont", "Cont 40'", "Xe tải 3.5 - 5 tấn" */
export function rateVehicleLabel(r: { vehicle_class: string; container_size: string | null; max_tons: number | null }): string {
  if (r.vehicle_class === "cont") return r.container_size ? `Cont ${r.container_size}'` : "Cont";
  if (r.max_tons === null) return "Xe tải, mọi trọng tải";
  if (r.max_tons === 0) return "Xe tải, chưa rõ tấn";
  return `Xe tải ${(TON_BANDS.find((b) => b.value === r.max_tons)?.label ?? `đến ${r.max_tons} tấn`).replace(/^Đ/, "đ").replace(/^T/, "t")}`;
}
export const rateUnitLabel = (u: string | null) => (u === "ton" ? "tấn" : "chuyến");
export const rateRouteLabel = (r: { pickup_name: string | null; delivery_name: string | null; empty_return_name: string | null }) =>
  [r.pickup_name, r.delivery_name, r.empty_return_name].filter(Boolean).join(" → ");

/** So với bảng giá: tuyến mới, giá khác, hoặc đã khớp */
export const tripRateState = (r: Pick<TripRate, "current_id" | "current_price" | "current_unit" | "last_price" | "pricing_unit">): "new" | "diff" | "same" =>
  !r.current_id ? "new" : r.current_price === r.last_price && r.current_unit === r.pricing_unit ? "same" : "diff";
