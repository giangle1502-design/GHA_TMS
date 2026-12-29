"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRightLeft, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ReferenceSelect } from "@/components/entities/reference-select";
import { ReportGrid, type ReportColumn } from "@/components/grid/report-grid";
import { formatDate, formatNumber } from "@/lib/format";
import { changeStockOwner } from "@/lib/inventory/actions";
import { STOCK_KIND_OPTIONS } from "@/lib/entities/definitions";
import type { TableViewConfig } from "@/lib/entities/types";
import type { BinOption } from "./stock-report";

export type OwnerEntry = {
  id: string;
  entry_date: string;
  voucher_no: string;
  kind: string;
  bin_id: string | null;
  to_bin_id: string | null;
  product_code: string;
  product_name: string;
  quantity: number;
  unit: string | null;
  owner_customer_id: string | null;
  owner_code: string;
  owner_name: string;
  order_customer: string;
  pickup_name: string;
  delivery_name: string;
  source: string;
  ref_no: string | null;
  partner: string | null;
  notes: string | null;
};

const KIND_LABEL: Record<string, string> = Object.fromEntries(STOCK_KIND_OPTIONS.map((o) => [o.value, o.label]));

/** Kho GHA → Chuyển pháp nhân: chọn phiếu nhập / xuất / tồn đầu kỳ rồi chuyển sang công ty khách ký hợp đồng (LE 11/12/2026) */
export function OwnerTransfer(props: { tu: string; den: string; rows: OwnerEntry[]; bins: BinOption[]; canUpdate: boolean; view: TableViewConfig | null }) {
  const router = useRouter();
  const [tu, setTu] = useState(props.tu);
  const [den, setDen] = useState(props.den);
  const [owner, setOwner] = useState("");
  const [kind, setKind] = useState("");
  const [product, setProduct] = useState("");
  const [bin, setBin] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState({ id: "", label: "" });
  /** Số lượng chuyển (chỉ khi chọn đúng một dòng); trống = chuyển hết */
  const [qty, setQty] = useState("");
  const [pending, start] = useTransition();
  const binCode = useMemo(() => new Map(props.bins.map((b) => [b.id, b.code])), [props.bins]);

  const owners = useMemo(() => [...new Map(props.rows.map((r) => [r.owner_customer_id ?? "-", r.owner_name || "Chưa ghi công ty"])).entries()], [props.rows]);
  const products = useMemo(() => [...new Set(props.rows.map((r) => r.product_code))].sort(), [props.rows]);
  const shown = useMemo(
    () =>
      props.rows.filter(
        (r) =>
          (!owner || (r.owner_customer_id ?? "-") === owner) &&
          (!kind || r.kind === kind) &&
          (!product || r.product_code === product) &&
          (!bin || r.bin_id === bin || r.to_bin_id === bin),
      ),
    [props.rows, owner, kind, product, bin],
  );
  const pickedRows = props.rows.filter((r) => picked.has(r.id));
  const single = pickedRows.length === 1 ? pickedRows[0] : null;
  const qtyNum = Number(qty.replace(/,/g, ""));
  const partial = single && qty.trim() !== "" && Number.isFinite(qtyNum) && qtyNum > 0 && qtyNum < Number(single.quantity) ? qtyNum : null;
  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allShown = shown.length > 0 && shown.every((r) => picked.has(r.id));

  const columns = useMemo<ReportColumn<OwnerEntry>[]>(
    () => [
      {
        key: "pick",
        label: "Chọn",
        width: 56,
        value: (r) => (picked.has(r.id) ? "x" : ""),
        render: (r) => (
          <input type="checkbox" aria-label="Chọn phiếu" checked={picked.has(r.id)} onChange={() => toggle(r.id)} onClick={(e) => e.stopPropagation()} />
        ),
      },
      { key: "entry_date", label: "Ngày", width: 95, kind: "date", value: (r) => r.entry_date, render: (r) => formatDate(r.entry_date) },
      { key: "voucher_no", label: "Số phiếu", width: 115, value: (r) => r.voucher_no },
      { key: "kind", label: "Loại", width: 110, value: (r) => KIND_LABEL[r.kind] ?? r.kind },
      { key: "bin", label: "Vị trí", width: 80, value: (r) => (r.kind === "transfer" ? `${binCode.get(r.bin_id ?? "") ?? ""} → ${binCode.get(r.to_bin_id ?? "") ?? ""}` : (binCode.get(r.bin_id ?? "") ?? "")) },
      { key: "product_code", label: "Mã hàng", width: 130, value: (r) => r.product_code, render: (r) => <span className="font-medium">{r.product_code}</span> },
      { key: "product_name", label: "Tên hàng", width: 200, value: (r) => r.product_name, defaultHidden: true },
      { key: "quantity", label: "Số lượng", width: 100, align: "right", kind: "number", value: (r) => Number(r.quantity), render: (r) => formatNumber(Number(r.quantity)) },
      { key: "unit", label: "ĐVT", width: 60, value: (r) => r.unit },
      {
        key: "owner_name",
        label: "Pháp nhân sở hữu hàng",
        width: 220,
        value: (r) => r.owner_name,
        render: (r) => (r.owner_customer_id ? <Badge variant="info">{r.owner_name}</Badge> : <span className="text-destructive">Chưa ghi công ty</span>),
      },
      { key: "order_customer", label: "Khách trên đơn (cước)", width: 180, value: (r) => r.order_customer },
      { key: "ref_no", label: "Chuyến", width: 110, value: (r) => r.ref_no },
      { key: "pickup_name", label: "Điểm nhận", width: 200, value: (r) => r.pickup_name },
      { key: "delivery_name", label: "Điểm giao", width: 220, value: (r) => r.delivery_name },
      { key: "partner", label: "Xe / cont", width: 150, value: (r) => r.partner, defaultHidden: true },
      { key: "source", label: "Cách lập", width: 100, value: (r) => (r.source === "auto" ? "Tự động" : "Lập tay") },
      { key: "notes", label: "Diễn giải", width: 200, value: (r) => r.notes, defaultHidden: true },
    ],
    [picked, binCode],
  );

  function go(p: { tu: string; den: string }) {
    router.push(`/kho?tab=phap-nhan&tu=${p.tu}&den=${p.den}`);
  }

  function submit() {
    if (!pickedRows.length) return void toast.error("Tick chọn các phiếu cần chuyển.");
    if (!target.id) return void toast.error("Chọn pháp nhân nhận hàng.");
    if (single && qty.trim() !== "" && (!Number.isFinite(qtyNum) || qtyNum <= 0 || qtyNum > Number(single.quantity)))
      return void toast.error(`Số lượng chuyển phải từ 1 đến ${formatNumber(Number(single.quantity))}.`);
    start(async () => {
      const r = await changeStockOwner({ entryIds: pickedRows.map((x) => x.id), ownerId: target.id, quantity: partial });
      if (!r.ok) return void toast.error(r.error);
      toast.success(`Đã chuyển ${formatNumber(r.data ?? 0)} dòng phiếu sang ${target.label}.`);
      setPicked(new Set());
      setQty("");
      router.refresh();
    });
  }

  const sumPicked = pickedRows.reduce((a, r) => a + Number(r.quantity), 0);

  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-3 rounded-lg border bg-card p-3">
        <div className="space-y-1">
          <Label htmlFor="pn-tu">Từ ngày</Label>
          <Input id="pn-tu" type="date" className="h-9 w-40" value={tu} onChange={(e) => setTu(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="pn-den">Đến ngày</Label>
          <Input id="pn-den" type="date" className="h-9 w-40" value={den} onChange={(e) => setDen(e.target.value)} />
        </div>
        <Button variant="outline" className="h-9" onClick={() => go({ tu, den })} disabled={tu === props.tu && den === props.den}>
          Xem
        </Button>
        <div className="space-y-1">
          <Label htmlFor="pn-own">Pháp nhân hiện tại</Label>
          <NativeSelect id="pn-own" className="h-9 min-w-48" value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">-- Tất cả --</option>
            {owners.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1">
          <Label htmlFor="pn-sp">Mã hàng</Label>
          <NativeSelect id="pn-sp" className="h-9 min-w-40" value={product} onChange={(e) => setProduct(e.target.value)}>
            <option value="">-- Tất cả --</option>
            {products.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1">
          <Label htmlFor="pn-vt">Vị trí</Label>
          <NativeSelect id="pn-vt" className="h-9" value={bin} onChange={(e) => setBin(e.target.value)}>
            <option value="">-- Tất cả --</option>
            {props.bins.map((b) => (
              <option key={b.id} value={b.id}>
                {b.code}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1">
          <Label htmlFor="pn-loai">Loại phiếu</Label>
          <NativeSelect id="pn-loai" className="h-9" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">-- Tất cả --</option>
            {STOCK_KIND_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>

      {props.canUpdate ? (
        <div className="mb-3 flex flex-wrap items-end gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30">
          <div className="text-sm">
            <div>
              Đã chọn <b>{picked.size}</b> dòng phiếu
              {pickedRows.length ? ` · ${formatNumber(sumPicked)} ${pickedRows[0]?.unit ?? ""}` : ""}
            </div>
            <div className="mt-1 flex gap-2">
              <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => setPicked(allShown ? new Set() : new Set([...picked, ...shown.map((r) => r.id)]))}>
                {allShown ? "Bỏ chọn các dòng đang lọc" : `Chọn tất cả ${shown.length} dòng đang lọc`}
              </Button>
              {picked.size ? (
                <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => setPicked(new Set())}>
                  Bỏ chọn hết
                </Button>
              ) : null}
            </div>
          </div>
          <div className="w-80 space-y-1">
            <Label htmlFor="pn-to">Chuyển sang pháp nhân</Label>
            <ReferenceSelect id="pn-to" refKey="customers" value={target.id} onChange={(id, label) => setTarget({ id, label })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="pn-qty">Số lượng chuyển</Label>
            <Input
              id="pn-qty"
              inputMode="decimal"
              className="h-9 w-36 text-right"
              disabled={!single}
              placeholder={single ? `Hết: ${formatNumber(Number(single.quantity))}` : "Chọn 1 dòng"}
              title={single ? "Để trống = chuyển hết dòng này; nhập số nhỏ hơn để tách một phần sang pháp nhân mới" : "Chọn đúng một dòng phiếu để chuyển một phần"}
              value={single ? qty : ""}
              onChange={(e) => setQty(e.target.value.replace(/[^\d.,]/g, ""))}
            />
          </div>
          <Button className="h-9" onClick={submit} disabled={pending || !picked.size || !target.id}>
            {pending ? <Loader2 className="animate-spin" /> : <ArrowRightLeft />} {partial ? `Chuyển ${formatNumber(partial)}` : "Chuyển pháp nhân"}
          </Button>
        </div>
      ) : (
        <p className="mb-3 text-sm text-muted-foreground">Bạn chỉ có quyền xem. Cần quyền sửa phiếu kho để chuyển pháp nhân.</p>
      )}

      <div className="rounded-lg border bg-card">
        <ReportGrid
          tableKey="stock_owner_transfer"
          rows={shown}
          columns={columns}
          view={props.view}
          getRowId={(r) => r.id}
          defaultPinned={["pick", "entry_date"]}
          searchPlaceholder="Tìm số phiếu, mã hàng, chuyến…"
          emptyText="Không có phiếu kho trong kỳ."
          onRowClick={props.canUpdate ? (r) => toggle(r.id) : undefined}
          rowTitle="Bấm để chọn / bỏ chọn"
        />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Cước vận tải vẫn theo khách trên đơn; phần này chỉ đổi công ty sở hữu hàng trong Kho GHA (tồn kho, bảng kê phí lưu kho theo pháp nhân). Chọn đúng một dòng thì nhập
        được Số lượng chuyển để tách một phần sang pháp nhân mới (phần còn lại giữ pháp nhân cũ). Phiếu lập tay và tồn đầu kỳ đổi / tách trực tiếp; phiếu tự động của chuyến
        được ghi phần tách vào chuyến nên lập lại phiếu vẫn giữ đúng.
      </p>
    </>
  );
}
