"use client";
import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleDollarSign, FileUp, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ReportGrid, type ReportColumn } from "@/components/grid/report-grid";
import { QuickFreightDialog } from "@/components/dispatch/quick-freight-dialog";
import type { TableViewConfig } from "@/lib/entities/types";
import { formatDate, formatNumber, formatVND } from "@/lib/format";
import { parseNumberVN } from "@/lib/entities/record";
import { alignRcPassCarrier, findRevenueCostRows, matchDepotNames, saveRevenueCost, setRcPassFlag } from "@/lib/finance/revenue-cost-actions";
import { isPaidField, isPaidText, isTextField, rcAllRefs, rcLock, rcText, rcValue, type RcChange, type RcChangeResult, type RcFeeCol, type RcField, type RcRow } from "@/lib/finance/revenue-cost-types";
import { RouteWithDelivery } from "@/components/shipments/quick-cells";
import { cn } from "@/lib/utils";
import { useRcCell, useRcLive, useRcStatus, type CellState } from "./rc-live";

type Col = ReportColumn<RcRow> & { edit?: RcField; percent?: boolean };

const STATUS: Record<string, string> = {
  draft: "Nháp",
  assigned: "Đã phân công",
  accepted: "Tài xế đã nhận",
  in_transit: "Đang chạy",
  driver_completed: "Đã giao",
  closed: "Đã đóng",
};
const UNIT: Record<string, string> = { trip: "chuyến", ton: "tấn", km: "km", cbm: "khối", pallet: "pallet", container: "cont" };
const money = (n: number | null | undefined) => (n ? formatNumber(n) : "");
const fold = (v: string) =>
  v
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/✎/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** Bảng Nhập doanh thu và chi phí: mỗi mã chuyến một dòng, gõ số vào ô, xuất / nhập lại Excel có kiểm tra */
export function RevenueCostGrid({
  feeCols,
  view,
  canEdit,
  exportName,
  emptyText,
  tableKey = "revenue_cost_entry",
}: {
  /** Khóa lưu cấu hình cột (trang khác dùng lại bảng này thì đặt khóa riêng) */
  tableKey?: string;
  feeCols: RcFeeCol[];
  view: TableViewConfig | null;
  canEdit: boolean;
  exportName: { filename: string; title: string };
  emptyText: string;
}) {
  // Dòng đã cập nhật theo số vừa gõ (không chờ tải lại trang)
  const { rows } = useRcLive();
  const [freight, setFreight] = useState<RcRow | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);

  const columns = useMemo<Col[]>(() => {
    const cell = (edit: RcField, opts: { percent?: boolean } = {}) =>
      function EditCell(r: RcRow) {
        return <MoneyCell row={r} field={edit} percent={opts.percent} editable={canEdit} />;
      };
    const editCol = (key: string, label: string, edit: RcField, tone: Col["tone"], hint: string, extra: Partial<Col> = {}): Col => ({
      key,
      label,
      width: 115,
      align: "right",
      kind: "number",
      tone,
      hint,
      edit,
      value: (r) => rcValue(r, edit),
      render: cell(edit, { percent: extra.percent }),
      ...extra,
    });
    const calc = (key: string, label: string, tone: Col["tone"], hint: string, value: (r: RcRow) => number | null, extra: Partial<Col> = {}): Col => ({
      key,
      label,
      width: 120,
      align: "right",
      kind: "number",
      tone,
      hint,
      value,
      render: (r) => money(value(r)),
      ...extra,
    });
    const feeCol = (t: RcFeeCol, defaultHidden: boolean) => editCol(`fee_${t.id}`, t.name, `fee:${t.id}`, "rev", `Phí thu khách "${t.name}"`, { defaultHidden });
    const refCol = (t: RcFeeCol, defaultHidden: boolean): Col => {
      const edit: RcField = `feeref:${t.id}`;
      return {
        key: `feeref_${t.id}`,
        label: `Số HĐ ${t.name.replace(/^phí\s+/i, "")}`,
        width: 130,
        tone: "rev",
        hint: `Số hóa đơn / chứng từ của "${t.name}" (gửi khách kèm bảng kê)`,
        edit,
        value: (r) => rcText(r, edit),
        render: function RefCell(r: RcRow) {
          return <TextCell row={r} field={edit} editable={canEdit} />;
        },
        defaultHidden,
      };
    };
    const paidCol = (t: RcFeeCol, defaultHidden: boolean): Col => {
      const edit: RcField = `paid:${t.id}`;
      return {
        key: `paid_${t.id}`,
        label: `Đã TT ${t.name.replace(/^phí\s+/i, "")}`,
        width: 90,
        tone: "rev",
        hint: `Tick khi GHA đã thanh toán "${t.name}" (chi hộ trả trước). Tick là lưu ngay; trong Excel gõ Có / x để đánh dấu, để trống là chưa`,
        edit,
        value: (r) => rcText(r, edit),
        options: [
          { value: "Có", label: "Đã thanh toán" },
          { value: "", label: "Chưa" },
        ],
        render: function PaidCol(r: RcRow) {
          return <PaidCell row={r} field={edit} name={t.name} editable={canEdit} />;
        },
        defaultHidden,
      };
    };
    const c3 = (key: string, label: string, edit: RcField, hint: string, extra: Partial<Col> = {}) => editCol(key, label, edit, "cost", hint, extra);
    const c3Text = (key: string, label: string, edit: RcField, hint: string): Col => ({
      key,
      label,
      width: 140,
      tone: "cost",
      hint,
      edit,
      value: (r) => rcText(r, edit),
      render: function C3RefCell(r: RcRow) {
        return r.is3pl ? <TextCell row={r} field={edit} editable={canEdit} /> : <Na />;
      },
    });

    const out: Col[] = [
      { key: "pickup_at", label: "Ngày nhận", width: 95, kind: "date", value: (r) => r.pickupAt.slice(0, 10), render: (r) => formatDate(r.pickupAt) },
      {
        key: "code",
        label: "Mã chuyến",
        width: 130,
        value: (r) => r.code,
        render: (r) => (
          <Link href={`/chuyen-xe/${r.id}`} className="font-medium text-primary hover:underline" title={r.ids.length > 1 ? `Xe ghép ${r.ids.length} đơn: ghi vào chuyến đầu` : undefined}>
            {r.code}
          </Link>
        ),
      },
      { key: "order_code", label: "Mã đơn", width: 120, value: (r) => r.orderCode, defaultHidden: true },
      { key: "status", label: "Trạng thái", width: 110, value: (r) => STATUS[r.status] ?? r.status, defaultHidden: true },
      { key: "customer", label: "Khách hàng", width: 170, value: (r) => r.customer },
      { key: "route", label: "Tuyến đường", width: 240, value: (r) => r.route,
        render: function RouteCell(r: RcRow) {
          return <RcRouteCell row={r} editable={canEdit} />;
        },
      },
      { key: "plate", label: "Số xe", width: 100, value: (r) => r.plate },
      {
        key: "container_no",
        label: "Số cont",
        width: 125,
        hint: "Số cont của chuyến. Bấm ô để sửa; nhập được cả qua Excel. File Excel nhập lại khớp theo Mã chuyến; dòng không có Mã chuyến thì khớp theo Số cont",
        edit: "cont",
        value: (r) => r.containerNo,
        render: function ContCell(r: RcRow) {
          return <TextCell row={r} field="cont" editable={canEdit} />;
        },
      },
      {
        key: "empty_return",
        label: "Điểm hạ rỗng",
        width: 170,
        hint: "Nơi trả rỗng / hạ cont. Gõ tên điểm có trong danh mục (hoặc tên gọi khác đã lưu); tên không có trong danh mục sẽ báo, không tự thêm",
        edit: "emptyret",
        value: (r) => r.emptyReturn,
        render: function DepotCell(r: RcRow) {
          return <TextCell row={r} field="emptyret" editable={canEdit} />;
        },
      },
      { key: "driver", label: "Tài xế", width: 140, value: (r) => r.driver, defaultHidden: true },
      { key: "carrier", label: "Nhà xe 3PL", width: 150, value: (r) => r.carrier || (r.is3pl ? "(chưa chọn)" : "") },
      {
        key: "quantity",
        label: "SL tính cước",
        width: 100,
        align: "right",
        kind: "number",
        value: (r) => r.quantity,
        render: (r) => `${formatNumber(r.quantity)} ${UNIT[r.pricingUnit] ?? r.pricingUnit}`,
        defaultHidden: true,
      },
      editCol("price", "Đơn giá cước", "price", "rev", "Đơn giá thu khách theo đơn vị tính của chuyến (xe ghép: một giá cho cả xe). Ví dụ: 3,800,000"),
      editCol("fuel", "% dầu", "fuel", "rev", "% hỗ trợ dầu khách cho. Cước = Đơn giá × (1 + % dầu). Để trống nếu không có", { width: 80, percent: true }),
      calc("fuel_amount", "Tiền dầu", "rev", "Tự tính: doanh thu cước × % dầu", (r) => r.fuelAmount || null),
    ];
    for (const t of feeCols.filter((t) => t.role === "freight")) out.push(feeCol(t, !t.used));
    out.push(calc("transport_total", "Tổng cước", "rev", "Đơn giá × SL × (1 + % dầu) + phụ phí + phí nhóm Phí vận chuyển", (r) => r.transportTotal));
    for (const t of feeCols.filter((t) => t.role !== "freight" && t.role !== "pass_through")) out.push(feeCol(t, !t.used), refCol(t, !t.used));
    // Tick "Có chi hộ" ngay tại đây (GHA trả trước phí chi hộ), lưu ngay vào chuyến; chưa nhập phí chi hộ thì tô vàng
    out.push({
      key: "pass_flag",
      label: "Có chi hộ",
      width: 80,
      defaultHidden: true,
      tone: "rev",
      hint: "Tick nếu chuyến có phí chi hộ (nâng, hạ, cược cont… GHA trả trước rồi thu lại khách). Tick là lưu ngay. Ô vàng = đã tick mà chưa nhập số tiền chi hộ",
      value: (r) => (r.passFlag ? "Có" : "Không"),
      options: [
        { value: "Có", label: "Có" },
        { value: "Không", label: "Không" },
      ],
      render: function PassCell(r: RcRow) {
        return <PassFlagCell row={r} editable={canEdit} />;
      },
    });
    // Phí chi hộ (nâng, hạ, cược cont…) kèm số hóa đơn để gửi khách
    for (const t of feeCols.filter((t) => t.role === "pass_through")) out.push(feeCol(t, !t.used), paidCol(t, !t.used), refCol(t, !t.used));
    out.push({
      key: "invoice_no",
      label: "Số HĐ cước",
      width: 130,
      tone: "rev",
      hint: "Số hóa đơn cước GHA xuất cho khách. Bấm ô để gõ (Enter lưu và xuống dòng); nhập được cả qua Excel",
      edit: "invoice",
      value: (r) => r.invoiceNo,
      render: function InvoiceCell(r: RcRow) {
        return <TextCell row={r} field="invoice" editable={canEdit} />;
      },
    });
    out.push({
      key: "refs_all",
      label: "Số HĐ (gộp)",
      width: 170,
      tone: "rev",
      hint: "Tất cả số hóa đơn / chứng từ của các phí thu khách trong chuyến, để chép gửi khách",
      value: (r) => rcAllRefs(r),
    });
    out.push(
      calc("revenue", "Doanh thu", "rev", "Tổng cước + phí tính doanh thu khác (không gồm chi hộ)", (r) => r.revenue),
      calc("pass_through", "Chi hộ thu khách", "rev", "Tổng phí chi hộ thu lại của khách, không tính lời/lỗ", (r) => r.passThrough || null),
      calc("pass_unpaid", "Chi hộ chưa TT", "rev", "Phí chi hộ chưa tick Đã thanh toán", (r) => r.passUnpaid || null, {
        render: (r) => (r.passUnpaid ? <span className="font-medium text-amber-700 dark:text-amber-400">{formatNumber(r.passUnpaid)}</span> : ""),
      }),
      c3("c3_price", "Đơn giá 3PL", "c3price", "Đơn giá cước trả nhà xe 3PL. Cước 3PL = Đơn giá × SL × (1 + % dầu 3PL)"),
      c3("c3_fuel", "% dầu 3PL", "c3fuel", "% hỗ trợ dầu trả 3PL (mặc định theo nhà xe)", { width: 85, percent: true }),
      calc("c3_freight", "Cước trả 3PL", "cost", "Tự tính từ Đơn giá 3PL và % dầu 3PL. Trừ vào lời/lỗ, tự lập công nợ phải trả nhà xe", (r) => r.c3.freight || null, {
        render: (r) => (r.is3pl ? money(r.c3.freight) : <Na />),
      }),
      calc("c3_service", "Phí dịch vụ 3PL", "rev", "Phí dịch vụ GHA giữ lại của nhà xe: % × (cước gồm dầu + phụ thu). Trừ vào Chi phí nên Lời / lỗ tính theo số thực trả. Khai % ở Xe thuê ngoài 3PL → Phí dịch vụ 3PL", (r) => r.c3.serviceFee || null, {
        render: (r) => (r.is3pl ? money(r.c3.serviceFee) : <Na />),
      }),
      c3("c3_pass", "Chi hộ trả 3PL", "c3pass", "Nâng, hạ… nhà xe 3PL trả thay. Không trừ lời/lỗ vì đã thu lại khách"),
      // Chi hộ trả 3PL theo từng loại phí: để đối chiếu với từng phí chi hộ thu khách (bảng kê 3PL cũng tách theo loại phí)
      ...feeCols
        .filter((t) => t.role === "pass_through")
        .map((t) =>
          calc(`c3p_${t.id}`, `Chi hộ 3PL: ${t.name}`, "cost", `Khoản "${t.name}" nhà xe 3PL trả thay (bảng kê 3PL cột ${t.name}). Sửa ở nút Nhập cước → Chi phí 3PL`, (r) => r.c3PassBy[t.id] || null, {
            render: (r) => (r.is3pl ? money(r.c3PassBy[t.id]) : <Na />),
            defaultHidden: !t.c3Used,
          }),
        ),
      calc("c3p_none", "Chi hộ 3PL: chưa ghi loại phí", "cost", "Khoản chi hộ 3PL chưa chọn loại phí: bảng kê 3PL không đưa vào cột phí nào. Nên mở Nhập cước → Chi phí 3PL để chọn loại phí", (r) => r.c3PassBy[""] || null, {
        render: (r) => (r.is3pl ? money(r.c3PassBy[""]) : <Na />),
        defaultHidden: true,
      }),
      calc("pass_diff_amount", "Lệch chi hộ (khách − 3PL)", "sum", "Chi hộ thu khách trừ chi hộ trả 3PL (xe 3PL). Khác 0 = bảng kê khách và bảng kê 3PL không khớp", (r) => (r.passDiff ? r.passDiffAmount : null), {
        render: (r) => (r.passDiff ? <span className="font-medium text-destructive">{formatNumber(r.passDiffAmount)}</span> : ""),
      }),
      {
        key: "pass_diff",
        label: "Chi hộ lệch 3PL",
        width: 260,
        tone: "sum",
        hint: "Loại phí chi hộ có số tiền thu khách khác số tiền trả 3PL (kể cả ghi khác loại phí, ví dụ khách ghi Phí nâng, 3PL ghi Phí cược cont)",
        value: (r) => r.passDiff,
        render: function PassDiff(r: RcRow) {
          return r.passDiff ? <PassDiffCell row={r} editable={canEdit} /> : "";
        },
      },
      c3Text("c3_pass_ref", "Số HĐ chi hộ 3PL", "c3passref", "Số hóa đơn khoản chi hộ nhà xe 3PL trả thay. Bấm ô để gõ (cần có số Chi hộ trả 3PL trước)"),
      c3Text("c3_invoice", "Số HĐ nhà xe 3PL", "c3inv", "Số hóa đơn nhà xe 3PL xuất cho GHA (công nợ phải trả). Bấm ô để gõ (cần có Cước trả 3PL trước)"),
      c3("c3_other", "Chi phí khác trả 3PL", "c3other", "Neo xe, vé… trả nhà xe 3PL (không gồm bốc xếp). Trừ vào lời/lỗ", { defaultHidden: true }),
      calc("c3_loading", "Chi bốc xếp", "cost", "Bốc xếp trả đơn vị bốc xếp (nhập ở nút Nhập cước → Chi phí 3PL, hoặc trang Bốc xếp 3PL)", (r) => r.c3.loading || null),
      calc("exp", "Chi phí chuyến", "cost", "Chi phí chuyến đã duyệt (ứng tiền, chi phí tài xế). Số trong ngoặc là khoản chờ duyệt", (r) => r.expApproved || null, {
        render: (r) => (r.expPending ? `${money(r.expApproved) || "0"} (+${formatNumber(r.expPending)})` : money(r.expApproved)),
        defaultHidden: true,
      }),
      calc("cost", "Chi phí", "sum", "Chi phí chuyến đã duyệt + cước, chi phí khác, bốc xếp trả 3PL − phí dịch vụ thu nhà xe 3PL", (r) => r.cost),
      calc("profit", "Lời / lỗ", "sum", "Doanh thu trừ Chi phí (chưa trừ chi phí xe chia về theo tháng)", (r) => (r.hasRevenue || r.cost ? r.profit : null), {
        render: (r) => (r.hasRevenue || r.cost ? <span className={cn(r.profit < 0 && "font-medium text-destructive")}>{formatNumber(r.profit)}</span> : ""),
      }),
      {
        key: "state",
        label: "Tình trạng nhập",
        width: 120,
        tone: "sum",
        value: (r) => r.state,
        options: ["Đã nhập đủ", "Thiếu doanh thu", "Thiếu chi phí", "Chưa nhập"].map((v) => ({ value: v, label: v })),
        render: (r) => <span className={cn("text-xs", r.state === "Đã nhập đủ" ? "text-emerald-700 dark:text-emerald-400" : "font-medium text-amber-700 dark:text-amber-400")}>{r.state}</span>,
      },
    );
    if (canEdit)
      out.push({
        key: "actions",
        label: "Nhập đủ",
        width: 110,
        value: () => "",
        render: (r) => (
          <Button
            size="sm"
            variant="outline"
            className={cn("h-7 px-2", !r.hasRevenue && "border-amber-400 text-amber-800 hover:bg-amber-50 dark:text-amber-300")}
            onClick={() => setFreight(r)}
            title={`Mở khung Nhập cước chuyến ${r.code}: bảng giá, nhiều dòng phí, chi phí 3PL, bốc xếp`}
          >
            <CircleDollarSign /> Nhập cước
          </Button>
        ),
      });
    return out;
  }, [feeCols, canEdit]);

  // Cột gõ được (theo nhãn) để nhập ngược từ Excel
  const editable = useMemo(() => columns.filter((c) => c.edit), [columns]);

  async function onExport(visible: ReportColumn<RcRow>[], list: RcRow[]) {
    const cols = (visible as Col[]).filter((c) => c.key !== "actions");
    if (!cols.some((c) => c.key === "code")) cols.unshift(columns.find((c) => c.key === "code")!);
    // Luôn kèm Số cont ngay sau Mã chuyến để biết dòng nào là cont nào khi nhập phí hạ / trả rỗng
    if (!cols.some((c) => c.key === "container_no")) cols.splice(cols.findIndex((c) => c.key === "code") + 1, 0, columns.find((c) => c.key === "container_no")!);
    await exportXlsx(exportName, cols, list);
  }

  async function onFile(file: File) {
    setReading(true);
    try {
      setPreview(await readXlsx(file, rows, editable));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Không đọc được file Excel");
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <>
      <ReportGrid
        tableKey={tableKey}
        rows={rows}
        columns={columns}
        view={view}
        getRowId={(r) => r.id}
        defaultPinned={["pickup_at", "code"]}
        searchPlaceholder="Tìm mã chuyến, số cont, khách, số xe…"
        emptyText={emptyText}
        onExport={onExport}
        toolbar={
          canEdit ? (
            <>
              <SaveStatus />
              <input ref={fileRef} type="file" accept=".xlsx" className="hidden" onChange={(e) => e.target.files?.[0] && void onFile(e.target.files[0])} />
              <Button
                variant="outline"
                size="sm"
                disabled={reading}
                onClick={() => fileRef.current?.click()}
                title="Chọn file Excel đã xuất từ màn hình này và đã sửa số: hệ thống so với số đang có, cho xem trước rồi mới ghi"
              >
                {reading ? <Loader2 className="animate-spin" /> : <FileUp />} Nhập Excel
              </Button>
            </>
          ) : null
        }
        footer={(list) => {
          const s = (f: (r: RcRow) => number) => formatNumber(list.reduce((a, r) => a + f(r), 0));
          const foot: Record<string, string> = {
            code: `${formatNumber(list.length)} chuyến`,
            fuel_amount: s((r) => r.fuelAmount),
            transport_total: s((r) => r.transportTotal),
            revenue: s((r) => r.revenue),
            pass_through: s((r) => r.passThrough),
            pass_unpaid: s((r) => r.passUnpaid),
            c3_freight: s((r) => r.c3.freight),
            c3_pass: s((r) => r.c3.pass),
            c3_other: s((r) => r.c3.other),
            c3_loading: s((r) => r.c3.loading),
            exp: s((r) => r.expApproved),
            cost: s((r) => r.cost),
            profit: s((r) => r.profit),
          };
          for (const t of feeCols) foot[`fee_${t.id}`] = s((r) => r.fees[t.id]?.amount ?? 0);
          return foot;
        }}
      />
      {freight ? <QuickFreightDialog shipmentId={freight.id} code={freight.code} onClose={() => setFreight(null)} /> : null}
      {preview ? <ImportPreview preview={preview} onClose={() => setPreview(null)} /> : null}
    </>
  );
}

/** Ô tick "Đã thanh toán" của một phí chi hộ: hiện ngay, lưu nền qua hàng đợi chung của bảng */
function PaidCell({ row, field, name, editable }: { row: RcRow; field: RcField; name: string; editable: boolean }) {
  const { saver } = useRcLive();
  const state = useRcCell(row.id, field);
  // Số tiền phí vừa gõ (chưa lưu xong) thì cũng cho tick luôn
  const feeState = useRcCell(row.id, `fee:${field.slice(5)}`);
  const checked = state && state.status !== "error" ? isPaidText(String(state.value ?? "")) : rcText(row, field) === "Có";
  const lock = feeState && feeState.status !== "error" && feeState.value ? (row.cancelled ? "Chuyến đã hủy" : "") : rcLock(row, field);
  if (lock && !checked) return <span className="block text-center text-muted-foreground/40" title={lock}>·</span>;
  return (
    <label
      className={cn("-mx-1 flex h-7 items-center justify-center rounded", cellTone(state))}
      title={state?.status === "error" ? `Chưa lưu được: ${state.error}` : lock || `Tick khi GHA đã thanh toán ${name} chuyến ${row.code} (lưu ngay)`}
    >
      <input
        type="checkbox"
        className="size-4 accent-primary"
        aria-label={`Đã thanh toán ${name} chuyến ${row.code}`}
        checked={checked}
        disabled={!editable || Boolean(lock)}
        onChange={(e) => {
          saver.clearError(row.id, field);
          saver.set({ shipmentId: row.id, code: row.code, field, value: e.target.checked ? "Có" : null });
        }}
      />
    </label>
  );
}

/** Chi hộ thu khách ≠ chi hộ trả 3PL: ghi rõ loại phí lệch + nút đặt chi hộ 3PL theo thu khách */
function PassDiffCell({ row, editable }: { row: RcRow; editable: boolean }) {
  const { applyRows, reload } = useRcLive();
  const [pending, start] = useTransition();
  return (
    <div className="flex items-start gap-1">
      <span className="min-w-0 flex-1 whitespace-normal text-xs text-destructive">{row.passDiff}</span>
      {editable && !row.cancelled ? (
        <Button
          size="sm"
          variant="outline"
          className="h-6 shrink-0 px-1.5 text-xs"
          disabled={pending}
          title={`Đặt chi hộ trả 3PL của chuyến ${row.code} bằng đúng phí chi hộ thu khách (theo từng loại phí). Nếu số thu khách sai, sửa ô phí chi hộ thu khách: chi hộ 3PL tự đổi theo`}
          onClick={() =>
            start(async () => {
              const res = await alignRcPassCarrier({ ids: row.ids });
              if (!res.ok) return void toast.error(`${row.code}: ${res.error}`);
              toast.success(`${row.code}: ${res.message}`);
              if (res.data?.rows?.length) applyRows(res.data.rows);
              else reload();
            })
          }
        >
          {pending ? <Loader2 className="size-3 animate-spin" /> : null} Lấy theo thu khách
        </Button>
      ) : null}
    </div>
  );
}

/** Tuyến đường: bấm tên điểm giao để chọn mã giao hàng */
function RcRouteCell({ row, editable }: { row: RcRow; editable: boolean }) {
  const { reload } = useRcLive();
  if (!editable || row.cancelled || !row.deliveryId) return row.route;
  return <RouteWithDelivery route={row.route} name={row.delivery} ids={row.ids} locationId={row.deliveryId} code={row.code} onSaved={reload} />;
}

/** Ô tick "Có chi hộ": hiện ngay khi tick, lưu nền, bảng nhận lại dòng đã tính lại */
function PassFlagCell({ row, editable }: { row: RcRow; editable: boolean }) {
  const { applyRows, reload } = useRcLive();
  const [pending, start] = useTransition();
  const [local, setLocal] = useState<{ base: boolean; value: boolean } | null>(null);
  const checked = local && local.base === row.passFlag ? local.value : row.passFlag;
  const can = editable && !row.cancelled;
  const missing = checked && !row.passThrough;
  return (
    <label
      className={cn("-mx-1 flex h-7 items-center justify-center gap-1 rounded", missing && "bg-amber-100 dark:bg-amber-950")}
      title={missing ? "Đã tick Có chi hộ nhưng chưa nhập số tiền chi hộ thu khách" : can ? `Tick nếu chuyến ${row.code} có chi hộ (lưu ngay)` : "Có chi hộ"}
    >
      <input
        type="checkbox"
        className="size-4 accent-primary"
        aria-label={`Có chi hộ chuyến ${row.code}`}
        checked={checked}
        disabled={!can || pending}
        onChange={(e) => {
          const value = e.target.checked;
          setLocal({ base: row.passFlag, value });
          start(async () => {
            const res = await setRcPassFlag({ ids: row.ids, value });
            if (!res.ok) {
              setLocal(null);
              return void toast.error(`${row.code}: ${res.error}`);
            }
            toast.success(`${row.code}: ${res.message}`);
            if (res.data?.rows?.length) applyRows(res.data.rows);
            else reload();
          });
        }}
      />
      {pending ? <Loader2 className="size-3 animate-spin text-muted-foreground" /> : null}
    </label>
  );
}

function Na() {
  return (
    <span className="block text-center text-muted-foreground/60" title="Không áp dụng">
      —
    </span>
  );
}

/** Chuyển sang ô gõ được kế tiếp: Enter = ô cùng cột dòng dưới, Tab = ô bên phải */
function move(from: HTMLElement | null, dir: "down" | "right") {
  const td = from?.closest("td");
  const tr = td?.parentElement;
  if (!td || !tr) return;
  const idx = Array.from(tr.children).indexOf(td);
  const target =
    dir === "down"
      ? (tr.nextElementSibling?.children[idx] as HTMLElement | undefined)
      : (Array.from(tr.children)
          .slice(idx + 1)
          .find((c) => c.querySelector("[data-rc-cell]")) as HTMLElement | undefined);
  setTimeout(() => target?.querySelector<HTMLButtonElement>("[data-rc-cell]")?.click(), 0);
}

/** Viền / dấu trạng thái của ô: đang lưu (chấm vàng nhỏ), lưu hỏng (viền đỏ) */
function cellTone(state: CellState | undefined) {
  return state?.status === "error" ? "border-destructive bg-destructive/10" : "border-transparent";
}
function SavingDot({ state }: { state: CellState | undefined }) {
  if (state?.status !== "saving") return null;
  return <span className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-amber-500" aria-label="Đang lưu" />;
}

/**
 * Ô số gõ thẳng trên bảng: bấm là gõ, số tự thêm dấu phẩy hàng nghìn, Enter xong và xuống ô cùng cột dòng dưới,
 * Tab sang ô bên phải, Esc thôi, xóa trống = bỏ khoản đó. Gõ xong là hiện ngay, lưu ngầm phía sau (không chờ).
 */
function MoneyCell({ row, field, percent, editable }: { row: RcRow; field: RcField; percent?: boolean; editable: boolean }) {
  const { saver } = useRcLive();
  const state = useRcCell(row.id, field);
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState("");
  const skipBlur = useRef(false);
  const shown = state && state.status !== "error" ? (state.value as number | null) : rcValue(row, field);
  const lock = rcLock(row, field);
  const text = shown === null ? "" : formatNumber(shown);
  if (field.startsWith("c3") && !row.is3pl) return <Na />;
  if (!editable || lock)
    return (
      <div className="truncate text-right" title={lock || undefined}>
        {text}
      </div>
    );

  /** Kiểm tra số, ghi nhận để lưu nền; trả false nếu số sai (giữ ô mở để sửa) */
  function commit(): boolean {
    if (val.trim() === text.trim()) {
      setEditing(false);
      return true;
    }
    const n = val.trim() === "" ? null : parseNumberVN(val, !percent);
    if (n !== null && (Number.isNaN(n) || n < 0)) {
      toast.error("Số không hợp lệ");
      return false;
    }
    if (percent && n !== null && n > 100) {
      toast.error("% dầu từ 0 đến 100");
      return false;
    }
    if (!percent && n !== null && n > 0 && n < 1000) {
      toast.error(`Số tiền ${formatNumber(n)} đ quá nhỏ, có thể gõ thiếu "000" (ví dụ ${formatNumber(n * 1000)}). Gõ đủ số tiền`);
      return false;
    }
    saver.set({ shipmentId: row.id, code: row.code, field, value: n });
    setEditing(false);
    return true;
  }

  if (editing)
    return (
      <input
        autoFocus
        aria-label={`Chuyến ${row.code}`}
        value={val}
        inputMode="decimal"
        maxLength={20}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          if (percent) return setVal(e.target.value.replace(/[^0-9.,]/g, ""));
          const d = e.target.value.replace(/[^0-9]/g, "").slice(0, 12);
          setVal(d ? formatNumber(Number(d)) : "");
        }}
        onBlur={() => {
          if (skipBlur.current) return void (skipBlur.current = false);
          commit();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "Tab") {
            e.preventDefault();
            skipBlur.current = true;
            const t = e.currentTarget;
            const dir = e.key === "Enter" ? "down" : "right";
            if (commit()) move(t, dir);
            else skipBlur.current = false;
          } else if (e.key === "Escape") {
            skipBlur.current = true;
            setEditing(false);
          }
        }}
        className="h-7 w-full min-w-0 rounded border border-ring bg-background px-1.5 text-right text-sm tabular-nums outline-none"
      />
    );
  return (
    <button
      type="button"
      data-rc-cell
      title={state?.status === "error" ? `Chưa lưu được ${state.value === null ? "(xóa trống)" : formatNumber(state.value as number)}: ${state.error}. Bấm để gõ lại` : `Bấm để nhập, chuyến ${row.code}`}
      onClick={() => {
        skipBlur.current = false;
        saver.clearError(row.id, field);
        setVal(text);
        setEditing(true);
      }}
      className={cn(
        "relative flex h-7 w-full min-w-0 items-center justify-end rounded border border-dashed px-1 tabular-nums hover:border-muted-foreground/50 hover:bg-background",
        cellTone(state),
      )}
    >
      <SavingDot state={state} />
      <span className={cn("truncate", !text && "text-xs text-muted-foreground")}>{text || "Nhập"}</span>
    </button>
  );
}

/** Ô số hóa đơn (chữ): bấm để gõ, Enter xong và xuống dòng, Esc thôi, xóa trống = bỏ số HĐ. Lưu ngầm như ô số */
function TextCell({ row, field, editable }: { row: RcRow; field: RcField; editable: boolean }) {
  const { saver } = useRcLive();
  const state = useRcCell(row.id, field);
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState("");
  const skipBlur = useRef(false);
  const text = state && state.status !== "error" ? String(state.value ?? "") : rcText(row, field);
  // Số tiền phí vừa gõ (chưa lưu xong) thì cũng cho nhập số HĐ luôn
  const feeState = useRcCell(row.id, field.startsWith("feeref:") ? `fee:${field.slice(7)}` : "");
  const lock = feeState && feeState.status !== "error" && feeState.value ? rcLock({ ...row, fees: { ...row.fees, [field.slice(7)]: row.fees[field.slice(7)] ?? { amount: 1, ref: "" } } }, field) : rcLock(row, field);
  if (!editable || lock)
    return (
      <div className={cn("truncate", !text && lock && "cursor-help text-xs text-muted-foreground/60")} title={[text, lock].filter(Boolean).join(" · ") || undefined}>
        {text || (lock && editable ? "—" : "")}
      </div>
    );
  function commit() {
    if (val.trim() !== text) saver.set({ shipmentId: row.id, code: row.code, field, value: val.trim() || null });
    setEditing(false);
  }
  if (editing)
    return (
      <input
        autoFocus
        aria-label={`Số hóa đơn chuyến ${row.code}`}
        value={val}
        maxLength={100}
        placeholder={field === "emptyret" ? "Tên điểm hạ rỗng" : field === "cont" ? "Ví dụ: TGHU1234567" : "Ví dụ: 0001234"}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setVal(e.target.value)}
        onBlur={() => {
          if (skipBlur.current) return void (skipBlur.current = false);
          commit();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "Tab") {
            e.preventDefault();
            skipBlur.current = true;
            const t = e.currentTarget;
            commit();
            move(t, e.key === "Enter" ? "down" : "right");
          } else if (e.key === "Escape") {
            skipBlur.current = true;
            setEditing(false);
          }
        }}
        className="h-7 w-full min-w-0 rounded border border-ring bg-background px-1.5 text-sm outline-none"
      />
    );
  return (
    <button
      type="button"
      data-rc-cell
      title={state?.status === "error" ? `Chưa lưu được "${state.value ?? ""}": ${state.error}. Bấm để gõ lại` : text ? `${text} (bấm để sửa)` : `Bấm để nhập số hóa đơn, chuyến ${row.code}`}
      onClick={() => {
        skipBlur.current = false;
        saver.clearError(row.id, field);
        setVal(text);
        setEditing(true);
      }}
      className={cn("relative flex h-7 w-full min-w-0 items-center rounded border border-dashed px-1 hover:border-muted-foreground/50 hover:bg-background", cellTone(state))}
    >
      <SavingDot state={state} />
      <span className={cn("truncate", !text && "text-xs text-muted-foreground")}>{text || "Nhập"}</span>
    </button>
  );
}

/** Dòng trạng thái trên thanh công cụ: Đang lưu… / Đã lưu hết / n ô chưa lưu được */
function SaveStatus() {
  const { pending, errors } = useRcStatus();
  if (errors) return <span className="text-xs font-medium text-destructive">{formatNumber(errors)} ô chưa lưu được (tô đỏ)</span>;
  if (pending)
    return (
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <Loader2 className="size-3 animate-spin" /> Đang lưu {formatNumber(pending)} ô…
      </span>
    );
  return null;
}

/** Thẻ tổng đầu trang: tính lại ngay theo số vừa gõ */
export function RevenueCostKpis({ missingAll, totalAll }: { missingAll: number; totalAll: number }) {
  const { rows, original } = useRcLive();
  const sum = (k: "revenue" | "cost" | "expPending" | "passThrough" | "profit") => rows.reduce((a, r) => a + r[k], 0);
  const miss = (r: RcRow) => Number(!r.hasRevenue || !r.hasCost);
  const missing = missingAll + rows.reduce((a, r) => a + miss(r), 0) - original.reduce((a, r) => a + miss(r), 0);
  return (
    <div className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-5">
      <Kpi label="Doanh thu" value={formatVND(sum("revenue"))} note={`${rows.length} chuyến đang xem`} className="text-emerald-700 dark:text-emerald-400" />
      <Kpi
        label="Chi phí"
        value={formatVND(sum("cost"))}
        note={sum("expPending") ? `Thêm ${formatVND(sum("expPending"))} chờ duyệt` : "Chi phí chuyến đã duyệt + 3PL + bốc xếp"}
        className="text-orange-700 dark:text-orange-400"
      />
      <Kpi label="Lời / lỗ" value={formatVND(sum("profit"))} note="Chưa trừ chi phí xe chia về" className={sum("profit") < 0 ? "text-destructive" : "text-primary"} />
      <Kpi label="Chi hộ thu khách" value={formatVND(sum("passThrough"))} note="Không tính lời/lỗ" />
      <Kpi label="Chuyến chưa nhập đủ" value={`${missing} / ${totalAll}`} note="Thiếu doanh thu hoặc chi phí" className={missing ? "text-amber-700 dark:text-amber-400" : undefined} />
    </div>
  );
}

function Kpi({ label, value, note, className }: { label: string; value: string; note: string; className?: string }) {
  return (
    <div className="rounded-lg border bg-card px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-lg font-bold tabular-nums ${className ?? ""}`}>{value}</div>
      <div className="truncate text-[11px] text-muted-foreground">{note}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Excel: xuất các cột đang hiện (cột gõ được tô vàng, có dấu ✎), sửa trong Excel, nhập lại → xem trước → ghi
// ---------------------------------------------------------------------------------------------

const HEAD_ROW = 4;

async function exportXlsx(name: { filename: string; title: string }, cols: Col[], list: RcRow[]) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = "GHA-TMS";
  const ws = wb.addWorksheet("Doanh thu chi phi");
  ws.addRow([name.title]).font = { bold: true, size: 13 };
  ws.addRow([
    "Chỉ sửa ở các cột tô vàng có dấu ✎ (Điểm hạ rỗng gõ đúng tên trong danh mục) rồi lưu file, vào màn hình Nhập doanh thu và chi phí bấm Nhập Excel. Giữ nguyên cột Mã chuyến, Số cont và dòng tiêu đề (dòng không có Mã chuyến sẽ khớp theo Số cont). Xóa trống ô = bỏ khoản đó.",
  ]).font = { italic: true, color: { argb: "FF7F6000" } };
  ws.addRow([]);
  const border = { top: { style: "thin" as const }, bottom: { style: "thin" as const }, left: { style: "thin" as const }, right: { style: "thin" as const } };
  const head = ws.addRow(cols.map((c) => (c.edit ? `${c.label} ✎` : c.label)));
  head.font = { bold: true };
  head.alignment = { vertical: "middle", wrapText: true };
  head.eachCell((cell, i) => {
    const c = cols[i - 1];
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: c.edit ? "FFFFE699" : "FFDCE6F2" } };
    cell.border = border;
    if (c.hint) cell.note = c.hint;
  });
  cols.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = Math.max(8, Math.min(60, Math.round(c.width / 7)));
    if (c.align === "right") col.numFmt = "#,##0.##";
    // Ô số hóa đơn để dạng chữ: gõ 00006460 không bị Excel bỏ số 0 đầu
    if (c.edit && isTextField(c.edit)) col.numFmt = "@";
  });
  for (const r of list) {
    const row = ws.addRow(
      cols.map((c) => {
        if (c.edit) return isTextField(c.edit) ? rcText(r, c.edit) || null : rcValue(r, c.edit);
        if (c.key === "pickup_at") return formatDate(r.pickupAt);
        const v = c.value(r);
        return v === undefined ? null : v;
      }),
    );
    row.eachCell((cell, i) => {
      const c = cols[i - 1];
      if (c.edit && !rcLock(r, c.edit) && !(c.edit.startsWith("c3") && !r.is3pl)) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF8DC" } };
    });
  }
  ws.views = [{ state: "frozen", ySplit: HEAD_ROW, xSplit: Math.max(0, cols.findIndex((c) => c.key === "code") + 1) }];
  ws.autoFilter = { from: { row: HEAD_ROW, column: 1 }, to: { row: HEAD_ROW, column: cols.length } };
  const buf = await wb.xlsx.writeBuffer();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  a.download = `${name.filename.replace(/[^\p{L}\p{N}._ -]/gu, "-")}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

type PreviewChange = RcChange & { label: string; before: number | string | null; percent: boolean; line?: number; display?: string };
type Preview = { file: string; rows: number; changes: PreviewChange[]; problems: { line: number; code: string; text: string }[]; columns: string[] };

function cellNumber(v: unknown, percent: boolean): number | null | "bad" {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "object" && v && "result" in v) return cellNumber((v as { result: unknown }).result, percent);
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : "bad";
  const n = parseNumberVN(String(v), !percent);
  return n === null ? null : Number.isNaN(n) || n < 0 ? "bad" : n;
}
const normCont = (v: string) => v.toUpperCase().replace(/[\s\-._/]/g, "");
const same = (a: number | null, b: number | null) => (a ?? 0) === (b ?? 0) || (a !== null && b !== null && Math.abs(a - b) < 0.005);

/** Đọc file đã sửa, so với số đang có trên bảng: liệt kê thay đổi và dòng có vấn đề (chưa ghi gì) */
async function readXlsx(file: File, current: RcRow[], editable: Col[]): Promise<Preview> {
  let rows = current;
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const ws = wb.worksheets[0];
  if (!ws) throw new Error("File không có trang tính nào.");
  // Tìm dòng tiêu đề có cột "Mã chuyến" trong 15 dòng đầu
  let headRow = 0;
  let codeCol = 0;
  let contCol = 0;
  const byLabel = new Map(editable.map((c) => [fold(c.label), c]));
  const map = new Map<number, Col>();
  for (let i = 1; i <= Math.min(15, ws.rowCount) && !headRow; i++) {
    ws.getRow(i).eachCell((cell, ci) => {
      if (fold(String(cell.value ?? "")) === "ma chuyen") {
        headRow = i;
        codeCol = ci;
      }
    });
  }
  // Không có cột Mã chuyến thì dùng cột Số cont
  for (let i = 1; i <= Math.min(15, ws.rowCount) && (!headRow || !contCol); i++) {
    if (headRow && i !== headRow) continue;
    ws.getRow(i).eachCell((cell, ci) => {
      if (fold(String(cell.value ?? "")) === "so cont") {
        headRow = i;
        contCol = ci;
      }
    });
  }
  if (!headRow) throw new Error('Không thấy cột "Mã chuyến" hoặc "Số cont". Dùng file xuất từ nút Xuất Excel của màn hình này.');
  ws.getRow(headRow).eachCell((cell, ci) => {
    const c = byLabel.get(fold(String(cell.value ?? "")));
    if (c) map.set(ci, c);
  });
  if (!map.size) throw new Error("File không có cột nào nhập được (Đơn giá cước, % dầu, phí, Đơn giá 3PL…). Bật các cột đó ở nút Cột rồi xuất lại.");

  // Tìm thêm các chuyến trong file mà bảng đang xem không có (khác khoảng ngày / bộ lọc) trong toàn bộ dữ liệu
  const seen = new Set(rows.map((r) => fold(r.code)));
  const wantCodes = new Set<string>();
  const wantConts = new Set<string>();
  for (let i = headRow + 1; i <= ws.rowCount; i++) {
    const row = ws.getRow(i);
    const code = codeCol ? String(row.getCell(codeCol).text ?? "").trim() : "";
    const cont = contCol ? String(row.getCell(contCol).text ?? "").trim() : "";
    if (code && !seen.has(fold(code))) wantCodes.add(code);
    else if (!code && cont) wantConts.add(cont);
  }
  if (wantCodes.size || wantConts.size) {
    const res = await findRevenueCostRows({ codes: [...wantCodes], conts: [...wantConts] });
    if (!res.ok) throw new Error(res.error ?? "Không tìm được chuyến trong file");
    const have = new Set(rows.map((r) => r.id));
    rows = [...rows, ...(res.data ?? []).filter((r) => !have.has(r.id))];
  }
  const byCode = new Map(rows.map((r) => [fold(r.code), r]));
  // Số cont → các dòng có cont đó (một cont có thể nằm ở nhiều chuyến: chuỗi vỏ, chạy nhiều lượt)
  const byCont = new Map<string, RcRow[]>();
  for (const r of rows)
    for (const c of r.containerNo.split(",").map((x) => normCont(x)).filter(Boolean)) byCont.set(c, [...(byCont.get(c) ?? []), r]);
  const changes: PreviewChange[] = [];
  const problems: Preview["problems"] = [];
  let count = 0;
  for (let i = headRow + 1; i <= ws.rowCount; i++) {
    const row = ws.getRow(i);
    const codeText = codeCol ? String(row.getCell(codeCol).text ?? "").trim() : "";
    const contText = contCol ? String(row.getCell(contCol).text ?? "").trim() : "";
    if (!codeText && !contText) continue;
    count++;
    let r = codeText ? byCode.get(fold(codeText)) : undefined;
    let code = codeText;
    if (!r && !codeText && contText) {
      // Dòng chỉ có Số cont: khớp khi cont đó chỉ thuộc đúng 1 chuyến đang xem
      const found = byCont.get(normCont(contText)) ?? [];
      code = contText;
      if (found.length > 1) {
        problems.push({ line: i, code, text: `Số cont có ở ${found.length} chuyến (${found.map((x) => x.code).join(", ")}): ghi thêm Mã chuyến cho dòng này` });
        continue;
      }
      r = found[0];
    }
    if (!r) {
      problems.push({ line: i, code, text: "Không tìm thấy mã chuyến / số cont này trong hệ thống" });
      continue;
    }
    code = r.code;
    // Cột số trước, cột số hóa đơn sau (số HĐ của phí vừa thêm trong cùng file vẫn ghi được)
    const added = new Set<string>();
    for (const [ci, c] of [...map].sort((a, b) => Number(isTextField(a[1].edit!)) - Number(isTextField(b[1].edit!)))) {
      const f = c.edit!;
      const cellText = (row.getCell(ci).text ?? "").trim();
      if (isPaidField(f)) {
        const before = rcText(r, f);
        if (isPaidText(cellText) === isPaidText(before)) continue;
        const lock = rcLock(r, f);
        if (lock && !added.has(f.slice(5))) {
          problems.push({ line: i, code, text: `${c.label}: ${lock} (bỏ qua)` });
          continue;
        }
        const v = isPaidText(cellText) ? "Có" : null;
        changes.push({ shipmentId: r.id, code: r.code, field: f, value: v, label: c.label, before: before || null, percent: false, line: i });
        continue;
      }
      if (isTextField(f)) {
        const before = rcText(r, f);
        if (cellText === before) continue;
        // Excel tự bỏ số 0 đầu (00006460 → 6460): coi như không đổi
        if (/^\d+$/.test(cellText) && /^0+\d+$/.test(before) && before.replace(/^0+/, "") === cellText.replace(/^0+/, "")) continue;
        if (f === "cont" && normCont(cellText) === normCont(before)) continue;
        if (f === "emptyret" && fold(cellText).replace(/[^a-z0-9]/g, "") === fold(before).replace(/[^a-z0-9]/g, "")) continue;
        if (cellText.length > (f === "emptyret" ? 300 : 100)) {
          problems.push({ line: i, code, text: `${c.label}: quá 100 ký tự` });
          continue;
        }
        const lock = rcLock(r, f);
        // Số tiền vừa thêm trong cùng file (phí, chi hộ 3PL, cước 3PL) thì số HĐ của nó ghi được
        const addedNow = f.startsWith("feeref:") ? added.has(f.slice(7)) && !r.feeLock && !r.fees[f.slice(7)] : r.is3pl && !r.cancelled && added.has(f);
        if (lock && !addedNow) {
          problems.push({ line: i, code, text: `${c.label}: ${lock} (bỏ qua)` });
          continue;
        }
        changes.push({ shipmentId: r.id, code: r.code, field: f, value: cellText || null, label: c.label, before: before || null, percent: false, line: i });
        continue;
      }
      const percent = Boolean(c.percent);
      const v = cellNumber(row.getCell(ci).value, percent);
      if (v === "bad") {
        problems.push({ line: i, code, text: `${c.label}: "${cellText}" không phải số hợp lệ` });
        continue;
      }
      if (percent && v !== null && v > 100) {
        problems.push({ line: i, code, text: `${c.label}: ${v} vượt 100%` });
        continue;
      }
      if (!percent && v !== null && v > 0 && v < 1000) {
        problems.push({ line: i, code, text: `${c.label}: ${formatNumber(v)} đ quá nhỏ, có thể thiếu "000" (bỏ qua)` });
        continue;
      }
      const before = rcValue(r, f);
      if (same(before, v)) continue;
      const lock = f.startsWith("c3") && !r.is3pl ? "Xe nội bộ: không có cước trả 3PL" : rcLock(r, f);
      if (lock) {
        problems.push({ line: i, code, text: `${c.label}: ${lock} (bỏ qua)` });
        continue;
      }
      if (f.startsWith("fee:") && v) added.add(f.slice(4));
      if (f === "c3pass" && v && !r.c3.lock.pass) added.add("c3passref");
      if (f === "c3price" && v) added.add("c3inv");
      changes.push({ shipmentId: r.id, code: r.code, field: f, value: v === null ? null : Math.round(v * 100) / 100, label: c.label, before, percent });
    }
  }
  // Điểm hạ rỗng: ghép tên với danh mục ngay ở bước xem trước; tên không khớp thì báo, không ghi
  const depotNames = [...new Set(changes.filter((c) => c.field === "emptyret" && c.value).map((c) => String(c.value)))];
  if (depotNames.length) {
    const res = await matchDepotNames(depotNames);
    if (!res.ok) throw new Error(res.error);
    const m = res.data ?? {};
    for (let i = changes.length - 1; i >= 0; i--) {
      const c = changes[i];
      if (c.field !== "emptyret" || !c.value) continue;
      const hit = m[String(c.value)];
      if (!hit || "error" in hit) {
        problems.push({ line: c.line ?? 0, code: c.code, text: hit && "error" in hit ? hit.error : `Không thấy điểm hạ rỗng "${c.value}"` });
        changes.splice(i, 1);
      } else if (fold(hit.name) === fold(String(c.before ?? ""))) changes.splice(i, 1);
      else c.display = hit.name === c.value ? hit.name : `${c.value} → ${hit.name}`;
    }
  }
  return { file: file.name, rows: count, changes, problems, columns: [...map.values()].map((c) => c.label) };
}

function ImportPreview({ preview, onClose }: { preview: Preview; onClose: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [results, setResults] = useState<RcChangeResult[] | null>(null);
  const fmt = (n: number | string | null, p: boolean) => (n === null || n === "" ? "(trống)" : typeof n === "string" ? n : p ? `${formatNumber(n)}%` : formatNumber(n));
  const failed = results?.filter((r) => !r.ok) ?? [];

  function apply() {
    start(async () => {
      const all: RcChangeResult[] = [];
      for (let i = 0; i < preview.changes.length; i += 500) {
        const part = preview.changes.slice(i, i + 500).map(({ shipmentId, code, field, value }) => ({ shipmentId, code, field, value }));
        const res = await saveRevenueCost(part);
        if (!res.ok) {
          all.push(...part.map((c) => ({ ...c, ok: false, error: res.error })));
          continue;
        }
        all.push(...(res.data?.results ?? []));
      }
      setResults(all);
      const ok = all.filter((r) => r.ok).length;
      if (ok) toast.success(`Đã ghi ${formatNumber(ok)} ô`);
      if (ok < all.length) toast.error(`${formatNumber(all.length - ok)} ô không ghi được, xem danh sách`);
      router.refresh();
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[92vh] w-[96vw] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Kiểm tra file trước khi ghi</DialogTitle>
          <DialogDescription>
            {preview.file}: {formatNumber(preview.rows)} chuyến, cột nhập được: {preview.columns.join(", ")}. {results ? "Kết quả ghi bên dưới." : "Chưa ghi gì vào hệ thống: xem lại rồi bấm Ghi."}
          </DialogDescription>
        </DialogHeader>
        {results ? (
          <p className="text-sm">
            Đã ghi <b>{formatNumber(results.length - failed.length)}</b> / {formatNumber(results.length)} ô.
            {failed.length ? " Các ô dưới đây không ghi được:" : " Tất cả đã ghi xong."}
          </p>
        ) : (
          <p className="text-sm">
            <b>{formatNumber(preview.changes.length)}</b> ô thay đổi so với số đang có
            {preview.problems.length ? (
              <>
                , <b className="text-amber-700 dark:text-amber-400">{formatNumber(preview.problems.length)}</b> chỗ cần xem (bỏ qua khi ghi)
              </>
            ) : null}
            .
          </p>
        )}
        <div className="max-h-[50vh] overflow-auto rounded border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted text-left text-xs">
              <tr>
                <th className="px-2 py-1.5">Mã chuyến</th>
                <th className="px-2 py-1.5">Cột</th>
                <th className="px-2 py-1.5 text-right">Đang có</th>
                <th className="px-2 py-1.5 text-right">Trong file</th>
                {results ? <th className="px-2 py-1.5">Kết quả</th> : null}
              </tr>
            </thead>
            <tbody>
              {(results ? failed.map((r) => ({ ...preview.changes.find((c) => c.shipmentId === r.shipmentId && c.field === r.field)!, error: r.error })) : preview.changes).map((c, i) => (
                <tr key={i} className="border-t">
                  <td className="px-2 py-1">{c.code}</td>
                  <td className="px-2 py-1">{c.label}</td>
                  <td className="px-2 py-1 text-right tabular-nums text-muted-foreground">{fmt(c.before, c.percent)}</td>
                  <td className="px-2 py-1 text-right font-medium tabular-nums">{c.display ?? fmt(c.value, c.percent)}</td>
                  {results ? <td className="px-2 py-1 text-destructive">{(c as { error?: string }).error}</td> : null}
                </tr>
              ))}
              {!results && !preview.changes.length ? (
                <tr>
                  <td colSpan={4} className="px-2 py-6 text-center text-muted-foreground">
                    Không có số nào khác với hệ thống.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        {!results && preview.problems.length ? (
          <div className="max-h-48 overflow-auto rounded border border-amber-300 bg-amber-50 p-2 text-xs dark:bg-amber-950">
            {preview.problems.map((p, i) => (
              <div key={i}>
                Dòng {p.line} · {p.code}: {p.text}
              </div>
            ))}
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            {results ? "Đóng" : "Thôi"}
          </Button>
          {!results ? (
            <Button disabled={pending || !preview.changes.length} onClick={apply}>
              {pending ? <Loader2 className="animate-spin" /> : null} Ghi {formatNumber(preview.changes.length)} thay đổi
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
