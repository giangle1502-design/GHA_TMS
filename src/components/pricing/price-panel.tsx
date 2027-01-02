"use client";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { Loader2, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { TruckRateMatrix } from "@/components/pricing/truck-rate-matrix";
import { cn } from "@/lib/utils";
import { formatDate, formatNumber } from "@/lib/format";
import { CARD_KIND_LABEL, isZoneCard, quoteTruck, quoteZone, suggestZones, toNum } from "@/lib/truck-rate";
import { ZoneRateGrid } from "@/components/pricing/zone-rate-grid";
import { deleteTruckRateCard } from "@/app/(app)/bang-gia/xe-tai/actions";
import { rateVehicleLabel } from "@/lib/pricing/route-rate";
import { getShipmentPriceOptions, type ContPriceOption, type PriceOptions } from "@/lib/pricing/price-actions";

type Tab = "cont" | "truck" | "route";

/**
 * Bảng giá phù hợp với chuyến (giá theo tuyến của khách hàng, xe tải, cố định): bấm "Lấy giá" để điền Đơn giá (chưa dầu) và % hỗ trợ dầu.
 * Dùng trong khung Nhập cước (Điều phối, Quản lý chuyến xe, chi tiết chuyến).
 */
export function PricePanel({
  shipmentId,
  fuel,
  pricingUnit,
  onChoose,
}: {
  shipmentId: string;
  fuel: number | null;
  /** Đơn vị tính cước của chuyến: "ton" thì lấy đơn giá/tấn, còn lại lấy đơn giá chuyến */
  pricingUnit?: string | null;
  onChoose: (unitPrice: number, fuelRate: number | null, label: string) => void;
}) {
  const [opts, setOpts] = useState<PriceOptions | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("cont");
  const [cardId, setCardId] = useState("");
  const [calc, setCalc] = useState({ km: "", tons: "", fuel: "" });

  const [deleting, startDelete] = useTransition();

  /** Tải (lại) bảng giá; first = lần đầu mở khung thì chọn sẵn bảng giá + tab phù hợp */
  const load = useCallback(
    (first: boolean) =>
      getShipmentPriceOptions(shipmentId).then((r) => {
        if (!r.ok || !r.data) {
          if (first) setErr(r.ok ? "Không tải được bảng giá." : r.error);
          return;
        }
        const o = r.data;
        setOpts(o);
        setCardId((cur) => {
          if (!first && o.truckCards.some((c) => c.id === cur)) return cur;
          // Bảng giá theo khu vực có dòng khớp điểm giao (và điểm lấy hàng) lên trước
          const ranked = o.truckCards
            .map((c, i) => ({
              c,
              i,
              s: isZoneCard(c) ? suggestZones(c, o.shipment.delivery_text, o.shipment.pickup_text).length : 0,
            }))
            .sort((a, b) => Number(b.s > 0) - Number(a.s > 0) || a.i - b.i);
          return ranked[0]?.c.id ?? "";
        });
        if (first) {
          setCalc({
            km: o.shipment.distance_km === null ? "" : String(o.shipment.distance_km),
            tons: o.shipment.tons === null ? "" : String(o.shipment.tons),
            fuel: "",
          });
          setTab(o.shipment.is_container ? "cont" : o.truckCards.length ? "truck" : o.cont.length ? "cont" : "route");
        }
      }),
    [shipmentId],
  );

  useEffect(() => {
    void load(true);
    // Thêm / sửa bảng giá ở thẻ khác rồi quay lại: tải lại danh sách bảng giá
    const onFocus = () => void load(false);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);

  const card = opts?.truckCards.find((c) => c.id === cardId) ?? null;
  const zone = isZoneCard(card);
  const quote = useMemo(
    () =>
      card && !isZoneCard(card)
        ? quoteTruck(card, {
            km: toNum(calc.km),
            tons: toNum(calc.tons),
            fuelPrice: toNum(calc.fuel),
          })
        : null,
    [card, calc],
  );
  const zq = useMemo(
    () =>
      card && isZoneCard(card)
        ? quoteZone(card, {
            zoneIndex: -1,
            tons: toNum(calc.tons),
            fuelPrice: toNum(calc.fuel),
          })
        : null,
    [card, calc],
  );
  const suggested = useMemo(() => (card && opts && isZoneCard(card) ? suggestZones(card, opts.shipment.delivery_text, opts.shipment.pickup_text) : []), [card, opts]);
  const byTon = pricingUnit === "ton";

  const pickZone = (i: number) => {
    if (!card || !zq) return;
    const z = card.zone_rates?.[i];
    if (!z || z.price === null) return;
    const label = `${card.name}: ${z.pickup ? `${z.pickup} → ` : ""}${z.destination}`;
    if (byTon) return onChoose(z.price, zq.fuelPct, `${label} (đơn giá/tấn)`);
    if (zq.billableTons === null) return void toast.error("Nhập trọng lượng (tấn) để tính đơn giá chuyến.");
    onChoose(Math.round(z.price * zq.billableTons), zq.fuelPct, `${label}: ${formatNumber(z.price)}/tấn × ${formatNumber(zq.billableTons)} tấn`);
  };

  const removeCard = () => {
    if (!card?.id || !confirm(`Xóa bảng giá "${card.name}"?`)) return;
    startDelete(async () => {
      const r = await deleteTruckRateCard(card.id!);
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.message ?? "Đã xóa.");
      setCardId("");
      await load(false);
    });
  };
  const choose = onChoose;
  /** Giá theo tuyến: chuyến và dòng giá khác đơn vị tính (chuyến / tấn) thì quy đổi theo số tấn */
  const pickRate = (c: ContPriceOption) => {
    const label = `giá theo tuyến ${c.pickup_name} → ${c.delivery_name}`;
    const pct = c.fuel_support_rate ?? fuel;
    if ((c.pricing_unit === "ton") === byTon) return choose(c.unit_price, pct, label);
    const t = opts?.shipment.tons ?? null;
    if (!t) return void toast.error("Chuyến chưa có trọng lượng (tấn) để quy đổi đơn giá.");
    if (byTon) return choose(Math.round(c.unit_price / t), pct, `${label} (${formatNumber(c.unit_price)}/chuyến ÷ ${formatNumber(t)} tấn)`);
    choose(Math.round(c.unit_price * t), pct, `${label} (${formatNumber(c.unit_price)}/tấn × ${formatNumber(t)} tấn)`);
  };

  if (err)
    return (
      <Alert variant="destructive">
        <AlertDescription>{err}</AlertDescription>
      </Alert>
    );
  if (!opts)
    return (
      <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Đang tải bảng giá…
      </div>
    );
  const s = opts.shipment;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {s.customer_name} · {s.pickup_name} → {s.delivery_name}
        {s.empty_return_name ? ` → hạ rỗng ${s.empty_return_name}` : ""} · {formatDate(s.trip_date)}
        {s.container_no ? ` · Cont ${s.container_no}${s.container_size ? ` (${s.container_size}')` : ""}` : ""}
        {s.tons !== null ? ` · ${formatNumber(s.tons)} tấn` : ""}
      </p>
      {opts.missingTables ? (
        <Alert>
          <AlertDescription>Chưa có giá theo tuyến / bảng giá xe tải: cần chạy file SQL 9076 (và 9022 nếu chưa chạy) trong Supabase.</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-wrap gap-1 border-b">
        {(
          [
            ["cont", `Giá theo tuyến (${opts.cont.filter((c) => c.match > 0).length}/${opts.cont.length})`],
            ["truck", `Xe tải (${opts.truckCards.length})`],
            ["route", `Bảng giá cố định (${opts.routePrices.length})`],
          ] as const
        ).map(([k, l]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={cn("-mb-px border-b-2 px-4 py-2 text-sm", tab === k ? "border-primary font-medium text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {l}
          </button>
        ))}
      </div>

      {tab === "cont" ? (
        opts.cont.length ? (
          <div className="max-h-[45vh] overflow-auto rounded-md border">
            <table className="w-full border-collapse text-sm">
              <thead className="sticky top-0 bg-muted">
                <tr className="[&>th]:border-b [&>th]:px-3 [&>th]:py-2 [&>th]:text-left [&>th]:font-semibold [&>th]:whitespace-nowrap">
                  <th>Điểm nhận</th>
                  <th>Điểm giao</th>
                  <th>Điểm hạ rỗng</th>
                  <th>Loại xe</th>
                  <th className="!text-right">Đơn giá chưa dầu</th>
                  <th className="!text-right">% dầu</th>
                  <th className="!text-right">Số chuyến</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {opts.cont.map((c) => (
                  <tr key={c.id} className={cn("border-b [&>td]:px-3 [&>td]:py-2", c.match === 3 ? "bg-primary/10" : c.match > 0 ? "bg-primary/5" : undefined)}>
                    <td>{c.pickup_name}</td>
                    <td>{c.delivery_name}</td>
                    <td>{c.empty_return_name ?? "–"}</td>
                    <td>{rateVehicleLabel(c)}</td>
                    <td className="text-right font-semibold tabular-nums">{formatNumber(c.unit_price)}{c.pricing_unit === "ton" ? "/tấn" : ""}</td>
                    <td className="text-right tabular-nums">{c.fuel_support_rate === null ? "chung" : `${formatNumber(c.fuel_support_rate)}%`}</td>
                    <td className="text-right tabular-nums">{formatNumber(c.trip_count)}</td>
                    <td className="text-right whitespace-nowrap">
                      {c.match === 3 ? (
                        <Badge variant="success" className="mr-2">
                          Đúng tuyến
                        </Badge>
                      ) : c.match > 0 ? (
                        <Badge variant="warning" className="mr-2">
                          Gần đúng
                        </Badge>
                      ) : null}
                      <Button
                        size="sm"
                        variant={c.match === 3 ? "default" : "outline"}
                        onClick={() => pickRate(c)}
                      >
                        Lấy giá
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyNote href="/bang-gia/theo-tuyen" text="Khách hàng này chưa có giá theo tuyến." link="Lấy giá từ chuyến đã chạy" />
        )
      ) : null}

      {tab === "truck" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-64 flex-1 space-y-1.5">
              <Label>Bảng giá</Label>
              <NativeSelect value={cardId} onChange={(e) => setCardId(e.target.value)} disabled={!opts.truckCards.length}>
                {!opts.truckCards.length ? <option value="">Chưa có bảng giá xe tải đang hiệu lực</option> : null}
                {opts.truckCards.map((c) => (
                  <option key={c.id!} value={c.id!}>
                    {c.name}
                    {` · ${CARD_KIND_LABEL[c.card_kind ?? "km_ton"]}`}
                    {c.customer_name ? ` · ${c.customer_name}` : ""}
                  </option>
                ))}
              </NativeSelect>
            </div>
            {opts.perms.create ? (
              <Button asChild size="icon" variant="outline" title="Thêm bảng giá mới (mở thẻ mới; lưu xong quay lại đây là có trong danh sách)">
                <Link href="/bang-gia/xe-tai?moi=khu-vuc" target="_blank">
                  <Plus />
                </Link>
              </Button>
            ) : null}
            {opts.perms.update && card?.id ? (
              <Button asChild size="icon" variant="outline" title={`Sửa bảng giá "${card.name}" (mở thẻ mới)`}>
                <Link href={`/bang-gia/xe-tai?id=${card.id}&sua=1`} target="_blank">
                  <Pencil />
                </Link>
              </Button>
            ) : null}
            {opts.perms.delete && card?.id ? (
              <Button size="icon" variant="outline" className="text-destructive" title={`Xóa bảng giá "${card.name}"`} onClick={removeCard} disabled={deleting}>
                {deleting ? <Loader2 className="animate-spin" /> : <Trash2 />}
              </Button>
            ) : null}
            <Button size="icon" variant="ghost" title="Tải lại danh sách bảng giá" onClick={() => void load(false)}>
              <RefreshCw />
            </Button>
          </div>
          {!card ? (
            <EmptyNote href="/bang-gia/xe-tai" text="Chưa có bảng giá xe tải đang hiệu lực." link="Mở bảng giá xe tải" />
          ) : zone ? (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="fp-tons">Trọng lượng (tấn)</Label>
                  <Input id="fp-tons" inputMode="decimal" value={calc.tons} onChange={(e) => setCalc((x) => ({ ...x, tons: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="fp-fuel">Giá dầu (tùy chọn)</Label>
                  <Input id="fp-fuel" inputMode="decimal" value={calc.fuel} placeholder="đ/lít" onChange={(e) => setCalc((x) => ({ ...x, fuel: e.target.value }))} />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Đơn giá/tấn CHƯA hỗ trợ dầu.{" "}
                {byTon
                  ? "Chuyến tính cước theo tấn: Lấy giá điền đơn giá/tấn."
                  : `Lấy giá điền Đơn giá chuyến = đơn giá/tấn × số tấn${card.min_tons ? ` (dưới ${formatNumber(card.min_tons)} tấn tính ${formatNumber(card.min_tons)} tấn)` : ""}.`}{" "}
                % dầu <b>{formatNumber(zq?.fuelPct ?? 0)}%</b> lấy theo giá dầu nhập ở trên (để trống thì dùng % mặc định của bảng giá).
                {suggested.length ? ' Dòng "Gợi ý" khớp địa chỉ điểm giao.' : ""}
                {zq?.warnings.length ? <span className="text-destructive"> {zq.warnings.join(" ")}</span> : null}
              </p>
              <div className="max-h-[45vh] overflow-auto rounded-md border">
                <ZoneRateGrid
                  card={card}
                  view={opts.zoneView}
                  tableKey="truck_zone_rates_pick"
                  billableTons={zq?.billableTons ?? null}
                  fuelPct={zq?.fuelPct ?? 0}
                  suggested={suggested}
                  onPick={pickZone}
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="fp-km">Quãng đường (km)</Label>
                  <Input
                    id="fp-km"
                    inputMode="decimal"
                    value={calc.km}
                    placeholder={opts.shipment.distance_km === null ? "chưa có km của tuyến" : undefined}
                    onChange={(e) => setCalc((x) => ({ ...x, km: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="fp-tons">Trọng lượng (tấn)</Label>
                  <Input id="fp-tons" inputMode="decimal" value={calc.tons} onChange={(e) => setCalc((x) => ({ ...x, tons: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="fp-fuel">Giá dầu (tùy chọn)</Label>
                  <Input id="fp-fuel" inputMode="decimal" value={calc.fuel} placeholder="đ/lít" onChange={(e) => setCalc((x) => ({ ...x, fuel: e.target.value }))} />
                </div>
              </div>
              {quote ? (
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  {quote.warnings.length ? <span className="text-destructive">{quote.warnings.join(" ")}</span> : null}
                  {quote.unitPrice !== null ? (
                    <>
                      <span>
                        Ô đang tô: đơn giá chưa dầu <b>{formatNumber(quote.unitPrice)}</b>, dầu {formatNumber(quote.fuelPct)}%, cước <b>{formatNumber(quote.freight)}</b>
                        {quote.loadingFee !== null ? `, phí bốc xếp ${formatNumber(quote.loadingFee)}` : ""}
                      </span>
                      <Button
                        size="sm"
                        onClick={() => choose(quote.unitPrice!, quote.fuelPct, `${card.name}: ${card.distance_bands[quote.distanceIndex].label}, ${card.weight_bands[quote.weightIndex].label}`)}
                      >
                        Lấy giá ô này
                      </Button>
                    </>
                  ) : null}
                </div>
              ) : null}
              <p className="text-xs text-muted-foreground">
                Bảng hiện đơn giá CHƯA hỗ trợ dầu. Bấm vào ô bất kỳ để lấy giá ô đó; % dầu lấy theo giá dầu nhập ở trên (để trống thì dùng % dầu mặc định của bảng giá).
              </p>
              <div className="max-h-[40vh] overflow-auto">
                <TruckRateMatrix
                  card={card}
                  mode="base"
                  fuelPct={quote?.fuelPct ?? card.default_fuel_pct}
                  highlight={quote && quote.distanceIndex >= 0 && quote.weightIndex >= 0 ? { di: quote.distanceIndex, wi: quote.weightIndex } : null}
                  onPick={(i, j) => {
                    const raw = card.prices[i]?.[j];
                    if (raw === null || raw === undefined) return;
                    choose(raw, quote?.fuelPct ?? card.default_fuel_pct, `${card.name}: ${card.distance_bands[i].label}, ${card.weight_bands[j].label}`);
                  }}
                />
              </div>
            </div>
          )}
        </div>
      ) : null}

      {tab === "route" ? (
        opts.routePrices.length ? (
          <table className="w-full border-collapse text-sm">
            <thead className="bg-muted">
              <tr className="[&>th]:border-b [&>th]:px-3 [&>th]:py-2 [&>th]:text-left [&>th]:font-semibold">
                <th>Mã</th>
                <th className="!text-right">Đơn giá</th>
                <th>Đơn vị</th>
                <th className="!text-right">% dầu</th>
                <th>Hiệu lực</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {opts.routePrices.map((p) => (
                <tr key={p.id} className="border-b [&>td]:px-3 [&>td]:py-2">
                  <td>{p.code}</td>
                  <td className="text-right font-semibold tabular-nums">{formatNumber(p.unit_price)}</td>
                  <td>{p.pricing_unit === "trip" ? "chuyến" : p.pricing_unit === "ton" ? "tấn" : p.pricing_unit}</td>
                  <td className="text-right tabular-nums">{p.fuel_support_rate === null ? "–" : `${formatNumber(p.fuel_support_rate)}%`}</td>
                  <td>
                    {formatDate(p.effective_from)}
                    {p.effective_to ? ` – ${formatDate(p.effective_to)}` : ""}
                  </td>
                  <td className="text-right">
                    <Button size="sm" variant="outline" onClick={() => choose(p.unit_price, p.fuel_support_rate ?? fuel, `bảng giá ${p.code}`)}>
                      Lấy giá
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <EmptyNote href="/bang-gia" text="Không có bảng giá cố định khớp với chuyến này." link="Mở bảng giá cố định" />
        )
      ) : null}
    </div>
  );
}

function EmptyNote({ text, href, link }: { text: string; href: string; link: string }) {
  return (
    <p className="py-6 text-center text-sm text-muted-foreground">
      {text}{" "}
      <Link href={href} target="_blank" className="text-primary underline">
        {link}
      </Link>
    </p>
  );
}
