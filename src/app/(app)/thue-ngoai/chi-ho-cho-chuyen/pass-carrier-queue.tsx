"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRightLeft, Ban, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ReportGrid, type ReportColumn } from "@/components/grid/report-grid";
import { formatDate, formatNumber, formatVND } from "@/lib/format";
import { downloadXlsx } from "@/lib/xlsx-client";
import { SHIPMENT_STATUS } from "@/lib/status";
import type { TableViewConfig } from "@/lib/entities/types";
import { setPassCarrierSkip, transferPassToCarrier } from "./actions";

export type PassQueueRow = {
  shipment_id: string;
  fee_type_id: string;
  shipment_code: string;
  order_code: string | null;
  status: string;
  pickup_date: string;
  customer_code: string | null;
  customer_name: string | null;
  plate_number: string | null;
  driver_name: string | null;
  supplier_id: string | null;
  carrier_name: string | null;
  route_label: string | null;
  container_no: string | null;
  fee_name: string;
  amount: number;
  ref_no: string | null;
  gha_paid: boolean;
  carrier_amount: number;
  lump_amount: number;
  state: "pending" | "done" | "skipped";
  skip_reason: string | null;
  skipped_at: string | null;
  skipped_by_name: string | null;
};

type Tab = "pending" | "done" | "skipped" | "all";
const STATE_LABEL: Record<PassQueueRow["state"], string> = { pending: "Chờ chuyển", done: "Đã chuyển 3PL", skipped: "Không trả 3PL" };
const keyOf = (r: PassQueueRow) => `${r.shipment_id}|${r.fee_type_id}`;
const statusLabel = (v: string) => SHIPMENT_STATUS.find((o) => o.value === v)?.label ?? v;
const sum = (rs: PassQueueRow[]) => rs.reduce((a, r) => a + Number(r.amount), 0);

export function PassCarrierQueue(props: { tu: string; den: string; rows: PassQueueRow[]; view: TableViewConfig | null; canEdit: boolean }) {
  const router = useRouter();
  const [tu, setTu] = useState(props.tu);
  const [den, setDen] = useState(props.den);
  const [tab, setTab] = useState<Tab>("pending");
  const [carrier, setCarrier] = useState("");
  const [fee, setFee] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [skipAsk, setSkipAsk] = useState<PassQueueRow[] | null>(null);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();

  const carriers = useMemo(() => [...new Set(props.rows.map((r) => r.carrier_name ?? "").filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi")), [props.rows]);
  const fees = useMemo(() => [...new Set(props.rows.map((r) => r.fee_name))].sort((a, b) => a.localeCompare(b, "vi")), [props.rows]);
  const base = props.rows.filter((r) => (!carrier || r.carrier_name === carrier) && (!fee || r.fee_name === fee));
  const by = (s: PassQueueRow["state"]) => base.filter((r) => r.state === s);
  const shown = tab === "all" ? base : by(tab);
  const picked = shown.filter((r) => sel.has(keyOf(r)));

  const toggle = (r: PassQueueRow) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(keyOf(r))) n.delete(keyOf(r));
      else n.add(keyOf(r));
      return n;
    });
  const items = (rs: PassQueueRow[]) => rs.map((r) => ({ shipmentId: r.shipment_id, feeTypeId: r.fee_type_id }));
  const done = () => {
    setSel(new Set());
    router.refresh();
  };

  const transfer = (rs: PassQueueRow[]) =>
    start(async () => {
      const list = rs.filter((r) => r.state !== "done");
      if (!list.length) return void toast.info("Các dòng đã chọn đều đã chuyển 3PL.");
      const r = await transferPassToCarrier(items(list));
      if (!r.ok) return void toast.error(r.error);
      const d = r.data!;
      if (d.count) toast.success(`Đã chuyển ${formatNumber(d.count)} khoản chi hộ sang 3PL, tổng ${formatVND(d.total)}.`);
      else if (!d.errors.length) toast.info("Không có khoản mới: các phí này đã có chi hộ 3PL.");
      if (d.errors.length)
        toast.error(`${d.errors.length} khoản không chuyển được: ${d.errors.slice(0, 3).map((e) => `${e.code ?? ""} ${e.error}`).join("; ")}${d.errors.length > 3 ? "…" : ""}`, { duration: 12000 });
      done();
    });

  const skip = (rs: PassQueueRow[], on: boolean, why?: string) =>
    start(async () => {
      const r = await setPassCarrierSkip({ items: items(rs), skip: on, reason: why });
      if (!r.ok) return void toast.error(r.error);
      toast.success(on ? `Đã bỏ qua ${formatNumber(rs.length)} khoản (không trả 3PL).` : `Đã đưa ${formatNumber(rs.length)} khoản về danh sách chờ chuyển.`);
      setSkipAsk(null);
      setReason("");
      done();
    });

  const columns = useMemo<ReportColumn<PassQueueRow>[]>(
    () => [
      {
        key: "pick",
        label: "Chọn",
        width: 56,
        value: () => "",
        render: (r) => (
          <input
            type="checkbox"
            className="size-4 accent-primary"
            aria-label={`Chọn ${r.shipment_code} ${r.fee_name}`}
            checked={sel.has(keyOf(r))}
            onClick={(e) => e.stopPropagation()}
            onChange={() => toggle(r)}
          />
        ),
      },
      { key: "pickup_date", label: "Ngày nhận hàng", width: 110, kind: "date", value: (r) => r.pickup_date, render: (r) => formatDate(r.pickup_date) },
      {
        key: "shipment_code",
        label: "Mã chuyến",
        width: 130,
        value: (r) => r.shipment_code,
        render: (r) => (
          <Link href={`/chuyen-xe/${r.shipment_id}`} className="font-medium text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
            {r.shipment_code}
          </Link>
        ),
      },
      { key: "carrier_name", label: "Nhà xe 3PL", width: 170, value: (r) => r.carrier_name },
      { key: "fee_name", label: "Loại phí chi hộ", width: 150, value: (r) => r.fee_name },
      { key: "amount", label: "Số tiền thu khách", width: 130, align: "right", kind: "number", tone: "rev", value: (r) => Number(r.amount), render: (r) => formatVND(r.amount) },
      { key: "ref_no", label: "Số HĐ chi hộ", width: 130, value: (r) => r.ref_no },
      {
        key: "state",
        label: "Tình trạng",
        width: 130,
        value: (r) => STATE_LABEL[r.state],
        render: (r) => <Badge variant={r.state === "pending" ? "warning" : r.state === "done" ? "success" : "muted"}>{STATE_LABEL[r.state]}</Badge>,
      },
      {
        key: "action",
        label: "Thao tác",
        width: 210,
        value: () => "",
        render: (r) =>
          !props.canEdit ? (
            <span className="text-xs text-muted-foreground">Không có quyền</span>
          ) : r.state === "done" ? (
            <span className="text-xs text-muted-foreground">Sửa ở khung Chi phí 3PL của chuyến</span>
          ) : (
            <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
              <Button size="sm" variant="outline" className="h-7 border-primary/50 px-2 text-primary" disabled={pending} onClick={() => transfer([r])}>
                <ArrowRightLeft /> Chuyển 3PL
              </Button>
              {r.state === "skipped" ? (
                <Button size="sm" variant="outline" className="h-7 px-2" disabled={pending} onClick={() => skip([r], false)}>
                  <RotateCcw /> Khôi phục
                </Button>
              ) : (
                <Button size="sm" variant="outline" className="h-7 px-2 text-muted-foreground" disabled={pending} onClick={() => setSkipAsk([r])}>
                  <Ban /> Bỏ qua
                </Button>
              )}
            </div>
          ),
      },
      {
        key: "gha_paid",
        label: "GHA đã TT",
        width: 90,
        value: (r) => (r.gha_paid ? "Có" : ""),
        render: (r) => (r.gha_paid ? <Badge variant="info">GHA đã TT</Badge> : null),
        hint: "Đã tick Đã thanh toán ở Nhập doanh thu và chi phí (GHA tự trả): thường không trả lại 3PL, cân nhắc Bỏ qua",
      },
      { key: "carrier_amount", label: "Chi hộ 3PL đã có", width: 130, align: "right", kind: "number", tone: "cost", value: (r) => Number(r.carrier_amount), render: (r) => (r.carrier_amount ? formatVND(r.carrier_amount) : "") },
      {
        key: "lump_amount",
        label: "Chi hộ 3PL gộp (không ghi loại phí)",
        width: 150,
        align: "right",
        kind: "number",
        value: (r) => Number(r.lump_amount),
        render: (r) => (r.lump_amount ? formatVND(r.lump_amount) : ""),
        hint: "Khoản chi hộ 3PL nhập một số tổng (ô Chi hộ 3PL ở Nhập doanh thu và chi phí). Đủ bằng tổng phí chưa khớp thì coi như đã chuyển",
      },
      { key: "customer", label: "Khách hàng", width: 110, value: (r) => r.customer_code ?? r.customer_name },
      { key: "route_label", label: "Tuyến đường", width: 320, value: (r) => r.route_label },
      { key: "plate_number", label: "Số xe", width: 110, value: (r) => r.plate_number },
      { key: "container_no", label: "Số cont", width: 120, value: (r) => r.container_no },
      { key: "driver_name", label: "Tài xế", width: 150, value: (r) => r.driver_name, defaultHidden: true },
      { key: "status", label: "Trạng thái chuyến", width: 140, value: (r) => statusLabel(r.status), defaultHidden: true },
      { key: "order_code", label: "Đơn hàng", width: 130, value: (r) => r.order_code, defaultHidden: true },
      { key: "skip_reason", label: "Lý do bỏ qua", width: 200, value: (r) => r.skip_reason },
      { key: "skipped_by_name", label: "Người bỏ qua", width: 140, value: (r) => (r.skipped_at ? `${r.skipped_by_name ?? ""} ${formatDate(r.skipped_at)}`.trim() : ""), defaultHidden: true },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sel, pending, props.canEdit],
  );

  const kpis: { tab: Tab; label: string; rows: PassQueueRow[] }[] = [
    { tab: "pending", label: "Chờ chuyển 3PL", rows: by("pending") },
    { tab: "done", label: "Đã chuyển 3PL", rows: by("done") },
    { tab: "skipped", label: "Không trả 3PL (đã bỏ qua)", rows: by("skipped") },
    { tab: "all", label: "Tất cả phí chi hộ chuyến 3PL", rows: base },
  ];

  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <div className="grid gap-1">
          <Label htmlFor="ch-tu">Từ ngày nhận hàng</Label>
          <Input id="ch-tu" type="date" className="h-9 w-40" value={tu} onChange={(e) => setTu(e.target.value)} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="ch-den">Đến ngày</Label>
          <Input id="ch-den" type="date" className="h-9 w-40" value={den} onChange={(e) => setDen(e.target.value)} />
        </div>
        <Button
          variant={tu !== props.tu || den !== props.den ? "default" : "outline"}
          disabled={!tu || !den || (tu === props.tu && den === props.den)}
          onClick={() => router.push(`/thue-ngoai/chi-ho-cho-chuyen?tu=${tu}&den=${den}`)}
        >
          Lọc
        </Button>
      </div>
      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((k) => (
          <Card
            key={k.tab}
            className={tab === k.tab ? "border-l-4 border-l-primary" : "cursor-pointer hover:bg-muted/40"}
            onClick={() => {
              setTab(k.tab);
              setSel(new Set());
            }}
          >
            <CardContent className="p-3">
              <div className="text-xs text-muted-foreground">{k.label}</div>
              <div className={`text-lg font-semibold tabular-nums ${k.tab === "pending" && k.rows.length ? "text-amber-700 dark:text-amber-300" : ""}`}>
                {formatNumber(k.rows.length)} khoản · {formatVND(sum(k.rows))}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
      <ReportGrid
        tableKey="pass_carrier_queue"
        rows={shown}
        columns={columns}
        view={props.view}
        getRowId={keyOf}
        defaultPinned={["pick", "shipment_code"]}
        emptyText={tab === "pending" ? "Không còn phí chi hộ nào chờ chuyển 3PL trong khoảng ngày này." : "Không có dòng nào."}
        onRowClick={props.canEdit && tab !== "done" ? toggle : undefined}
        rowTitle="Bấm để chọn / bỏ chọn dòng"
        footer={(rs) => ({ amount: <b>{formatVND(sum(rs))}</b> })}
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <NativeSelect className="h-8 w-48" value={carrier} onChange={(e) => setCarrier(e.target.value)} aria-label="Lọc nhà xe 3PL">
              <option value="">Tất cả nhà xe 3PL</option>
              {carriers.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect className="h-8 w-40" value={fee} onChange={(e) => setFee(e.target.value)} aria-label="Lọc loại phí">
              <option value="">Tất cả loại phí</option>
              {fees.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </NativeSelect>
            {props.canEdit && tab !== "done" ? (
              <>
                <Button size="sm" variant="outline" className="h-8" onClick={() => setSel(new Set(shown.filter((r) => r.state !== "done").map(keyOf)))}>
                  Chọn tất cả ({formatNumber(shown.filter((r) => r.state !== "done").length)})
                </Button>
                {picked.length ? (
                  <>
                    <Button size="sm" variant="outline" className="h-8" onClick={() => setSel(new Set())}>
                      Bỏ chọn
                    </Button>
                    <Button size="sm" className="h-8" disabled={pending} onClick={() => transfer(picked)}>
                      <ArrowRightLeft /> Chuyển 3PL {formatNumber(picked.length)} khoản · {formatVND(sum(picked))}
                    </Button>
                    {picked.some((r) => r.state === "pending") ? (
                      <Button size="sm" variant="outline" className="h-8" disabled={pending} onClick={() => setSkipAsk(picked.filter((r) => r.state === "pending"))}>
                        <Ban /> Bỏ qua
                      </Button>
                    ) : null}
                    {picked.some((r) => r.state === "skipped") ? (
                      <Button size="sm" variant="outline" className="h-8" disabled={pending} onClick={() => skip(picked.filter((r) => r.state === "skipped"), false)}>
                        <RotateCcw /> Khôi phục
                      </Button>
                    ) : null}
                  </>
                ) : null}
              </>
            ) : null}
          </div>
        }
        onExport={(cols, list) => {
          const out = cols.filter((c) => c.key !== "action" && c.key !== "pick");
          return downloadXlsx({
            filename: `Phi_chi_ho_cho_chuyen_3PL_${props.tu}_${props.den}.xlsx`,
            sheet: "ChiHo3PL",
            title: "PHÍ CHI HỘ CHỜ CHUYỂN 3PL",
            subtitle: `Từ ${formatDate(props.tu)} đến ${formatDate(props.den)} · ${list.length} khoản`,
            columns: out.map((c) => ({ label: c.label, width: Math.max(10, Math.round(c.width / 8)), numeric: c.kind === "number" })),
            rows: list.map((r) =>
              out.map((c) => {
                const v = c.value(r);
                if (c.kind === "date" && typeof v === "string") return formatDate(v);
                return v ?? "";
              }),
            ),
          });
        }}
      />

      <Dialog open={!!skipAsk} onOpenChange={(o) => !pending && !o && setSkipAsk(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Bỏ qua {formatNumber(skipAsk?.length ?? 0)} khoản chi hộ (không trả 3PL)</DialogTitle>
            <DialogDescription>
              Các khoản này rời danh sách chờ chuyển, chuyển sang tab “Không trả 3PL”. Bấm Khôi phục ở đó nếu cần chuyển lại. Tổng {formatVND(sum(skipAsk ?? []))}.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1">
            <Label htmlFor="ch-ly-do">Lý do (không bắt buộc)</Label>
            <Input id="ch-ly-do" value={reason} maxLength={300} placeholder="VD: GHA tự trả phí hạ tại cảng" onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={() => setSkipAsk(null)}>
              Đóng
            </Button>
            <Button disabled={pending} onClick={() => skipAsk && skip(skipAsk, true, reason)}>
              <Ban /> Bỏ qua
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
