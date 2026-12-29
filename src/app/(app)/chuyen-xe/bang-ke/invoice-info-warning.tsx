"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Loader2, Pencil } from "lucide-react";
import { loadRecordForEdit } from "@/lib/entities/actions";
import type { RefLabels } from "@/lib/entities/server";
import { loadMeta } from "@/components/entities/reference-select";
import { EntityFormDialog } from "@/components/entities/entity-form-dialog";
import type { StatementRow } from "@/lib/freight-statement";

type Group = { key: string; side: "pickup" | "delivery"; locationId: string | null; name: string | null; codes: string[] };

/** Gom các dòng thiếu "Thông tin xuất hóa đơn" theo địa điểm (điểm nhận → phần "từ …", điểm giao → phần "đến …") */
export function invoiceMissingGroups(rows: StatementRow[]): Group[] {
  const m = new Map<string, Group>();
  for (const r of rows) {
    for (const x of r.invoiceMissing ?? []) {
      const key = `${x.side}|${x.locationId ?? ""}`;
      const g = m.get(key) ?? { key, side: x.side, locationId: x.locationId, name: x.name, codes: [] };
      g.codes.push(String(r.cells.shipment_code ?? ""));
      m.set(key, g);
    }
  }
  return [...m.values()].sort((a, b) => b.codes.length - a.codes.length);
}

/**
 * LE 18/12/2026: Thông tin xuất hóa đơn phải đủ "Cước vận chuyển hạt nhựa từ … đến …".
 * Khi lập bảng kê, chuyến nào thiếu phần "từ" (điểm nhận) hoặc "đến" (điểm giao) thì cảnh báo,
 * kèm nút sửa ngay địa điểm để điền ô "Thông tin xuất hóa đơn" rồi bảng kê tự tải lại.
 */
export function InvoiceInfoWarning({
  rows,
  onlyMissing,
  setOnlyMissing,
}: {
  /** Các dòng đang được đưa vào bảng kê (đã tick) */
  rows: StatementRow[];
  onlyMissing: boolean;
  setOnlyMissing: (v: boolean) => void;
}) {
  const router = useRouter();
  const groups = useMemo(() => invoiceMissingGroups(rows), [rows]);
  const count = useMemo(() => rows.filter((r) => r.invoiceMissing?.length).length, [rows]);
  const [loadingId, setLoadingId] = useState("");
  const [edit, setEdit] = useState<{ record: Record<string, unknown>; refLabels: RefLabels; meta: NonNullable<Awaited<ReturnType<typeof loadMeta>>> } | null>(null);

  if (!count && !onlyMissing) return null;

  function openEdit(id: string) {
    setLoadingId(id);
    Promise.all([loadRecordForEdit("locations", id), loadMeta("locations")]).then(([r, meta]) => {
      setLoadingId("");
      if (!r.ok) return void toast.error(r.error);
      if (!r.data || !meta) return void toast.error("Bạn không có quyền sửa địa điểm.");
      setEdit({ ...r.data, meta });
    });
  }

  return (
    <div className="mb-2 rounded-md border border-amber-400 bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200 print:hidden">
      {count ? (
        <>
          <div className="flex flex-wrap items-center gap-2 font-medium">
            <AlertTriangle className="size-4 shrink-0" />
            <span>
              {count} chuyến chưa đủ Thông tin xuất hóa đơn “Cước vận chuyển hạt nhựa từ … đến …”. Điền ô “Thông tin xuất hóa đơn” của địa điểm bên dưới rồi bảng kê tự cập nhật.
            </span>
            <label className="ml-auto flex items-center gap-1 font-normal">
              <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> Chỉ hiện chuyến thiếu
            </label>
          </div>
          <ul className="mt-1 max-h-40 space-y-0.5 overflow-auto pl-6">
            {groups.map((g) => (
              <li key={g.key} className="flex flex-wrap items-center gap-x-2">
                <span>
                  {g.side === "pickup" ? "Thiếu “từ …”" : "Thiếu “đến …”"} ·{" "}
                  {g.locationId ? (
                    <>
                      {g.side === "pickup" ? "Điểm nhận" : "Điểm giao"} <b>{g.name ?? "?"}</b> chưa có Thông tin xuất hóa đơn
                    </>
                  ) : (
                    <>Chuyến chưa chọn {g.side === "pickup" ? "điểm nhận" : "điểm giao"}</>
                  )}{" "}
                  <span className="text-amber-800/80 dark:text-amber-300/80" title={g.codes.join(", ")}>
                    ({g.codes.length} chuyến: {g.codes.slice(0, 5).join(", ")}
                    {g.codes.length > 5 ? "…" : ""})
                  </span>
                </span>
                {g.locationId ? (
                  <button type="button" className="inline-flex items-center gap-1 text-primary hover:underline" onClick={() => openEdit(g.locationId!)}>
                    {loadingId === g.locationId ? <Loader2 className="size-3.5 animate-spin" /> : <Pencil className="size-3.5" />} Sửa địa điểm
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <div className="flex items-center gap-2">
          Các chuyến đã đủ Thông tin xuất hóa đơn.
          <button type="button" className="text-primary hover:underline" onClick={() => setOnlyMissing(false)}>
            Hiện lại tất cả
          </button>
        </div>
      )}
      {edit ? (
        <EntityFormDialog
          entityKey="locations"
          customRows={edit.meta.customRows}
          open
          onOpenChange={(o) => !o && setEdit(null)}
          record={edit.record}
          refLabels={edit.refLabels}
          canAddField={edit.meta.access.configureFields}
          onSaved={() => {
            setEdit(null);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
