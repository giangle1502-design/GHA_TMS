import Link from "next/link";
import { AlertTriangle, Clock, FileText, MapPin, Navigation, Phone, Receipt, Truck } from "lucide-react";
import { anonClient, driverLinkToken } from "@/lib/driver-link/server";
import { formatDate, formatDateTime, formatNumber, formatVND } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { pickDriverView } from "@/lib/driver-view";
import { parseDriverAppSettings, type DriverAppSettings } from "@/lib/driver-link/settings";
import { PlateForm } from "./plate-form";
import { AcceptButton, ChangeVehicleButton, CompleteButton, FindNextButton, StartButton } from "./trip-actions";
import { AddExpenseButton, AddSheetButton, type ChiHo, type ExpenseCategory } from "./expense-forms";
import { ContainerCard, type ContainerInfo } from "./container-card";
import { formatContainerNo } from "@/lib/container-no";
import { directionsUrl } from "@/lib/maps-link";
import { chiHoListState, type ChiHoListItem } from "@/lib/chi-ho";
import { DriverTopTabs } from "./top-tabs";

export const dynamic = "force-dynamic";

const STATUS: Record<string, { label: string; variant: "warning" | "success" | "secondary" | "info" }> = {
  assigned: { label: "Chờ nhận", variant: "warning" },
  accepted: { label: "Đã nhận", variant: "info" },
  in_transit: { label: "Đang chạy", variant: "info" },
  driver_completed: { label: "Đã xong", variant: "success" },
  closed: { label: "Đã đóng", variant: "secondary" },
};

type ExtraPickup = { shipment_id: string; stop_no: number; name: string; address: string | null; contact: string | null; phone: string | null; maps_url: string | null; gate_instructions: string | null };

type Trip = {
  shipment_id: string;
  shipment_code: string;
  status: string;
  pickup_at: string;
  expected_delivery_at: string | null;
  plate_number: string | null;
  vehicle_type_name: string | null;
  quantity: number | null;
  notes: string | null;
  pickup_name: string;
  pickup_address: string;
  pickup_contact: string | null;
  pickup_phone: string | null;
  pickup_maps_url: string | null;
  pickup_gate_instructions: string | null;
  delivery_name: string;
  delivery_address: string;
  delivery_contact: string | null;
  delivery_phone: string | null;
  delivery_maps_url: string | null;
  delivery_gate_instructions: string | null;
  driver_name: string;
  accepted_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  delivery_result: string | null;
  photo_count: number;
  expense_declaration: "none" | "has" | null;
  expense_count: number;
  expense_total: number;
  outsourced: boolean;
  /** Đơn yêu cầu chụp chứng từ (0054) */
  pod_photo_required?: boolean;
  /** Số ảnh phiếu chi phí đã gửi */
  sheet_count?: number;
  /** Thứ tự chuyến của xe trong ngày (điều phối nhập khi xe chạy nhiều chuyến cùng ngày) */
  vehicle_day_order?: number | null;
  /** Thứ tự chuyến dùng để nhận chuyến (thứ tự của xe trong ngày hoặc từ kế hoạch) */
  trip_rank?: number | null;
  /** Chuyến cùng ngày có thứ tự nhỏ hơn còn chờ nhận: phải nhận chuyến đó trước */
  wait_for_code?: string | null;
  wait_for_rank?: number | null;
  empty_return_name?: string | null;
  empty_return_address?: string | null;
  offroute_return_name?: string | null;
  offroute_return_address?: string | null;
  /** Điểm nhận 2, 3... theo thứ tự chạy (SQL 9073) */
  extra_pickups?: ExtraPickup[];
  /** Trả rỗng & cược cont (chuyến chở container, xe nội bộ) */
  container?: ContainerInfo | null;
  /** Hình thức giao (Pallet / Xá…) và hàng hóa của chuyến (9021) */
  delivery_method?: string | null;
  goods?: Goods[];
  /** Đơn ghép chung một xe (9035) + liên hệ / bản đồ điểm hạ rỗng (9044) */
  load_group_id?: string | null;
  empty_return_contact?: string | null;
  empty_return_phone?: string | null;
  empty_return_maps_url?: string | null;
  empty_return_gate_instructions?: string | null;
  offroute_return_contact?: string | null;
  offroute_return_phone?: string | null;
  offroute_return_maps_url?: string | null;
  offroute_return_gate_instructions?: string | null;
  /** Đơn có tick "Có chi hộ" + số chi hộ tài xế đã nhập (9047) */
  pass_through?: boolean;
  pass_through_entered?: number;
};
type PlaceExtras = Pick<
  Trip,
  | "load_group_id"
  | "empty_return_contact"
  | "empty_return_phone"
  | "empty_return_maps_url"
  | "empty_return_gate_instructions"
  | "offroute_return_contact"
  | "offroute_return_phone"
  | "offroute_return_maps_url"
  | "offroute_return_gate_instructions"
> & { shipment_id: string };
type Goods = { item_code: string | null; item_name: string | null; quantity: number | null; unit: string | null };

/** Gợi ý thời gian xuống hàng theo hình thức giao */
function methodHint(m: string): string {
  const p = m
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase();
  if (/pallet|palet|kien/.test(p)) return "xuống hàng nhanh";
  if (/\bxa\b|hang xa|bao/.test(p)) return "xuống hàng lâu (bốc tay)";
  return "";
}

const RESULT_LABEL: Record<string, string> = { full: "Giao đủ", partial: "Giao thiếu", failed: "Không giao được" };

export default async function DriverHome({ searchParams }: { searchParams: Promise<{ xong?: string }> }) {
  const { xong } = await searchParams;
  const token = await driverLinkToken();
  const supabase = anonClient();
  const me = token ? ((await supabase.rpc("driver_link_me", { p_token: token })).data as { plate: string; driver_name: string | null } | null) : null;
  if (!me) return <PlateForm />;

  const [{ data, error }, fin, cfg, flagRes, contRes, goodsRes, extraRes, ptRes, ptListRes, morePickRes] = await Promise.all([
    supabase.rpc("driver_link_trips", { p_token: token }),
    supabase.rpc("driver_link_categories", { p_token: token }),
    supabase.rpc("driver_app_settings"),
    supabase.rpc("driver_link_trip_flags", { p_token: token }),
    supabase.rpc("driver_link_containers", { p_token: token }),
    supabase.rpc("driver_link_goods", { p_token: token }),
    supabase.rpc("driver_link_place_extras", { p_token: token }),
    supabase.rpc("driver_link_pass_through", { p_token: token }),
    supabase.rpc("driver_link_pass_through_list", { p_token: token }),
    supabase.rpc("driver_link_extra_pickups", { p_token: token }),
  ]);
  // Điểm nhận 2, 3... (CSDL chưa nâng cấp 9073 thì chỉ hiện điểm nhận chính)
  const morePickups = (morePickRes.data ?? []) as ExtraPickup[];
  // Chuyến có tick "Có chi hộ" + loại chi phí chi hộ (CSDL chưa nâng cấp 9047 thì không cảnh báo)
  const pt = (ptRes.data ?? null) as { trips?: { shipment_id: string; entered: number }[]; categories?: string[] } | null;
  const ptTrips = new Map((pt?.trips ?? []).map((x) => [x.shipment_id, Number(x.entered ?? 0)]));
  const ptCategories = pt?.categories ?? [];
  // Đơn ghép xe + liên hệ điểm hạ rỗng (CSDL chưa nâng cấp 9044 thì như trước)
  const extras = new Map(((extraRes.data ?? []) as PlaceExtras[]).map((x) => [x.shipment_id, x]));
  // Hình thức giao + hàng hóa (CSDL chưa nâng cấp 9021 thì không hiện)
  const goods = new Map(((goodsRes.data ?? []) as { shipment_id: string; delivery_method: string | null; items: Goods[] }[]).map((g) => [g.shipment_id, g]));
  // Trả rỗng & cược cont theo chuyến (CSDL chưa nâng cấp 9008 thì không hiện)
  const containers = new Map(((contRes.data ?? []) as ContainerInfo[]).map((c) => [c.shipment_id, c]));
  if (error) throw error;
  // Cờ từng chuyến (CSDL chưa nâng cấp 0054 thì như trước: bắt buộc ảnh)
  const flags = new Map(((flagRes.data ?? []) as { shipment_id: string; pod_photo_required: boolean; sheet_count: number }[]).map((f) => [f.shipment_id, f]));
  const trips = ((data ?? []) as Trip[]).map((t) => ({
    ...t,
    pod_photo_required: flags.get(t.shipment_id)?.pod_photo_required ?? true,
    sheet_count: Number(flags.get(t.shipment_id)?.sheet_count ?? 0),
    container: containers.get(t.shipment_id) ?? null,
    delivery_method: goods.get(t.shipment_id)?.delivery_method ?? null,
    goods: goods.get(t.shipment_id)?.items ?? [],
    ...(extras.get(t.shipment_id) ?? {}),
    extra_pickups: morePickups.filter((x) => x.shipment_id === t.shipment_id).sort((a, b) => a.stop_no - b.stop_no),
    pass_through: ptTrips.has(t.shipment_id),
    pass_through_entered: ptTrips.get(t.shipment_id) ?? 0,
    shipment_id: t.shipment_id,
  }));
  /** Chi hộ khi nhập chi phí cho chuyến t: chuyến có tick không, các mã chuyến khác đang có chi hộ */
  const chiHoFor = (t: Trip): ChiHo | null =>
    pt ? { required: !!t.pass_through, categoryIds: ptCategories, otherCodes: trips.filter((o) => o.pass_through && o.shipment_id !== t.shipment_id).map((o) => o.shipment_code) } : null;
  // Chuyến có chi hộ đã xong mà tài xế chưa nhập phí chi hộ: nhắc ở đầu trang, ghi rõ mã chuyến
  // Xe 3PL: phí ghi thẳng vào chi hộ của chuyến nên xem theo danh sách tab Chi hộ (9066)
  const ptList = (ptListRes.data ?? []) as ChiHoListItem[];
  const missing3pl = new Set(ptList.filter((x) => x.outsourced && chiHoListState(x, true) === "missing").map((x) => x.shipment_id));
  const ptMissing = trips.filter((t) => t.pass_through && t.status === "driver_completed" && (t.outsourced ? missing3pl.has(t.shipment_id) : !chiHoEntered(t)));
  const settings = parseDriverAppSettings(cfg.data);
  // Số chuyến có chi hộ chưa nhập phí, hiện trên tab "Chi hộ" (CSDL chưa nâng cấp 9064 thì không hiện số)
  const chiHoCount = ptListRes.error ? null : ptList.filter((x) => chiHoListState(x, settings.expense_sheet_photo || !!x.outsourced) !== "entered").length;
  const categories = ((fin.data as { categories?: ExpenseCategory[] } | null)?.categories ?? []) as ExpenseCategory[];

  // Tài xế chỉ thấy MỘT chuyến; xong chuyến bấm "Tìm chuyến khác" mới thấy chuyến tiếp theo
  const { shown, justDone, current, after, recentDone } = pickDriverView(trips, xong);

  return (
    <div className="space-y-4">
      {settings.expense_enabled ? <DriverTopTabs active="nhan" chiHoMissing={chiHoCount} /> : null}
      <div className="flex items-center justify-between gap-3 rounded-2xl bg-card p-4 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Truck className="size-6" />
          </div>
          <div>
            <div className="font-mono text-lg font-semibold">{me.plate}</div>
            <div className="text-sm text-muted-foreground">
              {justDone ? "Đã hoàn thành chuyến" : current ? (after > 0 ? `Còn ${after} chuyến được sắp sau chuyến này` : "Chuyến đang làm") : "Chưa có chuyến"}
            </div>
          </div>
        </div>
        <ChangeVehicleButton />
      </div>

      {settings.expense_enabled && ptMissing.length ? (
        <div data-chi-ho-missing role="alert" className="flex gap-2 rounded-2xl border-2 border-amber-500 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" />
          <div>
            <b>Chuyến có phí chi hộ, chưa nhập:</b> <span className="font-mono font-semibold">{ptMissing.map((t) => t.shipment_code).join(", ")}</span>
            <div>
              Bấm tab{" "}
              <Link href="/tx/chi-ho" className="font-semibold text-primary underline">
                Chi hộ
              </Link>{" "}
              ở đầu màn hình, gõ số cont rồi bấm vào chuyến để nhập phí.
            </div>
          </div>
        </div>
      ) : null}

      {shown ? (
        <TripCard t={shown} categories={categories} settings={settings} group={groupMates(shown, trips)} chiHo={chiHoFor(shown)} />
      ) : (
        <div data-no-trip className="rounded-2xl border bg-card p-8 text-center font-medium text-muted-foreground">
          Chưa có chuyến, chờ điều phối sắp xếp
        </div>
      )}
      {justDone || !shown ? <FindNextButton /> : null}

      {recentDone.length ? (
        <details className="rounded-2xl border bg-card p-3">
          <summary className="cursor-pointer text-sm font-medium">Chuyến đã xong gần đây ({recentDone.length}){settings.expense_enabled ? ": xem, bổ sung chi phí" : ""}</summary>
          <div className="mt-3 space-y-3">
            {recentDone.map((t) => (
              <TripCard key={t.shipment_id} t={t} categories={categories} settings={settings} group={groupMates(t, trips)} chiHo={chiHoFor(t)} />
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

/** Tài xế đã nhập chi hộ cho chuyến: khoản chi phí loại chi hộ, hoặc phí hạ rỗng / cược cont trên thẻ cont */
function chiHoEntered(t: Trip): boolean {
  return Number(t.pass_through_entered ?? 0) > 0 || Number(t.container?.empty_amount ?? 0) > 0 || Number(t.container?.deposit_amount ?? 0) > 0;
}

/** Cảnh báo nổi bật trên thẻ chuyến có tick "Có chi hộ" (cả đơn ghép chung xe) */
function ChiHoBanner({ t, group }: { t: Trip; group: Trip[] }) {
  const codes = [t, ...group].filter((x) => x.pass_through).map((x) => x.shipment_code);
  if (!codes.length) return null;
  const mine = !!t.pass_through;
  const entered = Number(t.pass_through_entered ?? 0);
  return (
    <div data-chi-ho-banner className="mt-3 flex gap-2 rounded-xl border-2 border-amber-500 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
      <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" />
      <div className="min-w-0">
        <div className="text-base font-bold uppercase">Có phí chi hộ</div>
        {mine ? (
          <div>
            Phí nâng, hạ, cược cont… của chuyến này nhập vào đúng mã <b className="font-mono">{t.shipment_code}</b>, không nhập sang chuyến khác.
            {t.outsourced ? (
              <>
                {" "}
                Hoàn thành chuyến xong, bấm tab{" "}
                <Link href="/tx/chi-ho" className="font-semibold text-primary underline">
                  Chi hộ
                </Link>{" "}
                ở đầu màn hình để nhập.
              </>
            ) : null}
          </div>
        ) : (
          <div>
            Phí chi hộ thuộc mã <b className="font-mono">{codes.join(", ")}</b> (đơn ghép chung xe): nhập ở thẻ chuyến mã đó, không nhập vào {t.shipment_code}.
          </div>
        )}
        {mine && t.completed_at && !t.outsourced ? (
          <div data-chi-ho-state className="mt-1 font-semibold">
            {entered > 0 ? `Đã nhập chi hộ: ${formatVND(entered)}` : chiHoEntered(t) ? "Đã nhập phí hạ rỗng / cược cont" : "Chưa nhập phí chi hộ"}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Các chuyến (đơn khác) đi chung một xe, cùng lượt với chuyến t */
function groupMates(t: Trip, trips: Trip[]): Trip[] {
  if (!t.load_group_id) return [];
  return trips.filter((o) => o.load_group_id === t.load_group_id && o.shipment_id !== t.shipment_id && o.status !== "cancelled");
}

type Stop = { key: string; label: string; name: string; address: string | null; contact: string | null; phone: string | null; maps: string | null; gate: string | null; tone?: "warn" };

/**
 * Đủ các điểm của chuyến theo thứ tự chạy: Điểm nhận (1, 2...) → Điểm giao → Điểm hạ rỗng (nếu có).
 * Xe ghép nhiều đơn: thêm điểm nhận/giao/hạ rỗng của các đơn đi chung (bỏ điểm trùng).
 */
function tripStops(t: Trip, group: Trip[] = []): Stop[] {
  const all = [t, ...group];
  const many = all.length > 1;
  const tag = (x: Trip) => (many ? ` · ${x.shipment_code}` : "");
  const stops: Stop[] = [];
  const seen = new Set<string>();
  const push = (kind: string, st: Stop) => {
    const id = `${kind}|${st.name}|${st.address ?? ""}`;
    if (seen.has(id)) return;
    seen.add(id);
    stops.push(st);
  };
  const numbered = (base: string, n: number) => (n > 1 ? `${base} ${stops.filter((x) => x.label.startsWith(base)).length + 1}` : base);
  const nPick = new Set(all.flatMap((x) => [`${x.pickup_name}|${x.pickup_address ?? ""}`, ...(x.extra_pickups ?? []).map((e) => `${e.name}|${e.address ?? ""}`)])).size;
  const nDel = new Set(all.map((x) => `${x.delivery_name}|${x.delivery_address}`)).size;
  for (const x of all) {
    push("p", { key: `p-${x.shipment_id}`, label: numbered("Điểm nhận", nPick) + (nPick > 1 ? tag(x) : ""), name: x.pickup_name, address: x.pickup_address, contact: x.pickup_contact, phone: x.pickup_phone, maps: x.pickup_maps_url, gate: x.pickup_gate_instructions });
    for (const e of x.extra_pickups ?? [])
      push("p", { key: `p-${x.shipment_id}-${e.stop_no}`, label: numbered("Điểm nhận", nPick) + tag(x), name: e.name, address: e.address, contact: e.contact, phone: e.phone, maps: e.maps_url, gate: e.gate_instructions });
  }
  for (const x of all)
    push("d", { key: `d-${x.shipment_id}`, label: numbered("Điểm giao", nDel) + (nDel > 1 ? tag(x) : ""), name: x.delivery_name, address: x.delivery_address, contact: x.delivery_contact, phone: x.delivery_phone, maps: x.delivery_maps_url, gate: x.delivery_gate_instructions });
  for (const x of all) {
    if (x.empty_return_name)
      push("e", { key: `e-${x.shipment_id}`, label: "Điểm hạ rỗng", name: x.empty_return_name, address: x.empty_return_address ?? null, contact: x.empty_return_contact ?? null, phone: x.empty_return_phone ?? null, maps: x.empty_return_maps_url ?? null, gate: x.empty_return_gate_instructions ?? null });
    if (x.offroute_return_name)
      push("o", { key: `o-${x.shipment_id}`, label: "Hạ rỗng trái tuyến", name: x.offroute_return_name, address: x.offroute_return_address ?? null, contact: x.offroute_return_contact ?? null, phone: x.offroute_return_phone ?? null, maps: x.offroute_return_maps_url ?? null, gate: x.offroute_return_gate_instructions ?? null, tone: "warn" });
  }
  return stops;
}

function TripStops({ t, group }: { t: Trip; group: Trip[] }) {
  const stops = tripStops(t, group);
  return (
    <div data-trip-stops>
      {group.length ? (
        <p data-load-group className="mt-3 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-sm font-medium">
          Xe ghép {group.length + 1} đơn: {[t, ...group].map((x) => x.shipment_code).join(", ")}
        </p>
      ) : null}
      {stops.map((st) => (
        <Place {...st} key={st.key} />
      ))}
    </div>
  );
}

function TripCard({ t, categories, settings, group = [], chiHo = null }: { t: Trip; categories: ExpenseCategory[]; settings: DriverAppSettings; group?: Trip[]; chiHo?: ChiHo | null }) {
  const st = STATUS[t.status] ?? { label: t.status, variant: "secondary" as const };
  return (
    <div data-trip={t.shipment_code} className={`rounded-2xl border-2 bg-card p-4 shadow-sm ${t.status === "assigned" ? "border-warning" : "border-transparent"}`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-mono text-base font-semibold">{t.shipment_code}</div>
          {t.container?.container_no ? (
            <div data-trip-container className="font-mono text-lg font-bold tracking-wider text-primary">Cont {formatContainerNo(t.container.container_no)}</div>
          ) : null}
          {t.trip_rank ? <div className="text-sm font-semibold text-primary">Chuyến thứ {t.trip_rank} trong ngày</div> : null}
          <div className="text-sm text-muted-foreground">Tài xế: {t.driver_name}</div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Badge variant={st.variant}>{st.label}</Badge>
          {t.pass_through ? (
            <Badge data-chi-ho-badge variant="warning" className="border-amber-500 font-bold">
              Có chi hộ
            </Badge>
          ) : null}
        </div>
      </div>

      <ChiHoBanner t={t} group={group} />

      <div className="mt-3 flex items-center gap-2 rounded-xl bg-muted px-3 py-2 text-sm">
        <Clock className="size-4 shrink-0 text-primary" />
        <span>
          Nhận hàng ngày <strong>{formatDate(t.pickup_at)}</strong>
          {t.expected_delivery_at ? <> · Giao trong ngày {formatDate(t.expected_delivery_at)}</> : null}
        </span>
      </div>

      <TripStops t={t} group={group} />

      {t.delivery_method || t.goods?.length ? (
        <div data-trip-goods className="mt-3 space-y-1.5 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
          {t.delivery_method ? (
            <div data-delivery-method>
              Hình thức giao: <strong className="text-base uppercase">{t.delivery_method}</strong>
              {methodHint(t.delivery_method) ? <span className="text-muted-foreground"> · {methodHint(t.delivery_method)}</span> : null}
            </div>
          ) : null}
          {t.goods?.length ? (
            <ul className="space-y-0.5">
              {t.goods.map((g, i) => (
                <li key={i} className="flex justify-between gap-3">
                  <span className="font-medium">{g.item_code || g.item_name || "Hàng hóa"}</span>
                  <span className="tabular-nums">
                    {g.quantity !== null && g.quantity !== undefined ? formatNumber(Number(g.quantity)) : "—"}
                    {g.unit ? ` ${g.unit}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        {t.vehicle_type_name ? <span>Loại xe: {t.vehicle_type_name}</span> : null}
        {t.quantity ? <span>Số lượng: {formatNumber(t.quantity)}</span> : null}
      </div>
      {t.notes ? <p className="mt-2 rounded-lg bg-warning/10 p-2 text-sm">Ghi chú: {t.notes}</p> : null}
      {/* Hiện ngay từ lúc chuyến được giao cho tài xế (cả khi chưa bấm nhận) để kịp in phiếu trước khi đi */}
      {t.status !== "cancelled" ? (
        <Link
          href={`/tx/phieu/${t.shipment_id}`}
          data-delivery-note-link
          className="mt-3 flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium text-primary"
        >
          <FileText className="size-4" /> Phiếu giao hàng (In / Tải PDF)
        </Link>
      ) : null}

      {t.container && t.status !== "assigned" ? (
        <ContainerCard key={`${t.container.empty_amount}-${t.container.empty_ref}-${t.container.deposit_amount}-${t.container.deposit_ref}-${t.container.empty_return_state}`} c={t.container} code={t.shipment_code} completed={t.status === "driver_completed"} />
      ) : null}

      {t.status === "assigned" && t.wait_for_code ? (
        <p data-wait-for={t.wait_for_code} className="mt-4 rounded-xl border border-warning bg-warning/10 p-3 text-center text-sm font-medium">
          Nhận chuyến thứ {t.wait_for_rank} ({t.wait_for_code}) trước, rồi mới nhận được chuyến này.
        </p>
      ) : t.status === "assigned" ? (
        <AcceptButton shipmentId={t.shipment_id} code={t.shipment_code} />
      ) : t.status === "accepted" ? (
        <>
          {t.accepted_at ? <p className="mt-3 text-center text-sm text-success">Đã nhận lúc {formatDateTime(t.accepted_at)}</p> : null}
          <StartButton shipmentId={t.shipment_id} code={t.shipment_code} />
        </>
      ) : t.status === "in_transit" ? (
        <>
          {t.started_at ? <p className="mt-3 text-center text-sm text-primary">Bắt đầu chạy lúc {formatDateTime(t.started_at)}</p> : null}
          {t.pod_photo_required && settings.photos_enabled ? (
            <p className="mt-2 rounded-lg bg-warning/10 p-2 text-center text-sm font-medium">Đơn này yêu cầu chụp chứng từ giao hàng</p>
          ) : null}
          <CompleteButton
            key={t.container ? `${t.container.empty_amount}-${t.container.empty_ref}-${t.container.deposit_amount}-${t.container.deposit_ref}` : "no-cont"}
            shipmentId={t.shipment_id}
            code={t.shipment_code}
            categories={categories}
            outsourced={t.outsourced}
            settings={settings}
            podPhotoRequired={t.pod_photo_required ?? true}
            container={t.container}
            chiHo={chiHo}
          />
        </>
      ) : t.completed_at ? (
        <>
          <p className="mt-3 text-center text-sm text-success">
            Hoàn thành lúc {formatDateTime(t.completed_at)}
            {t.delivery_result ? ` · ${RESULT_LABEL[t.delivery_result] ?? ""}` : ""}
            {settings.photos_enabled || Number(t.photo_count) > 0 ? ` · ${t.photo_count} ảnh` : ""}
          </p>
          {t.outsourced ? (
            <p className="mt-2 text-center text-sm text-muted-foreground">Xe thuê ngoài 3PL: không nhập chi phí tài xế{t.pass_through ? ", chỉ nhập phí chi hộ ở tab Chi hộ" : ""}</p>
          ) : !settings.expense_enabled && Number(t.expense_count) === 0 ? null : (
            <p data-expense-summary className="mt-2 flex items-center justify-center gap-1.5 text-sm">
              <Receipt className="size-4 text-muted-foreground" />
              {Number(t.expense_count) > 0
                ? `Chi phí: ${t.expense_count} khoản · ${formatVND(Number(t.expense_total))}`
                : Number(t.sheet_count) > 0
                  ? `Đã gửi ${t.sheet_count} ảnh phiếu chi phí, văn phòng sẽ nhập`
                  : t.expense_declaration === "none"
                  ? "Đã xác nhận không phát sinh chi phí"
                  : "Chưa có chi phí"}
            </p>
          )}
          {t.status === "driver_completed" && !t.outsourced && settings.expense_enabled ? (
            settings.expense_sheet_photo ? (
              <AddSheetButton shipmentId={t.shipment_id} code={t.shipment_code} chiHo={chiHo} />
            ) : (
              <AddExpenseButton shipmentId={t.shipment_id} code={t.shipment_code} categories={categories} photos={settings.photos_enabled} chiHo={chiHo} />
            )
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function Place(p: Stop) {
  const tel = p.phone ? p.phone.replace(/[^0-9+]/g, "") : "";
  // Link chỉ đường chuẩn của Google, không cần đăng nhập (không mở thẳng link lưu: có thể là My Maps đòi email)
  const mapsUrl = directionsUrl(p);
  const warn = p.tone === "warn";
  return (
    <div data-stop={p.label} className="mt-3 flex gap-3">
      <MapPin className={`mt-0.5 size-5 shrink-0 ${warn ? "text-amber-600" : "text-primary"}`} />
      {/* Không cắt chữ: tên, địa chỉ dài tự xuống dòng */}
      <div className="min-w-0 flex-1 break-words">
        <div className={`text-xs font-medium uppercase ${warn ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}`}>{p.label}</div>
        <div className="font-semibold">{p.name}</div>
        {p.address && p.address !== p.name ? <div className="text-sm text-muted-foreground">{p.address}</div> : null}
        <div className="text-sm">
          SĐT:{" "}
          {p.phone ? (
            <a href={`tel:${tel}`} className="font-semibold text-primary">
              {p.phone}
            </a>
          ) : (
            <span className="text-muted-foreground">chưa có</span>
          )}
          {p.contact ? <span className="text-muted-foreground"> · {p.contact}</span> : null}
        </div>
        {p.gate ? <div className="text-sm">Cổng: {p.gate}</div> : null}
        <div className="mt-2 flex flex-wrap gap-2">
          <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm font-medium text-primary">
            <Navigation className="size-4" /> Chỉ đường
          </a>
          {p.phone ? (
            <a href={`tel:${tel}`} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm font-medium">
              <Phone className="size-4" /> Gọi
            </a>
          ) : null}
        </div>
      </div>
    </div>
  );
}
