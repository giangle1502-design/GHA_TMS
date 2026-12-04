"use client";
import { useMemo, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { Search, Share2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { ReportGrid, type ReportColumn } from "@/components/grid/report-grid";
import { formatDate, formatNumber } from "@/lib/format";
import { downloadXlsx } from "@/lib/xlsx-client";
import { CUSTOMER_TRIP_STATUS, CUSTOMER_TRIPS_TABLE_KEY, type CustomerTripRow } from "@/lib/customer-trips";
import type { TableViewConfig } from "@/lib/entities/types";
import { cn } from "@/lib/utils";
import { saveCustomerTripsDefault } from "./actions";

const TONE: Record<string, "muted" | "info" | "purple" | "success"> = { gray: "muted", blue: "info", purple: "purple", green: "success" };
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

const COLUMNS: ReportColumn<CustomerTripRow>[] = [
  { key: "delivery_date", label: "Ngày giao", width: 96, value: (r) => formatDate(r.delivery_date) },
  { key: "pickup_at", label: "Ngày nhận hàng", width: 104, value: (r) => formatDate(r.pickup_at), defaultHidden: true },
  { key: "route", label: "Tuyến đường", width: 300, value: (r) => r.route, render: (r) => <span className="whitespace-normal">{r.route}</span> },
  { key: "pickup_name", label: "Điểm nhận", width: 180, value: (r) => r.pickup_name, defaultHidden: true },
  { key: "delivery_name", label: "Điểm giao", width: 180, value: (r) => r.delivery_name, defaultHidden: true },
  { key: "empty_return_name", label: "Điểm hạ rỗng", width: 160, value: (r) => r.empty_return_name, defaultHidden: true },
  { key: "plate_number", label: "Số xe", width: 100, value: (r) => r.plate_number },
  { key: "vehicle_type_name", label: "Loại xe", width: 110, value: (r) => r.vehicle_type_name, defaultHidden: true },
  { key: "container_no", label: "Số cont", width: 120, value: (r) => r.container_no },
  {
    key: "goods",
    label: "Hàng hóa (mã – tên – số bao)",
    width: 340,
    value: (r) => r.goods,
    render: (r) => <span className="whitespace-pre-line">{r.goods}</span>,
  },
  { key: "total_bags", label: "Tổng số bao", width: 90, align: "right", kind: "number", value: (r) => r.total_bags, render: (r) => formatNumber(r.total_bags), defaultHidden: true },
  { key: "total_kg", label: "Tổng KG", width: 100, align: "right", kind: "number", value: (r) => r.total_kg, render: (r) => formatNumber(r.total_kg), defaultHidden: true },
  {
    key: "status",
    label: "Tình trạng vận chuyển",
    width: 140,
    kind: "select",
    options: CUSTOMER_TRIP_STATUS.map((s) => ({ value: s.label, label: s.label })),
    value: (r) => r.status_label,
    render: (r) => {
      const s = CUSTOMER_TRIP_STATUS.find((x) => x.value === r.status);
      return <Badge variant={TONE[s?.tone ?? "gray"]}>{r.status_label}</Badge>;
    },
  },
  { key: "delivered_at", label: "Ngày hoàn thành", width: 104, value: (r) => formatDate(r.delivered_at), defaultHidden: true },
  { key: "shipment_code", label: "Mã chuyến", width: 120, value: (r) => r.shipment_code, defaultHidden: true },
  { key: "order_code", label: "Mã đơn", width: 120, value: (r) => r.order_code, defaultHidden: true },
  { key: "customer_name", label: "Khách hàng", width: 160, value: (r) => r.customer_name, defaultHidden: true },
];

export function TripTracker(props: {
  rows: CustomerTripRow[];
  view: TableViewConfig | null;
  filters: { tu: string; den: string; kh: string };
  staff: boolean;
  canSetDefault: boolean;
  customers: { id: string; code: string; name: string }[];
  truncated: boolean;
  maxRows: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [tu, setTu] = useState(props.filters.tu);
  const [den, setDen] = useState(props.filters.den);
  const [kh, setKh] = useState(props.filters.kh);
  const [company, setCompany] = useState("");
  const [status, setStatus] = useState("");
  const [pending, start] = useTransition();

  // Tài khoản khách gắn nhiều công ty: chọn từng công ty (lọc tại chỗ)
  const companies = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of props.rows) if (r.customer_id) m.set(r.customer_id, r.customer_name || r.customer_code);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], "vi"));
  }, [props.rows]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of props.rows) if (!company || r.customer_id === company) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [props.rows, company]);
  const rows = useMemo(
    () => props.rows.filter((r) => (!company || r.customer_id === company) && (!status || r.status === status)),
    [props.rows, company, status],
  );

  const apply = (e: React.FormEvent) => {
    e.preventDefault();
    const q = new URLSearchParams({ tu, den });
    if (kh) q.set("kh", kh);
    start(() => router.push(`${pathname}?${q.toString()}`));
  };

  const title = `Theo dõi chuyến hàng từ ${dmy(props.filters.tu)} đến ${dmy(props.filters.den)}`;

  return (
    <>
      <div className="mb-3 flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Theo dõi chuyến hàng</h1>
        <p className="text-sm text-muted-foreground">
          Các chuyến của {props.staff ? "khách hàng (xem trước giống tài khoản khách)" : "công ty bạn"}: ngày giao, tuyến đường, số xe, số cont, hàng hóa và tình trạng vận chuyển. Bấm nút
          &quot;Cột&quot; để chọn cột muốn xem rồi &quot;Lưu cấu hình&quot;.
        </p>
      </div>

      <form onSubmit={apply} className="mb-3 flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="tu">Từ ngày</Label>
          <Input id="tu" type="date" value={tu} onChange={(e) => setTu(e.target.value)} className="w-40" />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="den">Đến ngày</Label>
          <Input id="den" type="date" value={den} onChange={(e) => setDen(e.target.value)} className="w-40" />
        </div>
        {props.staff ? (
          <div className="flex flex-col gap-1">
            <Label htmlFor="kh">Khách hàng</Label>
            <NativeSelect id="kh" value={kh} onChange={(e) => setKh(e.target.value)} className="w-64">
              <option value="">Tất cả khách hàng</option>
              {props.customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} – {c.name}
                </option>
              ))}
            </NativeSelect>
          </div>
        ) : null}
        <Button type="submit" disabled={pending}>
          <Search className="size-4" /> Xem
        </Button>
        {!props.staff && companies.length > 1 ? (
          <div className="flex flex-col gap-1">
            <Label htmlFor="cty">Công ty</Label>
            <NativeSelect id="cty" value={company} onChange={(e) => setCompany(e.target.value)} className="w-56">
              <option value="">Tất cả</option>
              {companies.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </NativeSelect>
          </div>
        ) : null}
        {props.canSetDefault ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            title='Chọn cột, kéo độ rộng, bấm "Lưu cấu hình" của bảng, rồi bấm nút này: tài khoản khách sẽ thấy đúng các cột đó'
            onClick={() =>
              start(async () => {
                const res = await saveCustomerTripsDefault();
                if (res.ok) toast.success(res.message ?? "Đã lưu.");
                else toast.error(res.error);
              })
            }
          >
            <Share2 className="size-4" /> Dùng cấu hình của tôi làm mặc định cho khách
          </Button>
        ) : null}
      </form>

      <div className="mb-2 flex flex-wrap gap-1.5">
        {[{ value: "", label: "Tất cả", tone: "gray" }, ...CUSTOMER_TRIP_STATUS].map((s) => {
          const n = s.value ? (counts[s.value] ?? 0) : Object.values(counts).reduce((a, b) => a + b, 0);
          return (
            <button
              key={s.value || "all"}
              type="button"
              onClick={() => setStatus(s.value)}
              className={cn(
                "rounded-full border px-3 py-1 text-sm transition-colors",
                status === s.value ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
              )}
            >
              {s.label} <span className="opacity-70">({formatNumber(n)})</span>
            </button>
          );
        })}
      </div>

      {props.truncated ? (
        <p className="mb-2 text-sm text-amber-700">Chỉ hiện {formatNumber(props.maxRows)} chuyến mới nhất. Chọn khoảng ngày ngắn hơn để xem đủ.</p>
      ) : null}

      <div className="rounded-lg border bg-card">
        <ReportGrid
          tableKey={CUSTOMER_TRIPS_TABLE_KEY}
          rows={rows}
          columns={COLUMNS}
          view={props.view}
          getRowId={(r) => r.id}
          defaultPinned={["delivery_date"]}
          searchPlaceholder="Tìm: số xe, số cont, mã hàng, điểm giao…"
          emptyText="Không có chuyến trong khoảng ngày này."
          onExport={(cols, list) =>
            downloadXlsx({
              filename: `Theo-doi-chuyen-hang-${props.filters.tu}-${props.filters.den}.xlsx`,
              sheet: "Chuyến hàng",
              title: title.toUpperCase(),
              columns: cols.map((c) => ({ label: c.label, width: Math.max(8, Math.round(c.width / 7)), numeric: c.align === "right" })),
              rows: list.map((r) => cols.map((c) => c.value(r) ?? "")),
            })
          }
        />
      </div>
    </>
  );
}
