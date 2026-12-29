// Quản lý chuyến rút gọn cho tài khoản khách (SQL 9053, view customer_trip_list).
// Chỉ có cột khách được xem: KHÔNG có tài xế, nhà xe 3PL, cước. Dùng chung máy chủ và trình duyệt.
import { formatNumber } from "@/lib/format";
import { statementRouteLabel } from "@/lib/freight-statement";

export const CUSTOMER_TRIPS_TABLE_KEY = "customer_trips";

export type CustomerTripItem = {
  item_code: string | null;
  item_name: string | null;
  quantity: number | null;
  unit: string | null;
  weight_kg: number | null;
  bags: number | null;
};

/** Một dòng của view customer_trip_list */
export type CustomerTripDbRow = {
  id: string;
  shipment_code: string;
  order_code: string | null;
  customer_id: string | null;
  customer_code: string | null;
  customer_name: string | null;
  pickup_at: string | null;
  expected_delivery_at: string | null;
  delivered_at: string | null;
  pickup_name: string | null;
  delivery_name: string | null;
  /** Mã giao hàng (SQL 9071) */
  delivery_code?: string | null;
  empty_return_name: string | null;
  vehicle_type_name: string | null;
  plate_number: string | null;
  container_no: string | null;
  status: string;
  load_group_id: string | null;
  goods_items: CustomerTripItem[] | null;
};

/** Dòng trên bảng (đơn ghép chung xe gộp 1 dòng) */
export type CustomerTripRow = {
  id: string;
  shipment_code: string;
  order_code: string;
  customer_id: string | null;
  customer_code: string;
  customer_name: string;
  pickup_at: string | null;
  delivery_date: string | null;
  delivered_at: string | null;
  pickup_name: string;
  delivery_name: string;
  empty_return_name: string;
  route: string;
  vehicle_type_name: string;
  plate_number: string;
  container_no: string;
  status: string;
  status_label: string;
  goods: string;
  total_bags: number | null;
  total_kg: number | null;
};

/** Tình trạng vận chuyển theo cách nói với khách (không lộ bước nội bộ: tài xế nhận, quyết toán) */
export const CUSTOMER_TRIP_STATUS: { value: string; label: string; tone: "gray" | "blue" | "purple" | "green" }[] = [
  { value: "cho_xep_xe", label: "Chờ xếp xe", tone: "gray" },
  { value: "da_xep_xe", label: "Đã xếp xe", tone: "blue" },
  { value: "dang_van_chuyen", label: "Đang vận chuyển", tone: "purple" },
  { value: "da_giao", label: "Đã giao", tone: "green" },
];

export function customerTripStatus(status: string): (typeof CUSTOMER_TRIP_STATUS)[number] {
  const v =
    status === "in_transit"
      ? "dang_van_chuyen"
      : status === "driver_completed" || status === "closed"
        ? "da_giao"
        : status === "assigned" || status === "accepted"
          ? "da_xep_xe"
          : "cho_xep_xe";
  return CUSTOMER_TRIP_STATUS.find((s) => s.value === v)!;
}

const clean = (v: string | null | undefined) => String(v ?? "").trim();

/** "ENI1998SS – Nhựa HDPE – 220 bao (5,500 KG)" */
export function goodsLine(i: CustomerTripItem): string {
  const unit = clean(i.unit);
  const isBag = /^(bao|bag|bags)$/i.test(unit);
  const bags = i.bags ?? (isBag ? i.quantity : null);
  const qty = i.quantity !== null && i.quantity !== undefined ? `${formatNumber(Number(i.quantity))}${unit ? ` ${unit}` : ""}` : "";
  let amount = "";
  if (bags !== null && bags !== undefined) amount = `${formatNumber(Number(bags))} bao${qty && !isBag ? ` (${qty})` : ""}`;
  else amount = qty;
  return [clean(i.item_code), clean(i.item_name), amount].filter(Boolean).join(" – ");
}

const sumOrNull = (vals: (number | null | undefined)[]) => {
  const xs = vals.filter((v): v is number => v !== null && v !== undefined && !Number.isNaN(Number(v))).map(Number);
  return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100 : null;
};

const joinDistinct = (vals: string[], sep: string) => [...new Set(vals.map((v) => v.trim()).filter(Boolean))].join(sep);

/** Đổi dòng CSDL thành dòng bảng; các chuyến cùng load_group_id (ghép chung xe) gộp thành 1 dòng */
export function buildCustomerTripRows(list: CustomerTripDbRow[]): CustomerTripRow[] {
  const groups: CustomerTripDbRow[][] = [];
  const byGroup = new Map<string, CustomerTripDbRow[]>();
  for (const r of list) {
    if (!r.load_group_id) {
      groups.push([r]);
      continue;
    }
    const g = byGroup.get(r.load_group_id);
    if (g) g.push(r);
    else {
      const ng = [r];
      byGroup.set(r.load_group_id, ng);
      groups.push(ng);
    }
  }
  return groups.map((g) => {
    const first = g[0];
    const items = g.flatMap((r) => r.goods_items ?? []);
    const st = customerTripStatus(first.status);
    return {
      id: first.id,
      shipment_code: joinDistinct(g.map((r) => r.shipment_code), " + "),
      order_code: joinDistinct(g.map((r) => clean(r.order_code)), " + "),
      customer_id: first.customer_id,
      customer_code: joinDistinct(g.map((r) => clean(r.customer_code)), ", "),
      customer_name: joinDistinct(g.map((r) => clean(r.customer_name)), ", "),
      pickup_at: first.pickup_at,
      delivery_date: first.expected_delivery_at ?? first.delivered_at ?? null,
      delivered_at: first.delivered_at,
      pickup_name: joinDistinct(g.map((r) => clean(r.pickup_name)), " + "),
      delivery_name: joinDistinct(g.map((r) => clean(r.delivery_name)), " + "),
      empty_return_name: joinDistinct(g.map((r) => clean(r.empty_return_name)), " + "),
      route: joinDistinct(g.map((r) => statementRouteLabel(r)), " | "),
      vehicle_type_name: clean(first.vehicle_type_name),
      plate_number: clean(first.plate_number),
      container_no: joinDistinct(g.map((r) => clean(r.container_no)), ", "),
      status: st.value,
      status_label: st.label,
      goods: items.map(goodsLine).filter(Boolean).join("\n"),
      total_bags: sumOrNull(items.map((i) => i.bags)),
      total_kg: sumOrNull(items.map((i) => i.weight_kg)),
    };
  });
}
