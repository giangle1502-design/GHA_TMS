"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { ReferenceSelect } from "@/components/entities/reference-select";
import { monthRangeYMD, todayVN } from "@/lib/format";
import { CarrierFilter, type CarrierOption } from "@/components/dispatch/carrier-filter";

type Filters = { tu: string; den: string; tt: string; kh: string; q: string; pl: string; adv: string[] };

export function ShipmentFilterBar({
  filters,
  carriers = null,
  carrierName,
  basePath = "/chuyen-xe",
  keep,
}: {
  filters: Filters;
  /** Trang nhận bộ lọc (mặc định Quản lý chuyến xe) */
  basePath?: string;
  /** Tham số giữ nguyên khi lọc (ví dụ tab đang xem) */
  keep?: Record<string, string>;
  /** Nhà xe 3PL để lọc (null = không hiện ô lọc: người không có quyền xem 3PL) */
  carriers?: CarrierOption[] | null;
  carrierName?: string;
}) {
  const [v, setV] = useState(filters);
  const router = useRouter();
  function apply(next = v) {
    const q = new URLSearchParams();
    for (const k of ["tu", "den", "tt", "kh", "pl", "q"] as const) if (next[k]) q.set(k, next[k]);
    for (const a of next.adv) q.append("a", a);
    for (const [k, val] of Object.entries(keep ?? {})) if (val) q.set(k, val);
    router.push(`${basePath}?${q.toString()}`);
  }
  // Đổi ngày là tự lọc (chờ 0.7 giây sau lần đổi cuối), khỏi quên bấm Lọc
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const okDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && Number(d.slice(0, 4)) >= 2020;
  function setDate(k: "tu" | "den", d: string) {
    const next = { ...v, [k]: d };
    setV(next);
    if (timer.current) clearTimeout(timer.current);
    if (okDate(next.tu) && okDate(next.den) && next.tu <= next.den) timer.current = setTimeout(() => apply(next), 700);
  }
  const dirty = (["tu", "den", "kh", "q"] as const).some((k) => (v[k] ?? "") !== (filters[k] ?? ""));
  function pickMonth(offset: number) {
    const next = { ...v, ...monthRangeYMD(todayVN(), offset) };
    setV(next);
    apply(next);
  }
  return (
    <form
      className={
        carriers
          ? "mb-3 grid gap-2 rounded-lg border bg-card p-3 sm:grid-cols-2 lg:grid-cols-[repeat(2,10rem)_minmax(12rem,1fr)_minmax(10rem,14rem)_minmax(12rem,1fr)_auto] lg:items-end"
          : "mb-3 grid gap-2 rounded-lg border bg-card p-3 sm:grid-cols-2 lg:grid-cols-[repeat(2,10rem)_minmax(12rem,1fr)_minmax(12rem,1fr)_auto] lg:items-end"
      }
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="f-tu" className="text-xs text-muted-foreground">
          Nhận hàng từ ngày
        </Label>
        <Input id="f-tu" type="date" value={v.tu} onChange={(e) => setDate("tu", e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="f-den" className="text-xs text-muted-foreground">
          Đến ngày
        </Label>
        <Input id="f-den" type="date" value={v.den} onChange={(e) => setDate("den", e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="f-kh" className="text-xs text-muted-foreground">
          Khách hàng
        </Label>
        <ReferenceSelect id="f-kh" refKey="customers" value={v.kh} allowQuickCreate={false} onChange={(id) => setV({ ...v, kh: id })} />
      </div>
      {carriers ? (
        <div className="space-y-1">
          <Label htmlFor="f-pl" className="text-xs text-muted-foreground">
            Nhà xe 3PL
          </Label>
          <CarrierFilter
            id="f-pl"
            value={v.pl}
            options={carriers}
            selectedName={carrierName}
            onChange={(pl) => {
              const next = { ...v, pl };
              setV(next);
              apply(next);
            }}
          />
        </div>
      ) : null}
      <div className="space-y-1">
        <Label htmlFor="f-q" className="text-xs text-muted-foreground">
          Tìm mã chuyến, mã đơn, biển số, tài xế, địa điểm
        </Label>
        <Input id="f-q" value={v.q} onChange={(e) => setV({ ...v, q: e.target.value })} placeholder="Gõ để tìm…" />
      </div>
      <Button
        type="submit"
        className={dirty ? "animate-pulse ring-2 ring-amber-400 sm:col-span-2 lg:col-span-1" : "sm:col-span-2 lg:col-span-1"}
        title={dirty ? "Điều kiện lọc đã đổi nhưng bảng chưa cập nhật: bấm Lọc để áp dụng" : undefined}
      >
        <Search /> Lọc
      </Button>
      <div className={carriers ? "flex flex-wrap gap-1.5 sm:col-span-2 lg:col-span-6" : "flex flex-wrap gap-1.5 sm:col-span-2 lg:col-span-5"}>
        <Button type="button" size="sm" variant="outline" onClick={() => pickMonth(0)}>
          Tháng này
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => pickMonth(-1)}>
          Tháng trước
        </Button>
      </div>
    </form>
  );
}
