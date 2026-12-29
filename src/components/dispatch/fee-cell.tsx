"use client";
import { useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { saveShipmentFeeCell } from "@/app/(app)/chuyen-xe/actions";
import { parseNumberVN } from "@/lib/entities/record";
import { formatNumber, formatVND } from "@/lib/format";
import type { FeeKind, FeeKindTypes } from "@/lib/shipment-fee-cells";
import type { ShipmentListRow } from "@/lib/shipments";
import { cn } from "@/lib/utils";

/**
 * Ô phí hạ / nâng / cược hoặc số hóa đơn của phí đó trên bảng Quản lý chuyến: bấm để gõ, Enter hoặc bấm ra ngoài
 * để lưu, Esc để bỏ. Lưu thẳng vào dòng phí thu khách của chuyến (cùng dữ liệu với Nhập doanh thu và chi phí, bảng kê).
 */
export function FeeCellInput({
  r,
  kind,
  part,
  label,
  types,
  editable,
  onSaved,
}: {
  r: ShipmentListRow;
  kind: FeeKind;
  part: "amount" | "ref";
  label: string;
  types: FeeKindTypes;
  editable: boolean;
  onSaved: (row: ShipmentListRow) => void;
}) {
  const cell = r.fee_cells?.[kind];
  const typeId = cell?.typeId ?? types[kind];
  const isRef = part === "ref";
  const raw = isRef ? (cell?.ref ?? "") : cell?.amount ? formatNumber(cell.amount) : "";
  const shown = isRef ? raw : cell?.amount ? formatVND(cell.amount) : "";
  const [text, setText] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Chưa có phí thì chưa có dòng để ghi số hóa đơn
  const lock = cell?.multi
    ? "Có nhiều dòng cùng loại phí: sửa ở khung Nhập cước"
    : isRef && !cell
      ? "Nhập số tiền phí trước rồi mới nhập số hóa đơn"
      : "";

  if (!editable || r.status === "cancelled" || !typeId || lock)
    return (
      <div className="truncate px-1" title={editable && lock ? lock : shown || undefined}>
        {shown}
      </div>
    );

  async function save() {
    if (text === null || saving) return;
    const t = text.trim();
    if (t === raw) return setText(null);
    let value: number | string | null = t || null;
    if (!isRef && t) {
      const n = parseNumberVN(t, true);
      if (n === null || !Number.isFinite(n) || n < 0) return void toast.error("Số tiền không hợp lệ.");
      if (n > 0 && n < 1000) return void toast.error(`Số tiền ${formatNumber(n)} đ quá nhỏ, có thể gõ thiếu "000". Gõ đủ số tiền.`);
      if (n === (cell?.amount ?? 0)) return setText(null);
      value = n;
    }
    setSaving(true);
    try {
      const res = await saveShipmentFeeCell({ shipmentId: r.id, code: r.shipment_code, typeId: typeId!, part, value });
      if (!res.ok || !res.data) return void toast.error(`${r.shipment_code}: ${res.ok ? "Không lưu được" : res.error}`);
      onSaved(res.data);
      setText(null);
      toast.success(`${r.shipment_code}: đã lưu ${label}.`);
    } catch {
      toast.error(`${r.shipment_code}: Không lưu được, kiểm tra mạng rồi thử lại.`);
    } finally {
      setSaving(false);
    }
  }

  if (text !== null)
    return (
      <span className="flex items-center gap-1">
        <input
          autoFocus
          aria-label={`${label} chuyến ${r.shipment_code}`}
          inputMode={isRef ? "text" : "numeric"}
          maxLength={isRef ? 100 : 30}
          value={text}
          disabled={saving}
          onChange={(e) => setText(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void save();
            } else if (e.key === "Escape") setText(null);
          }}
          className={cn("h-7 w-full min-w-0 rounded border border-ring bg-background px-1.5 text-sm outline-none", !isRef && "text-right")}
        />
        {saving ? <Loader2 className="size-3.5 shrink-0 animate-spin" /> : null}
      </span>
    );
  return (
    <button
      type="button"
      title={`Bấm để ${raw ? "sửa" : "nhập"} ${label} chuyến ${r.shipment_code}${shown ? `: ${shown}` : ""}`}
      onClick={() => setText(raw)}
      className={cn(
        "block h-7 w-full truncate rounded border border-dashed border-transparent px-1 hover:border-muted-foreground/50 hover:bg-background",
        isRef ? "text-left" : "text-right",
      )}
    >
      {shown || <span className="text-muted-foreground">…</span>}
    </button>
  );
}
