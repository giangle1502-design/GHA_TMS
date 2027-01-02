"use client";
import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Pencil, Plus, RefreshCw, Save, Trash2, Wand2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, NativeSelect } from "@/components/ui/input";
import { ReferenceSelect } from "@/components/entities/reference-select";
import { ReportGrid, type ReportColumn } from "@/components/grid/report-grid";
import { NumInput } from "@/components/pricing/num-input";
import type { TableViewConfig } from "@/lib/entities/types";
import { formatDate, formatNumber } from "@/lib/format";
import { rateUnitLabel, rateVehicleLabel, TON_BANDS, tripRateState, type PendingTrip, type RateKind, type RouteRate, type TripRate } from "@/lib/pricing/route-rate";
import { cn } from "@/lib/utils";
import { downloadXlsx } from "@/lib/xlsx-client";
import { applyRouteRates, deleteRouteRates, loadPendingTrips, loadTripRates, saveRouteRate, saveTripRates } from "./actions";

type Tab = RateKind | "trips" | "pending";
type Range = { from: string; to: string };

const exporter =
  <T,>(name: string, title: string) =>
  (cols: ReportColumn<T>[], rows: T[]) => {
    const shown = cols.filter((c) => c.key !== "pick" && c.key !== "act");
    return downloadXlsx({
      filename: `${name}.xlsx`,
      sheet: "Giá theo tuyến",
      title,
      columns: shown.map((c) => ({ label: c.label, width: c.width, numeric: c.align === "right" })),
      rows: rows.map((r) => shown.map((c) => c.value(r) ?? "")),
    });
  };

function pickColumn<T>(sel: Set<string>, setSel: (fn: (s: Set<string>) => Set<string>) => void, id: (r: T) => string, label: (r: T) => string, disabled?: (r: T) => boolean): ReportColumn<T> {
  return {
    key: "pick",
    label: "Chọn",
    width: 60,
    value: () => "",
    render: (r) => (
      <input
        type="checkbox"
        className="size-4 accent-primary"
        aria-label={`Chọn ${label(r)}`}
        checked={sel.has(id(r))}
        disabled={disabled?.(r)}
        onChange={() =>
          setSel((s) => {
            const n = new Set(s);
            if (!n.delete(id(r))) n.add(id(r));
            return n;
          })
        }
      />
    ),
  };
}

const money = (v: number | null) => (v === null ? "" : formatNumber(v));

export function RouteRates({
  rates,
  views,
  range,
  pendingRange,
  canCreate,
  canUpdate,
  canDelete,
  canApply,
  show3pl,
}: {
  rates: RouteRate[];
  views: { rates: TableViewConfig | null; trips: TableViewConfig | null; pending: TableViewConfig | null };
  range: Range;
  pendingRange: Range;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  canApply: boolean;
  show3pl: boolean;
}) {
  const [tab, setTab] = useState<Tab>("customer");
  const n = (k: RateKind) => rates.filter((r) => r.rate_kind === k).length;
  const tabs: [Tab, string][] = [
    ["customer", `Giá thu khách (${formatNumber(n("customer"))})`],
    ...(show3pl ? ([["carrier", `Giá trả 3PL (${formatNumber(n("carrier"))})`]] as [Tab, string][]) : []),
    ...(canCreate && canUpdate ? ([["trips", "Cập nhật từ chuyến đã chạy"]] as [Tab, string][]) : []),
    ["pending", "Chuyến chưa có giá"],
  ];
  return (
    <Card className="overflow-hidden">
      <div role="tablist" className="flex flex-wrap gap-1 border-b px-3 pt-2">
        {tabs.map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn("-mb-px border-b-2 px-4 py-2 text-sm", tab === k ? "border-primary font-medium text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {l}
          </button>
        ))}
      </div>
      {tab === "customer" || tab === "carrier" ? (
        <RateList key={tab} kind={tab} rates={rates} view={views.rates} canCreate={canCreate} canUpdate={canUpdate} canDelete={canDelete} />
      ) : tab === "trips" ? (
        <FromTrips view={views.trips} initial={range} show3pl={show3pl} />
      ) : (
        <Pending view={views.pending} initial={pendingRange} canApply={canApply} show3pl={show3pl} />
      )}
    </Card>
  );
}

function RateList({ kind, rates, view, canCreate, canUpdate, canDelete }: { kind: RateKind; rates: RouteRate[]; view: TableViewConfig | null; canCreate: boolean; canUpdate: boolean; canDelete: boolean }) {
  const router = useRouter();
  const [edit, setEdit] = useState<Partial<RouteRate> | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [removing, setRemoving] = useState<RouteRate[] | null>(null);
  const [pending, start] = useTransition();
  const party = kind === "customer" ? "Khách hàng" : "Nhà xe 3PL";
  const rows = useMemo(() => rates.filter((r) => r.rate_kind === kind), [rates, kind]);
  const picked = rows.filter((r) => sel.has(r.id));
  const many = (r: RouteRate) => r.price_min !== null && r.price_max !== null && r.price_min !== r.price_max;

  const columns: ReportColumn<RouteRate>[] = [
    ...(canDelete ? [pickColumn<RouteRate>(sel, setSel, (r) => r.id, (r) => `${r.party_name} ${r.pickup_name}`)] : []),
    { key: "party", label: party, width: 190, value: (r) => r.party_name, render: (r) => <b className="font-medium">{r.party_name}</b> },
    { key: "pickup", label: "Điểm nhận", width: 190, value: (r) => r.pickup_name },
    { key: "delivery", label: "Điểm giao", width: 190, value: (r) => r.delivery_name },
    { key: "empty", label: "Điểm hạ rỗng", width: 160, value: (r) => r.empty_return_name },
    { key: "vehicle", label: "Loại xe", width: 150, value: rateVehicleLabel },
    { key: "price", label: "Đơn giá chưa dầu", width: 130, align: "right", kind: "number", tone: kind === "customer" ? "rev" : "cost", value: (r) => r.unit_price, render: (r) => <b>{formatNumber(r.unit_price)}</b> },
    { key: "unit", label: "Tính theo", width: 85, value: (r) => rateUnitLabel(r.pricing_unit) },
    {
      key: "fuel",
      label: "% dầu riêng",
      width: 95,
      align: "right",
      kind: "number",
      value: (r) => r.fuel_pct,
      render: (r) => (r.fuel_pct === null ? <span className="text-muted-foreground">chung</span> : `${formatNumber(r.fuel_pct)}%`),
      hint: kind === "customer" ? "chung = theo % dầu của chuyến có giá gần nhất của khách, cùng loại xe" : "chung = theo % hỗ trợ dầu khai ở nhà xe",
    },
    { key: "trips", label: "Số chuyến", width: 85, align: "right", kind: "number", value: (r) => r.trip_count },
    {
      key: "range",
      label: "Giá đã chạy",
      width: 170,
      value: (r) => (many(r) ? `${formatNumber(r.price_min)} - ${formatNumber(r.price_max)}` : ""),
      render: (r) => (many(r) ? <span className="text-amber-700 dark:text-amber-400">{`${formatNumber(r.price_min)} - ${formatNumber(r.price_max)}`}</span> : ""),
      hint: "Chỉ hiện khi tuyến từng chạy nhiều giá khác nhau, nên xem lại đơn giá đang áp dụng",
    },
    { key: "last", label: "Chuyến gần nhất", width: 190, value: (r) => (r.last_shipment_code ? `${r.last_shipment_code} · ${formatDate(r.last_trip_date)}` : "") },
    {
      key: "status",
      label: "Trạng thái",
      width: 110,
      value: (r) => (r.status === "active" ? (r.source === "manual" ? "Sửa tay" : "Từ chuyến") : "Ngừng dùng"),
      render: (r) => (r.status !== "active" ? <Badge variant="muted">Ngừng dùng</Badge> : r.source === "manual" ? <Badge variant="info">Sửa tay</Badge> : "Từ chuyến"),
    },
    { key: "notes", label: "Ghi chú", width: 180, value: (r) => r.notes },
    ...(canUpdate || canDelete
      ? [
          {
            key: "act",
            label: "Sửa / Xóa",
            width: 90,
            value: () => "",
            render: (r: RouteRate) => (
              <span className="flex gap-1">
                {canUpdate ? (
                  <Button size="icon" variant="ghost" className="size-7" aria-label="Sửa giá" title="Sửa giá" onClick={() => setEdit(r)}>
                    <Pencil />
                  </Button>
                ) : null}
                {canDelete ? (
                  <Button size="icon" variant="ghost" className="size-7 text-destructive" aria-label="Xóa giá" title="Xóa giá" onClick={() => setRemoving([r])}>
                    <Trash2 />
                  </Button>
                ) : null}
              </span>
            ),
          } satisfies ReportColumn<RouteRate>,
        ]
      : []),
  ];

  return (
    <>
      <ReportGrid
        tableKey="route_rates"
        rows={rows}
        columns={columns}
        view={view}
        getRowId={(r) => r.id}
        emptyText="Chưa có giá theo tuyến. Mở Cập nhật từ chuyến đã chạy để lấy giá, hoặc bấm Thêm giá."
        onExport={exporter<RouteRate>(kind === "customer" ? "Gia-theo-tuyen-thu-khach" : "Gia-theo-tuyen-tra-3PL", kind === "customer" ? "GIÁ THEO TUYẾN THU KHÁCH (CHƯA HỖ TRỢ DẦU)" : "GIÁ THEO TUYẾN TRẢ 3PL (CHƯA HỖ TRỢ DẦU)")}
        toolbar={
          <div className="flex flex-wrap gap-2">
            {canCreate ? (
              <Button size="sm" className="h-8" onClick={() => setEdit({ rate_kind: kind, vehicle_class: "cont", pricing_unit: "trip", status: "active" })}>
                <Plus /> Thêm giá
              </Button>
            ) : null}
            {canDelete && picked.length ? (
              <Button size="sm" variant="outline" className="h-8 text-destructive" onClick={() => setRemoving(picked)}>
                <Trash2 /> Xóa {formatNumber(picked.length)} dòng
              </Button>
            ) : null}
          </div>
        }
      />
      {edit ? <EditDialog row={edit} party={party} kind={kind} onClose={() => setEdit(null)} /> : null}
      <Dialog open={Boolean(removing)} onOpenChange={(o) => !o && !pending && setRemoving(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Xóa {formatNumber(removing?.length ?? 0)} dòng giá?</DialogTitle>
            <DialogDescription>Chuyến đã có cước không bị ảnh hưởng. Chuyến mới trên tuyến này sẽ không tự có giá nữa.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={() => setRemoving(null)}>
              Hủy
            </Button>
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await deleteRouteRates((removing ?? []).map((x) => x.id));
                  if (!r.ok) return void toast.error(r.error);
                  toast.success(r.message ?? "Đã xóa.");
                  setRemoving(null);
                  setSel(new Set());
                  router.refresh();
                })
              }
            >
              {pending ? <Loader2 className="animate-spin" /> : <Trash2 />} Xóa
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function EditDialog({ row, kind, party, onClose }: { row: Partial<RouteRate>; kind: RateKind; party: string; onClose: () => void }) {
  const router = useRouter();
  const [v, setV] = useState(row);
  const [pending, start] = useTransition();
  const set = (p: Partial<RouteRate>) => setV((x) => ({ ...x, ...p }));
  const byBand = v.vehicle_class === "truck" && v.pricing_unit === "trip";
  const save = () =>
    start(async () => {
      const r = await saveRouteRate({
        id: row.id ?? null,
        rate_kind: kind,
        party_id: v.party_id ?? "",
        pickup_location_id: v.pickup_location_id ?? "",
        delivery_location_id: v.delivery_location_id ?? "",
        empty_return_location_id: v.empty_return_location_id || null,
        vehicle_class: v.vehicle_class ?? "cont",
        container_size: (v.container_size as "20" | "40" | "45" | null | undefined) || null,
        max_tons: v.max_tons ?? null,
        pricing_unit: v.pricing_unit ?? "trip",
        unit_price: v.unit_price ?? 0,
        fuel_pct: v.fuel_pct ?? null,
        status: v.status ?? "active",
        notes: v.notes ?? null,
      });
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.message ?? "Đã lưu.");
      onClose();
      router.refresh();
    });
  const field = (id: string, label: string, el: React.ReactNode, note?: string) => (
    <div className="space-y-1">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      {el}
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    </div>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{row.id ? "Sửa giá theo tuyến" : kind === "customer" ? "Thêm giá thu khách" : "Thêm giá trả 3PL"}</DialogTitle>
          <DialogDescription>Giá mới áp dụng cho chuyến chưa có cước. Chuyến đã có cước giữ nguyên.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          {field("rr-party", `${party} *`, <ReferenceSelect id="rr-party" refKey={kind === "customer" ? "customers" : "suppliers"} value={v.party_id ?? ""} initialLabel={v.party_name} onChange={(id, label) => set({ party_id: id, party_name: label })} />)}
          {field("rr-pickup", "Điểm nhận *", <ReferenceSelect id="rr-pickup" refKey="locations" value={v.pickup_location_id ?? ""} initialLabel={v.pickup_name} onChange={(id, label) => set({ pickup_location_id: id, pickup_name: label })} />)}
          {field("rr-delivery", "Điểm giao *", <ReferenceSelect id="rr-delivery" refKey="locations" value={v.delivery_location_id ?? ""} initialLabel={v.delivery_name} onChange={(id, label) => set({ delivery_location_id: id, delivery_name: label })} />, "Áp dụng cho mọi Mã giao hàng của địa điểm này.")}
          {field("rr-empty", "Điểm hạ rỗng", <ReferenceSelect id="rr-empty" refKey="locations" value={v.empty_return_location_id ?? ""} initialLabel={v.empty_return_name ?? undefined} onChange={(id, label) => set({ empty_return_location_id: id || null, empty_return_name: label })} />, "Để trống nếu giá không phụ thuộc điểm hạ rỗng.")}
          {field(
            "rr-class",
            "Loại xe",
            <NativeSelect id="rr-class" value={v.vehicle_class} onChange={(e) => set({ vehicle_class: e.target.value as "cont" | "truck" })}>
              <option value="cont">Xe cont</option>
              <option value="truck">Xe tải</option>
            </NativeSelect>,
          )}
          {field(
            "rr-unit",
            "Tính theo",
            <NativeSelect id="rr-unit" value={v.pricing_unit} onChange={(e) => set({ pricing_unit: e.target.value as "trip" | "ton" })}>
              <option value="trip">Chuyến</option>
              <option value="ton">Tấn</option>
            </NativeSelect>,
          )}
          {v.vehicle_class === "cont"
            ? field(
                "rr-size",
                "Cỡ cont",
                <NativeSelect id="rr-size" value={v.container_size ?? ""} onChange={(e) => set({ container_size: e.target.value || null })}>
                  <option value="">Mọi cỡ</option>
                  {["20", "40", "45"].map((s) => (
                    <option key={s} value={s}>{`${s}'`}</option>
                  ))}
                </NativeSelect>,
              )
            : byBand
              ? field(
                  "rr-tons",
                  "Trọng tải",
                  <NativeSelect id="rr-tons" value={v.max_tons === null || v.max_tons === undefined ? "" : String(v.max_tons)} onChange={(e) => set({ max_tons: e.target.value === "" ? null : Number(e.target.value) })}>
                    <option value="">Mọi trọng tải</option>
                    <option value="0">Chưa rõ số tấn</option>
                    {TON_BANDS.map((b) => (
                      <option key={b.value} value={String(b.value)}>
                        {b.label}
                      </option>
                    ))}
                  </NativeSelect>,
                )
              : null}
          {field("rr-price", `Đơn giá chưa dầu (đ/${rateUnitLabel(v.pricing_unit ?? "trip")}) *`, <NumInput id="rr-price" className="h-9" value={v.unit_price ?? null} onChange={(x) => set({ unit_price: x ?? undefined })} />)}
          {field("rr-fuel", "% dầu riêng", <NumInput id="rr-fuel" className="h-9" value={v.fuel_pct ?? null} onChange={(x) => set({ fuel_pct: x })} />, kind === "customer" ? "Để trống: theo % dầu chuyến gần nhất của khách." : "Để trống: theo % dầu đã khai ở nhà xe.")}
          {field(
            "rr-status",
            "Trạng thái",
            <NativeSelect id="rr-status" value={v.status} onChange={(e) => set({ status: e.target.value as "active" | "inactive" })}>
              <option value="active">Đang dùng</option>
              <option value="inactive">Ngừng dùng (không tự nhập)</option>
            </NativeSelect>,
          )}
          <div className="sm:col-span-2">{field("rr-notes", "Ghi chú", <Input id="rr-notes" maxLength={500} value={v.notes ?? ""} onChange={(e) => set({ notes: e.target.value })} />)}</div>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            Hủy
          </Button>
          <Button disabled={pending} onClick={save}>
            {pending ? <Loader2 className="animate-spin" /> : <Save />} Lưu
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RangeInputs({ range, onChange, loading, onReload }: { range: Range; onChange: (r: Range) => void; loading: boolean; onReload: () => void }) {
  return (
    <>
      <Input type="date" aria-label="Từ ngày" className="h-8 w-36" value={range.from} onChange={(e) => e.target.value && onChange({ ...range, from: e.target.value })} />
      <Input type="date" aria-label="Đến ngày" className="h-8 w-36" value={range.to} onChange={(e) => e.target.value && onChange({ ...range, to: e.target.value })} />
      <Button size="sm" variant="outline" className="h-8" disabled={loading} onClick={onReload}>
        {loading ? <Loader2 className="animate-spin" /> : <RefreshCw />} Tải lại
      </Button>
    </>
  );
}

/** Tải dữ liệu theo khoảng ngày, tải lại khi đổi ngày */
function useRangeData<T>(initial: Range, load: (r: Range) => Promise<{ ok: true; data?: T[] } | { ok: false; error: string }>) {
  const [range, setRange] = useState(initial);
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<{ key: string; rows: T[] }>({ key: "", rows: [] });
  const key = `${range.from}|${range.to}|${nonce}`;
  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      const r = await load(range);
      if (!alive) return;
      if (!r.ok) toast.error(r.error);
      setState({ key, rows: r.ok ? (r.data ?? []) : [] });
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [key, range, load]);
  return { range, setRange, rows: state.rows, loading: state.key !== key, reload: () => setNonce((x) => x + 1) };
}

const tripKey = (r: TripRate) =>
  [r.rate_kind, r.customer_id ?? r.supplier_id, r.pickup_location_id, r.delivery_location_id, r.empty_return_location_id, r.vehicle_class, r.container_size, r.max_tons].join("|");
const STATE_LABEL = { new: "Tuyến mới", diff: "Khác bảng giá", same: "Đã khớp" } as const;

function FromTrips({ view, initial, show3pl }: { view: TableViewConfig | null; initial: Range; show3pl: boolean }) {
  const router = useRouter();
  const { range, setRange, rows: all, loading, reload } = useRangeData<TripRate>(initial, loadTripRates);
  const [scope, setScope] = useState<"can" | "tat-ca">("can");
  const [use, setUse] = useState<"last" | "common">("last");
  const [off, setOff] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const rows = useMemo(() => (scope === "can" ? all.filter((r) => tripRateState(r) !== "same") : all), [all, scope]);
  // Chọn sẵn tuyến mới; tuyến đang có giá khác thì người dùng tự tích để không đè giá đã sửa tay
  const [on, setOn] = useState<Set<string>>(new Set());
  const isOn = (r: TripRate) => (tripRateState(r) === "new" ? !off.has(tripKey(r)) : on.has(tripKey(r)));
  const picked = rows.filter(isOn);
  const price = (r: TripRate) => (use === "last" ? r.last_price : r.common_price);

  const columns: ReportColumn<TripRate>[] = [
    {
      key: "pick",
      label: "Chọn",
      width: 60,
      value: () => "",
      render: (r) => (
        <input
          type="checkbox"
          className="size-4 accent-primary"
          aria-label={`Chọn ${r.party_name} ${r.pickup_name} ${r.delivery_name}`}
          checked={isOn(r)}
          onChange={() =>
            (tripRateState(r) === "new" ? setOff : setOn)((s) => {
              const n = new Set(s);
              if (!n.delete(tripKey(r))) n.add(tripKey(r));
              return n;
            })
          }
        />
      ),
    },
    ...(show3pl ? [{ key: "kind", label: "Loại giá", width: 100, value: (r: TripRate) => (r.rate_kind === "customer" ? "Thu khách" : "Trả 3PL") }] : []),
    { key: "party", label: "Khách hàng / Nhà xe", width: 190, value: (r) => r.party_name },
    { key: "pickup", label: "Điểm nhận", width: 180, value: (r) => r.pickup_name },
    { key: "delivery", label: "Điểm giao", width: 180, value: (r) => r.delivery_name },
    { key: "empty", label: "Điểm hạ rỗng", width: 150, value: (r) => r.empty_return_name },
    { key: "vehicle", label: "Loại xe", width: 150, value: rateVehicleLabel },
    { key: "trips", label: "Số chuyến", width: 85, align: "right", kind: "number", value: (r) => r.trip_count },
    { key: "last", label: "Giá gần nhất", width: 120, align: "right", kind: "number", value: (r) => r.last_price, render: (r) => <span className={use === "last" ? "font-semibold" : undefined}>{formatNumber(r.last_price)}</span> },
    { key: "common", label: "Giá hay dùng nhất", width: 130, align: "right", kind: "number", value: (r) => r.common_price, render: (r) => <span className={use === "common" ? "font-semibold" : undefined}>{formatNumber(r.common_price)}</span> },
    { key: "range", label: "Thấp nhất - cao nhất", width: 170, value: (r) => (r.price_count > 1 ? `${money(r.price_min)} - ${money(r.price_max)}` : "") },
    { key: "unit", label: "Tính theo", width: 85, value: (r) => rateUnitLabel(r.pricing_unit) },
    { key: "current", label: "Đang trong bảng giá", width: 140, align: "right", kind: "number", value: (r) => r.current_price, render: (r) => money(r.current_price) },
    {
      key: "state",
      label: "So với bảng giá",
      width: 150,
      value: (r) => STATE_LABEL[tripRateState(r)],
      render: (r) => {
        const s = tripRateState(r);
        return (
          <span className="flex gap-1">
            <Badge variant={s === "new" ? "success" : s === "diff" ? "warning" : "muted"}>{STATE_LABEL[s]}</Badge>
            {s === "diff" && r.current_source === "manual" ? <Badge variant="info">Sửa tay</Badge> : null}
          </span>
        );
      },
    },
    { key: "code", label: "Chuyến gần nhất", width: 190, value: (r) => (r.last_shipment_code ? `${r.last_shipment_code} · ${formatDate(r.last_trip_date)}` : "") },
  ];

  const save = () =>
    start(async () => {
      const r = await saveTripRates(
        picked.map((x) => ({
          rate_kind: x.rate_kind,
          customer_id: x.customer_id,
          supplier_id: x.supplier_id,
          pickup_location_id: x.pickup_location_id,
          delivery_location_id: x.delivery_location_id,
          empty_return_location_id: x.empty_return_location_id,
          vehicle_class: x.vehicle_class,
          container_size: x.container_size as "20" | "40" | "45" | null,
          max_tons: x.max_tons,
          pricing_unit: x.pricing_unit,
          unit_price: price(x),
          trip_count: x.trip_count,
          price_min: x.price_min,
          price_max: x.price_max,
          last_trip_date: x.last_trip_date,
          last_shipment_code: x.last_shipment_code,
        })),
      );
      if (!r.ok) return void toast.error(r.error);
      toast.success(`Đã ghi ${formatNumber(r.data ?? 0)} tuyến vào bảng giá.`);
      setOn(new Set());
      setOff(new Set());
      reload();
      router.refresh();
    });

  return (
    <ReportGrid
      tableKey="route_rates_trips"
      rows={rows}
      columns={columns}
      view={view}
      getRowId={tripKey}
      emptyText={loading ? "Đang đọc các chuyến đã chạy…" : scope === "can" ? "Bảng giá đã khớp với mọi chuyến trong khoảng ngày này." : "Không có chuyến nào đã có cước trong khoảng ngày này."}
      onExport={exporter<TripRate>("Gia-theo-tuyen-tu-chuyen", "GIÁ THEO TUYẾN TỪ CHUYẾN ĐÃ CHẠY (CHƯA HỖ TRỢ DẦU)")}
      toolbar={
        <div className="flex flex-wrap items-center gap-2">
          <RangeInputs range={range} onChange={setRange} loading={loading} onReload={reload} />
          <NativeSelect aria-label="Giá lấy vào bảng" className="h-8 w-44" value={use} onChange={(e) => setUse(e.target.value as "last" | "common")}>
            <option value="last">Lấy giá gần nhất</option>
            <option value="common">Lấy giá hay dùng nhất</option>
          </NativeSelect>
          <Button size="sm" variant="outline" className="h-8" onClick={() => setScope(scope === "can" ? "tat-ca" : "can")}>
            {scope === "can" ? "Hiện cả tuyến đã khớp" : "Chỉ tuyến mới hoặc khác giá"}
          </Button>
          <Button size="sm" className="h-8" disabled={pending || loading || !picked.length} onClick={save}>
            {pending ? <Loader2 className="animate-spin" /> : <Save />} Ghi {formatNumber(picked.length)} tuyến vào bảng giá
          </Button>
        </div>
      }
    />
  );
}

function Pending({ view, initial, canApply, show3pl }: { view: TableViewConfig | null; initial: Range; canApply: boolean; show3pl: boolean }) {
  const { range, setRange, rows: all, loading, reload } = useRangeData<PendingTrip>(initial, loadPendingTrips);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const has = (r: PendingTrip) => r.customer_price !== null || r.carrier_price !== null;
  const picked = all.filter((r) => has(r) && !off.has(r.id));
  const sel = new Set(picked.map((r) => r.id));
  const priceCell = (need: boolean, p: number | null, unit: string | null) =>
    p !== null ? (
      <span>
        <b>{formatNumber(p)}</b>
        {unit === "ton" ? "/tấn" : ""}
      </span>
    ) : need ? (
      <span className="text-muted-foreground">chưa có giá tuyến</span>
    ) : (
      <span className="text-muted-foreground">đã nhập</span>
    );
  const columns: ReportColumn<PendingTrip>[] = [
    ...(canApply
      ? [
          pickColumn<PendingTrip>(
            sel,
            (fn) => {
              const next = fn(sel);
              setOff(new Set(all.filter((r) => has(r) && !next.has(r.id)).map((r) => r.id)));
            },
            (r) => r.id,
            (r) => r.shipment_code,
            (r) => !has(r),
          ),
        ]
      : []),
    { key: "date", label: "Ngày nhận", width: 95, kind: "date", value: (r) => r.trip_date, render: (r) => formatDate(r.trip_date) },
    {
      key: "code",
      label: "Mã chuyến",
      width: 130,
      value: (r) => r.shipment_code,
      render: (r) => (
        <Link href={`/chuyen-xe/${r.id}`} className="font-medium text-primary hover:underline">
          {r.shipment_code}
        </Link>
      ),
    },
    { key: "customer", label: "Khách hàng", width: 180, value: (r) => r.customer_name },
    { key: "pickup", label: "Điểm nhận", width: 170, value: (r) => r.pickup_name },
    { key: "delivery", label: "Điểm giao", width: 170, value: (r) => r.delivery_name },
    { key: "empty", label: "Điểm hạ rỗng", width: 140, value: (r) => r.empty_return_name },
    { key: "cont", label: "Số cont", width: 120, value: (r) => r.container_no },
    { key: "tons", label: "Tấn", width: 70, align: "right", kind: "number", value: (r) => r.tons, render: (r) => money(r.tons) },
    { key: "plate", label: "Số xe", width: 100, value: (r) => r.plate_number },
    { key: "customer_price", label: "Cước thu khách sẽ điền", width: 160, align: "right", kind: "number", tone: "rev", value: (r) => r.customer_price, render: (r) => priceCell(r.need_customer, r.customer_price, r.customer_unit) },
    ...(show3pl
      ? [
          { key: "carrier", label: "Nhà xe 3PL", width: 150, value: (r: PendingTrip) => r.carrier_name },
          {
            key: "carrier_price",
            label: "Cước 3PL sẽ điền",
            width: 150,
            align: "right" as const,
            kind: "number" as const,
            tone: "cost" as const,
            value: (r: PendingTrip) => r.carrier_price,
            render: (r: PendingTrip) => (r.carrier_name ? priceCell(r.need_carrier, r.carrier_price, r.carrier_unit) : ""),
          },
        ]
      : []),
  ];
  const apply = () =>
    start(async () => {
      const r = await applyRouteRates(picked.map((x) => x.id));
      if (!r.ok || !r.data) return void toast.error(r.ok ? "Không điền được giá." : r.error);
      const d = r.data;
      toast.success(`Đã điền cước thu khách cho ${formatNumber(d.customer)} chuyến${show3pl ? `, cước 3PL cho ${formatNumber(d.carrier)} chuyến` : ""}.`);
      if (d.errors.length) toast.error(`${formatNumber(d.errors.length)} chuyến không điền được: ${d.errors.slice(0, 5).join("; ")}`, { duration: 15000 });
      setOff(new Set());
      reload();
    });
  return (
    <ReportGrid
      tableKey="route_rates_pending"
      rows={all}
      columns={columns}
      view={view}
      getRowId={(r) => r.id}
      emptyText={loading ? "Đang tìm chuyến chưa có giá…" : "Mọi chuyến trong khoảng ngày này đã có cước."}
      onExport={exporter<PendingTrip>("Chuyen-chua-co-gia", "CHUYẾN CHƯA CÓ GIÁ")}
      toolbar={
        <div className="flex flex-wrap items-center gap-2">
          <RangeInputs range={range} onChange={setRange} loading={loading} onReload={reload} />
          {canApply ? (
            <Button size="sm" className="h-8" disabled={pending || loading || !picked.length} onClick={apply}>
              {pending ? <Loader2 className="animate-spin" /> : <Wand2 />} Điền giá cho {formatNumber(picked.length)} chuyến
            </Button>
          ) : null}
        </div>
      }
    />
  );
}
