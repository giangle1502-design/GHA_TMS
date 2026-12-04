"use client";
import { useMemo } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ReportGrid, type ReportColumn } from "@/components/grid/report-grid";
import { formatNumber } from "@/lib/format";
import { round0, type TruckRateCard } from "@/lib/truck-rate";
import type { TableViewConfig } from "@/lib/entities/types";
import { cn } from "@/lib/utils";

type Row = {
  i: number;
  stt: number;
  pickup: string;
  destination: string;
  price: number | null;
  suggest: number;
};

const pct = (f: number) => Math.round((f - 1) * 10000) / 100;

/**
 * Bảng giá xe tải theo khu vực giao (đ/tấn, SQL 9050) dùng khung bảng chung (chọn cột, lưu cấu hình).
 * Cột "Giá sau x%" theo từng khoảng giá dầu như file báo giá; có số tấn thì thêm Đơn giá chuyến và Cước.
 */
export function ZoneRateGrid({
  card,
  view,
  tableKey,
  billableTons,
  fuelPct,
  selected,
  suggested = [],
  onSelect,
  onPick,
  pickLabel = "Lấy giá",
}: {
  card: TruckRateCard;
  view: TableViewConfig | null;
  tableKey: string;
  /** Số tấn tính tiền (đã áp tối thiểu); null = chưa có */
  billableTons: number | null;
  fuelPct: number;
  selected?: number;
  /** Các dòng khớp địa chỉ điểm giao (lên đầu bảng) */
  suggested?: number[];
  /** Bấm dòng: chọn khu vực để tính cước */
  onSelect?: (i: number) => void;
  /** Nút trên dòng: lấy giá dòng này */
  onPick?: (i: number) => void;
  pickLabel?: string;
}) {
  const rows = useMemo<Row[]>(() => {
    const list = (card.zone_rates ?? []).map((z, i) => ({
      i,
      stt: i + 1,
      pickup: z.pickup,
      destination: z.destination,
      price: z.price,
      suggest: suggested.indexOf(i),
    }));
    return suggested.length ? [...list].sort((a, b) => (a.suggest < 0 ? 1e6 : a.suggest) - (b.suggest < 0 ? 1e6 : b.suggest) || a.i - b.i) : list;
  }, [card.zone_rates, suggested]);

  const columns = useMemo<ReportColumn<Row>[]>(() => {
    const trip = (r: Row) => (r.price === null || billableTons === null ? null : round0(r.price * billableTons));
    const cols: ReportColumn<Row>[] = [
      {
        key: "stt",
        label: "STT",
        width: 56,
        align: "right",
        kind: "number",
        value: (r) => r.stt,
      },
      {
        key: "pickup",
        label: "Điểm lấy hàng",
        width: 130,
        value: (r) => r.pickup,
      },
      {
        key: "destination",
        label: "Khu vực giao",
        width: 340,
        value: (r) => r.destination,
        render: (r) => (
          <span className={cn("whitespace-normal", selected === r.i && "font-semibold text-primary")}>
            {r.destination}
            {r.suggest >= 0 ? (
              <Badge variant="success" className="ml-2">
                Gợi ý
              </Badge>
            ) : null}
          </span>
        ),
      },
      {
        key: "price",
        label: "Đơn giá/tấn chưa dầu",
        width: 130,
        align: "right",
        kind: "number",
        tone: "rev",
        value: (r) => r.price,
        render: (r) => <b className="tabular-nums">{r.price === null ? "–" : formatNumber(r.price)}</b>,
      },
    ];
    if (billableTons !== null) {
      cols.push(
        {
          key: "trip",
          label: `Đơn giá chuyến (× ${formatNumber(billableTons)} tấn)`,
          width: 150,
          align: "right",
          kind: "number",
          value: trip,
          render: (r) => <span className="tabular-nums">{formatNumber(trip(r))}</span>,
        },
        {
          key: "freight",
          label: `Cước gồm dầu ${formatNumber(fuelPct)}%`,
          width: 150,
          align: "right",
          kind: "number",
          tone: "sum",
          value: (r) => {
            const t = trip(r);
            return t === null ? null : round0(t * (1 + fuelPct / 100));
          },
          render: (r) => {
            const t = trip(r);
            return <b className="tabular-nums">{t === null ? "–" : formatNumber(round0(t * (1 + fuelPct / 100)))}</b>;
          },
        },
      );
    }
    card.fuel_bands.forEach((b, k) => {
      if (Math.abs(b.factor - 1) < 1e-9) return;
      cols.push({
        key: `f${k}`,
        label: `Giá/tấn sau ${formatNumber(pct(b.factor))}%`,
        hint: `Giá dầu ${formatNumber(b.from_price)} – ${formatNumber(b.to_price)} đ/lít`,
        width: 120,
        align: "right",
        kind: "number",
        defaultHidden: billableTons !== null,
        value: (r) => (r.price === null ? null : round0(r.price * b.factor)),
        render: (r) => <span className="tabular-nums">{r.price === null ? "–" : formatNumber(round0(r.price * b.factor))}</span>,
      });
    });
    if (onPick)
      cols.push({
        key: "pick",
        label: "",
        width: 96,
        value: () => "",
        render: (r) =>
          r.price === null ? null : (
            <Button
              size="sm"
              variant={r.suggest === 0 || selected === r.i ? "default" : "outline"}
              onClick={(e) => {
                e.stopPropagation();
                onPick(r.i);
              }}
            >
              {pickLabel}
            </Button>
          ),
      });
    return cols;
  }, [card.fuel_bands, billableTons, fuelPct, selected, onPick, pickLabel]);

  return (
    <ReportGrid
      tableKey={tableKey}
      rows={rows}
      columns={columns}
      view={view}
      getRowId={(r) => String(r.i)}
      defaultPinned={["destination"]}
      searchPlaceholder="Tìm khu vực giao…"
      emptyText="Bảng giá chưa có dòng nào."
      onRowClick={onSelect ? (r) => onSelect(r.i) : undefined}
      rowTitle={onSelect ? "Bấm để chọn khu vực này" : undefined}
    />
  );
}
