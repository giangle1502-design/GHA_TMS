"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ReferenceSelect } from "@/components/entities/reference-select";
import { ReportGrid, type ReportColumn } from "@/components/grid/report-grid";
import { formatDate, formatNumber, monthRangeYMD } from "@/lib/format";
import { downloadXlsxBook } from "@/lib/xlsx-client";
import { vndInWords } from "@/lib/freight-statement";
import { GHA_COMPANY } from "@/lib/delivery-note";
import { STOCK_KIND_OPTIONS } from "@/lib/entities/definitions";
import {
  PRICE_MODE_LABEL,
  computeStorage,
  entryMoves,
  tonFactor,
  type PriceMode,
  type StorageEntry,
  type StorageProduct,
  type StorageRow,
} from "@/lib/inventory/storage-fee";
import type { TableViewConfig } from "@/lib/entities/types";
import type { BinOption } from "./stock-report";
import { cn } from "@/lib/utils";

export type PartyInfo = { id: string; code: string; name: string; tax_code: string | null; address: string | null };

const KIND_LABEL: Record<string, string> = Object.fromEntries(STOCK_KIND_OPTIONS.map((o) => [o.value, o.label]));
/** Tồn theo tấn: tối đa 3 số lẻ (1.675 tấn) */
const tonFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
const ton = (v: number) => (v === 0 ? "" : tonFmt.format(v));
const money = (v: number) => formatNumber(Math.round(v));
const dm = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;

const DEFAULTS = {
  khach: { price: 32000, mode: "ton_day" as PriceMode, rule: "Tồn ngày D = Tồn đầu + Nhập − Xuất đến hết ngày D−1 (hàng nhập ngày D tính phí từ ngày D+1; hàng xuất ngày D vẫn tính phí ngày D)." },
  "3pl": { price: 2500, mode: "ton_day" as PriceMode, rule: "Tồn ngày D = Tồn đầu + Nhập − Xuất trong ngày D (tính cả hàng nhập, xuất trong ngày D)." },
};

type Row = StorageRow & { owner_name: string; bin_code: string };

export function StorageStatement(props: {
  loai: "khach" | "3pl";
  tu: string;
  den: string;
  kh: string;
  ncc: string;
  bin: string;
  byBin: boolean;
  bins: BinOption[];
  entries: StorageEntry[];
  products: StorageProduct[];
  customers: PartyInfo[];
  supplier: PartyInfo | null;
  view: TableViewConfig | null;
}) {
  const router = useRouter();
  const d = DEFAULTS[props.loai];
  const [tu, setTu] = useState(props.tu);
  const [den, setDen] = useState(props.den);
  const [price, setPrice] = useState(d.price);
  const [mode, setMode] = useState<PriceMode>(d.mode);
  const [onlyFee, setOnlyFee] = useState(true);
  const [printing, setPrinting] = useState<{ cols: ReportColumn<Row>[]; rows: Row[] } | null>(null);

  const productMap = useMemo(() => new Map(props.products.map((p) => [p.id, p])), [props.products]);
  const custMap = useMemo(() => new Map(props.customers.map((c) => [c.id, c])), [props.customers]);
  const binMap = useMemo(() => new Map(props.bins.map((b) => [b.id, b])), [props.bins]);
  const customer = props.kh ? (custMap.get(props.kh) ?? null) : null;

  const { days, rows } = useMemo(() => {
    const r = computeStorage({
      entries: props.entries,
      products: productMap,
      tu: props.tu,
      den: props.den,
      method: props.loai === "3pl" ? "same_day" : "prev_day",
      byBin: props.byBin,
      binId: props.bin || null,
      ownerId: props.kh || null,
      price,
      priceMode: mode,
    });
    return {
      days: r.days,
      rows: r.rows.map<Row>((x) => ({
        ...x,
        owner_name: x.owner_customer_id ? (custMap.get(x.owner_customer_id)?.code ?? custMap.get(x.owner_customer_id)?.name ?? "") : "Chưa ghi công ty",
        bin_code: x.bin_id ? (binMap.get(x.bin_id)?.code ?? "") : "",
      })),
    };
  }, [props.entries, props.tu, props.den, props.loai, props.byBin, props.bin, props.kh, productMap, custMap, binMap, price, mode]);
  const shown = useMemo(() => (onlyFee ? rows.filter((r) => r.total !== 0) : rows), [rows, onlyFee]);

  const columns = useMemo<ReportColumn<Row>[]>(() => {
    const cols: ReportColumn<Row>[] = [];
    if (props.byBin) cols.push({ key: "bin_code", label: "Vị trí", width: 70, value: (r) => r.bin_code, render: (r) => <Badge variant="info">{r.bin_code}</Badge> });
    if (!props.kh) cols.push({ key: "owner_name", label: "Chủ hàng", width: 90, value: (r) => r.owner_name });
    cols.push(
      { key: "product_code", label: "Mã hàng", width: 120, value: (r) => r.product_code, render: (r) => <span className="font-medium">{r.product_code}</span> },
      { key: "product_name", label: "Tên hàng", width: 180, value: (r) => r.product_name, defaultHidden: true },
      { key: "stock_unit", label: "ĐVT", width: 55, value: (r) => r.stock_unit },
      { key: "opening", label: "Tồn đầu kỳ", width: 90, align: "right", kind: "number", value: (r) => r.opening, render: (r) => ton(r.opening) },
      { key: "in_qty", label: "Nhập", width: 80, align: "right", kind: "number", value: (r) => r.in_qty, render: (r) => ton(r.in_qty), defaultHidden: true },
      { key: "out_qty", label: "Xuất", width: 80, align: "right", kind: "number", value: (r) => r.out_qty, render: (r) => ton(r.out_qty), defaultHidden: true },
    );
    days.forEach((day, i) =>
      cols.push({
        key: `d${day.slice(8, 10)}`,
        label: dm(day),
        width: 62,
        align: "right",
        kind: "number",
        value: (r) => r.daily[i],
        render: (r) => <span className={cn(r.daily[i] < 0 && "text-destructive")}>{ton(r.daily[i])}</span>,
      }),
    );
    cols.push(
      { key: "total", label: "Tổng (tấn-ngày)", width: 100, align: "right", kind: "number", tone: "sum", value: (r) => r.total, render: (r) => <b>{ton(r.total)}</b> },
      { key: "stock_days", label: "Số ngày có tồn", width: 80, align: "right", kind: "number", value: (r) => r.stock_days, defaultHidden: true },
      { key: "price", label: `Đơn giá (${PRICE_MODE_LABEL[mode]})`, width: 100, align: "right", kind: "number", value: () => price, render: () => money(price) },
      { key: "amount", label: "Thành tiền (đ)", width: 120, align: "right", kind: "number", tone: "rev", value: (r) => r.amount, render: (r) => <b>{money(r.amount)}</b> },
    );
    return cols;
  }, [days, props.byBin, props.kh, mode, price]);

  const sum = (list: Row[]) => {
    const total = list.reduce((a, r) => a + r.total, 0);
    const amount = list.reduce((a, r) => a + r.amount, 0);
    return {
      opening: list.reduce((a, r) => a + r.opening, 0),
      in_qty: list.reduce((a, r) => a + r.in_qty, 0),
      out_qty: list.reduce((a, r) => a + r.out_qty, 0),
      daily: days.map((_, i) => list.reduce((a, r) => a + r.daily[i], 0)),
      total,
      stock_days: list.reduce((a, r) => a + r.stock_days, 0),
      amount,
    };
  };
  const footerValue = (cols: ReportColumn<Row>[], list: Row[]) => {
    const t = sum(list);
    return cols.map((c, i) => {
      if (c.key === "opening" || c.key === "in_qty" || c.key === "out_qty" || c.key === "total" || c.key === "stock_days" || c.key === "amount") return t[c.key];
      if (/^d\d\d$/.test(c.key)) return t.daily[days.findIndex((x) => `d${x.slice(8, 10)}` === c.key)];
      if (c.key === "price") return null;
      return i === 0 ? "TỔNG CỘNG" : null;
    });
  };

  const party = props.loai === "3pl" ? props.supplier : customer;
  const scopeLabel = props.bin ? `Vị trí ${binMap.get(props.bin)?.code ?? ""}` : props.byBin ? "Từng vị trí GHA1, GHA2" : "Cả kho GHA";
  const title = props.loai === "3pl" ? `BẢNG KÊ CHI PHÍ LƯU KHO${props.supplier ? ` – ${props.supplier.name.toUpperCase()}` : ""}` : "BẢNG KÊ PHÍ LƯU KHO HÀNG HÓA";
  const period = `Từ ngày ${formatDate(props.tu)} đến ngày ${formatDate(props.den)}`;
  const fileBase = `${props.loai === "3pl" ? `Bang ke luu kho 3PL ${props.supplier?.code ?? ""}` : `Bang ke phi luu kho ${customer?.code ?? "tat ca"}`} ${props.tu}_${props.den}`;

  const go = (p: Record<string, string>) => {
    const sp = new URLSearchParams({ tab: "luu-kho", loai: props.loai, tu: props.tu, den: props.den });
    if (props.kh) sp.set("kh", props.kh);
    if (props.ncc) sp.set("ncc", props.ncc);
    if (props.bin) sp.set("vt", props.bin);
    if (!props.byBin) sp.set("gop", "1");
    for (const [k, v] of Object.entries(p)) {
      if (v) sp.set(k, v);
      else sp.delete(k);
    }
    router.push(`/kho?${sp.toString()}`);
  };
  const shiftMonth = (n: number) => go(monthRangeYMD(props.tu, n));

  /** Phiếu nhập / xuất trong kỳ thuộc phạm vi bảng kê (để đối chiếu) */
  const details = useMemo(() => {
    return props.entries
      .filter((e) => e.entry_date >= props.tu && e.entry_date <= props.den)
      .filter((e) => !props.kh || (e.owner_customer_id ?? "-") === props.kh)
      .filter((e) => entryMoves(e, props.byBin, props.bin || null).length > 0)
      .sort((a, b) => a.entry_date.localeCompare(b.entry_date) || (a.voucher_no ?? "").localeCompare(b.voucher_no ?? ""));
  }, [props.entries, props.tu, props.den, props.kh, props.byBin, props.bin]);

  async function exportXlsx(cols: ReportColumn<Row>[], list: Row[]) {
    const t = sum(list);
    const detailRows = details.map((e) => {
      const p = productMap.get(e.product_id);
      const f = tonFactor(p?.unit).factor;
      const q = Number(e.quantity) * f;
      const isIn = e.kind === "receipt" || e.kind === "opening";
      return [
        formatDate(e.entry_date),
        e.voucher_no ?? "",
        KIND_LABEL[e.kind] ?? e.kind,
        e.bin_id ? (binMap.get(e.bin_id)?.code ?? "") : "",
        e.to_bin_id ? (binMap.get(e.to_bin_id)?.code ?? "") : "",
        p?.code ?? "",
        p?.name ?? "",
        e.owner_customer_id ? (custMap.get(e.owner_customer_id)?.code ?? "") : "",
        e.ref_no ?? "",
        e.partner ?? "",
        isIn ? q : null,
        e.kind === "issue" ? q : null,
        e.kind === "transfer" ? q : null,
        Number(e.quantity),
        p?.unit ?? "",
        e.notes ?? "",
      ];
    });
    await downloadXlsxBook({
      filename: `${fileBase}.xlsx`,
      sheets: [
        {
          sheet: "Bảng kê lưu kho",
          title,
          subtitle: `${period} · ${party ? party.name : "Tất cả công ty"} · ${scopeLabel}`,
          columns: cols.map((c) => ({ label: c.label, width: Math.max(50, c.width), numeric: c.align === "right" })),
          rows: list.map((r) => cols.map((c) => c.value(r) ?? "")),
          footer: footerValue(cols, list),
          notes: [
            "",
            `Cách tính: ${d.rule}`,
            `Thành tiền = Tổng (tấn-ngày) × Đơn giá${mode === "ton_month" ? " ÷ số ngày của tháng" : mode === "day" ? " (theo số ngày có tồn)" : ""}. Đơn giá: ${money(price)} ${PRICE_MODE_LABEL[mode]}.`,
            `Tổng tiền: ${money(t.amount)} đồng. Bằng chữ: ${vndInWords(Math.round(t.amount))}.`,
          ],
        },
        {
          sheet: "Chi tiết nhập xuất",
          title: "CHI TIẾT PHIẾU NHẬP, XUẤT KHO TRONG KỲ (ĐỐI CHIẾU)",
          subtitle: `${period} · ${party ? party.name : "Tất cả công ty"} · ${scopeLabel}`,
          columns: [
            { label: "Ngày", width: 80 },
            { label: "Số phiếu", width: 100 },
            { label: "Loại", width: 90 },
            { label: "Vị trí", width: 60 },
            { label: "Đến vị trí", width: 60 },
            { label: "Mã hàng", width: 110 },
            { label: "Tên hàng", width: 180 },
            { label: "Chủ hàng", width: 70 },
            { label: "Chuyến", width: 100 },
            { label: "Xe / cont", width: 140 },
            { label: "Nhập (tấn)", width: 80, numeric: true },
            { label: "Xuất (tấn)", width: 80, numeric: true },
            { label: "Chuyển (tấn)", width: 80, numeric: true },
            { label: "Số lượng gốc", width: 90, numeric: true },
            { label: "ĐVT gốc", width: 55 },
            { label: "Diễn giải", width: 200 },
          ],
          rows: detailRows,
          footer: ["TỔNG CỘNG", "", "", "", "", "", "", "", "", "", sumCol(detailRows, 10), sumCol(detailRows, 11), sumCol(detailRows, 12), null, "", ""],
        },
      ],
    });
  }

  useEffect(() => {
    if (!printing) return;
    const old = document.title;
    document.title = fileBase;
    const tm = setTimeout(() => {
      window.print();
      document.title = old;
      setPrinting(null);
    }, 80);
    return () => clearTimeout(tm);
  }, [printing, fileBase]);

  const totalsAll = sum(shown);

  return (
    <>
      <div className="mb-3 flex flex-wrap gap-1 print:hidden">
        {(["khach", "3pl"] as const).map((k) => (
          <Link
            key={k}
            href={`/kho?tab=luu-kho&loai=${k}&tu=${props.tu}&den=${props.den}`}
            className={cn("rounded-md border px-3 py-1.5 text-sm", props.loai === k ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}
          >
            {k === "khach" ? "Thu phí lưu kho khách hàng" : "Chi phí thuê kho 3PL (Hải Quân)"}
          </Link>
        ))}
      </div>

      <div className="mb-3 flex flex-wrap items-end gap-3 rounded-lg border bg-card p-3 print:hidden">
        <div className="space-y-1">
          <Label htmlFor="lk-tu">Từ ngày</Label>
          <Input id="lk-tu" type="date" className="h-9 w-40" value={tu} onChange={(e) => setTu(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="lk-den">Đến ngày</Label>
          <Input id="lk-den" type="date" className="h-9 w-40" value={den} onChange={(e) => setDen(e.target.value)} />
        </div>
        <Button variant="outline" className="h-9" onClick={() => go({ tu, den })} disabled={tu === props.tu && den === props.den}>
          Xem
        </Button>
        <div className="flex gap-1">
          <Button variant="ghost" size="sm" className="h-9" onClick={() => shiftMonth(-1)}>
            ‹ Tháng trước
          </Button>
          <Button variant="ghost" size="sm" className="h-9" onClick={() => shiftMonth(1)}>
            Tháng sau ›
          </Button>
        </div>
        {props.loai === "khach" ? (
          <div className="w-72 space-y-1">
            <Label htmlFor="lk-kh">Khách hàng (chủ hàng)</Label>
            <div className="flex gap-1">
              <div className="min-w-0 flex-1">
                <ReferenceSelect id="lk-kh" refKey="customers" value={props.kh} initialLabel={customer?.name} onChange={(v) => go({ kh: v })} />
              </div>
              {props.kh ? (
                <Button variant="ghost" size="sm" className="h-9" onClick={() => go({ kh: "" })} title="Xem tất cả công ty">
                  Tất cả
                </Button>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="w-72 space-y-1">
            <Label htmlFor="lk-ncc">Đơn vị cho thuê kho (3PL)</Label>
            <ReferenceSelect id="lk-ncc" refKey="suppliers" value={props.ncc} initialLabel={props.supplier?.name} onChange={(v) => go({ ncc: v })} />
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor="lk-vt">Vị trí</Label>
          <NativeSelect
            id="lk-vt"
            className="h-9 min-w-40"
            value={props.bin || (props.byBin ? "" : "gop")}
            onChange={(e) => {
              const v = e.target.value;
              if (v === "gop") go({ vt: "", gop: "1" });
              else if (v === "") go({ vt: "", gop: "" });
              else go({ vt: v, gop: "1" });
            }}
          >
            <option value="gop">Gộp cả kho GHA</option>
            <option value="">Từng vị trí (GHA1, GHA2…)</option>
            {props.bins.map((b) => (
              <option key={b.id} value={b.id}>
                Chỉ {b.code}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1">
          <Label htmlFor="lk-gia">Đơn giá (đ)</Label>
          <Input
            id="lk-gia"
            inputMode="numeric"
            className="h-9 w-28 text-right"
            value={formatNumber(price)}
            onChange={(e) => setPrice(Number(e.target.value.replace(/[^\d.]/g, "")) || 0)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="lk-cach">Tính theo</Label>
          <NativeSelect id="lk-cach" className="h-9" value={mode} onChange={(e) => setMode(e.target.value as PriceMode)}>
            {(Object.keys(PRICE_MODE_LABEL) as PriceMode[]).map((k) => (
              <option key={k} value={k}>
                {PRICE_MODE_LABEL[k]}
              </option>
            ))}
          </NativeSelect>
        </div>
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyFee} onChange={(e) => setOnlyFee(e.target.checked)} /> Chỉ mã có phí
        </label>
      </div>

      <div className="mb-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900 print:hidden dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
        <b>Cách tính:</b> {d.rule} Số lượng KG đổi ra tấn. Tổng = cộng tồn các ngày (tấn-ngày); Thành tiền = Tổng × Đơn giá
        {mode === "ton_month" ? " ÷ số ngày của tháng" : mode === "day" ? " (theo số ngày có tồn, không theo số tấn)" : ""}. Tổng tiền đang hiện:{" "}
        <b>{money(totalsAll.amount)} đ</b>. Xuất Excel có thêm sheet <b>Chi tiết nhập xuất</b> ({details.length} phiếu) để đối chiếu; bấm <b>In</b> rồi chọn
        &quot;Lưu dưới dạng PDF&quot; để lưu PDF.
      </div>

      <div className="rounded-lg border bg-card print:hidden">
        <ReportGrid
          key={`${props.loai}-${days.length}-${props.byBin}-${props.kh ? 1 : 0}`}
          tableKey={props.loai === "3pl" ? "storage_fee_3pl" : "storage_fee_customer"}
          rows={shown}
          columns={columns}
          view={props.view}
          getRowId={(r) => r.id}
          defaultPinned={props.byBin ? ["bin_code", "product_code"] : ["product_code"]}
          searchPlaceholder="Tìm mã hàng, chủ hàng…"
          emptyText="Không có hàng tồn trong kỳ này. Kiểm tra tồn đầu kỳ và phiếu nhập, xuất ở tab Phiếu nhập, xuất, tồn đầu kỳ."
          footer={(list) => {
            const t = sum(list);
            const out: Record<string, string> = {
              opening: ton(t.opening),
              in_qty: ton(t.in_qty),
              out_qty: ton(t.out_qty),
              total: ton(t.total),
              stock_days: String(t.stock_days),
              amount: money(t.amount),
            };
            days.forEach((day, i) => (out[`d${day.slice(8, 10)}`] = ton(t.daily[i])));
            out[columns[0].key] = `TỔNG CỘNG (${list.length})`;
            return out;
          }}
          onExport={exportXlsx}
          onPrint={(cols, list) => setPrinting({ cols, rows: list })}
        />
      </div>

      {printing ? (
        <PrintView
          title={title}
          period={period}
          scope={scopeLabel}
          party={party}
          partyLabel={props.loai === "3pl" ? "Đơn vị cho thuê kho" : "Khách hàng"}
          rule={d.rule}
          price={price}
          mode={mode}
          cols={printing.cols}
          rows={printing.rows}
          footer={footerValue(printing.cols, printing.rows)}
          amount={sum(printing.rows).amount}
          tu={props.tu}
          leftSign={props.loai === "3pl" ? `ĐẠI DIỆN ${props.supplier?.name.toUpperCase() ?? "BÊN CHO THUÊ"}` : `ĐẠI DIỆN ${customer?.name.toUpperCase() ?? "KHÁCH HÀNG"}`}
        />
      ) : null}
    </>
  );
}

function sumCol(rows: (string | number | null)[][], i: number) {
  return rows.reduce<number>((a, r) => a + (typeof r[i] === "number" ? (r[i] as number) : 0), 0);
}

function PrintView(p: {
  title: string;
  period: string;
  scope: string;
  party: PartyInfo | null;
  partyLabel: string;
  rule: string;
  price: number;
  mode: PriceMode;
  cols: ReportColumn<Row>[];
  rows: Row[];
  footer: (string | number | null | undefined)[];
  amount: number;
  tu: string;
  leftSign: string;
}) {
  const cell = (v: unknown, right: boolean, key: string) =>
    typeof v === "number" ? (key === "amount" || key === "price" ? money(v) : ton(v)) : right ? "" : String(v ?? "");
  const amount = Math.round(p.amount);
  const fmtVal = (c: ReportColumn<Row>, r: Row) => cell(c.value(r), c.align === "right", c.key);
  return (
    <div className="hidden text-black print:block" style={{ fontFamily: '"Times New Roman", Times, serif' }}>
      <style>{`@media print { @page { size: A4 landscape; margin: 7mm; } html, body { background: #fff !important; } }`}</style>
      <div className="mb-2 grid grid-cols-[1fr_1.4fr_1fr] items-start gap-3 text-[10px]">
        <div>
          <div className="font-bold">{GHA_COMPANY.name}</div>
          <div>MST: {GHA_COMPANY.tax_code}</div>
          <div>Địa chỉ: {GHA_COMPANY.address}</div>
        </div>
        <div className="text-center">
          <div className="text-[15px] font-bold">{p.title}</div>
          <div className="italic">{p.period}</div>
          <div className="italic">{p.scope}</div>
        </div>
        <div>
          <div>{p.partyLabel}:</div>
          <div className="font-bold">{p.party?.name ?? "Tất cả công ty"}</div>
          {p.party?.tax_code ? <div>MST: {p.party.tax_code}</div> : null}
          {p.party?.address ? <div>Địa chỉ: {p.party.address}</div> : null}
        </div>
      </div>
      <table className="w-full border-collapse text-[8px] leading-tight [&_td]:border [&_td]:border-black [&_td]:px-0.5 [&_th]:border [&_th]:border-black [&_th]:px-0.5">
        <thead className="table-header-group">
          <tr className="bg-[#dce6f2]">
            {p.cols.map((c) => (
              <th key={c.key} className="py-0.5 text-center font-bold">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {p.rows.map((r) => (
            <tr key={r.id}>
              {p.cols.map((c) => (
                <td key={c.key} style={{ textAlign: c.align === "right" ? "right" : "left" }} className="whitespace-nowrap">
                  {fmtVal(c, r)}
                </td>
              ))}
            </tr>
          ))}
          <tr className="font-bold">
            {p.cols.map((c, i) => (
              <td key={c.key} style={{ textAlign: c.align === "right" ? "right" : "left" }} className="whitespace-nowrap">
                {cell(p.footer[i], c.align === "right", c.key)}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      <div className="mt-2 break-inside-avoid text-[10px]">
        <div>
          <b>Cách tính:</b> {p.rule} Thành tiền = Tổng (tấn-ngày) × Đơn giá {money(p.price)} {PRICE_MODE_LABEL[p.mode]}
          {p.mode === "ton_month" ? " ÷ số ngày của tháng" : ""}.
        </div>
        <div className="font-bold">Tổng số tiền: {money(amount)} đồng.</div>
        <div className="italic">Bằng chữ: {vndInWords(amount)}.</div>
        <div className="mt-3 grid grid-cols-2 text-center">
          <div />
          <div className="italic">TP. Hồ Chí Minh, ngày ..... tháng ..... năm {p.tu.slice(0, 4)}</div>
          <div className="mt-1 font-bold">{p.leftSign}</div>
          <div className="mt-1 font-bold">ĐẠI DIỆN GHA LOGISTICS &amp; SERVICE</div>
          <div className="italic">(Ký, ghi rõ họ tên, đóng dấu)</div>
          <div className="italic">(Ký, ghi rõ họ tên, đóng dấu)</div>
          <div className="h-20" />
        </div>
      </div>
    </div>
  );
}
