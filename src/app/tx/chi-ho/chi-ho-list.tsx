"use client";
import { useMemo, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { formatDate, formatVND } from "@/lib/format";
import { formatContainerNo } from "@/lib/container-no";
import { chiHoListMatch, chiHoListState, type ChiHoListItem, type ChiHoListState } from "@/lib/chi-ho";
import type { DriverAppSettings } from "@/lib/driver-link/settings";
import { AddExpenseButton, AddSheetButton, type ExpenseCategory } from "../expense-forms";
import { ContainerCard, type ContainerInfo } from "../container-card";
import { LiftFeeCard } from "./lift-fee-card";

export type ChiHoRow = ChiHoListItem & {
  status: string;
  pickup_at: string;
  completed_at: string | null;
  pickup_name: string | null;
  delivery_name: string | null;
  empty_return_name: string | null;
  driver_name: string | null;
  container: ContainerInfo | null;
};

type Filter = "missing" | "entered" | "all";
const FILTERS: { value: Filter; label: string }[] = [
  { value: "missing", label: "Chờ nhập" },
  { value: "entered", label: "Đã nhập" },
  { value: "all", label: "Tất cả" },
];

const STATE: Record<ChiHoListState, { label: string; variant: "destructive" | "warning" | "success" }> = {
  missing: { label: "Chưa nhập chi hộ", variant: "destructive" },
  sheet: { label: "Đã gửi ảnh phiếu, chờ văn phòng nhập", variant: "warning" },
  entered: { label: "Đã nhập chi hộ", variant: "success" },
};

export function ChiHoList({ rows, categories, settings, ptCategories }: { rows: ChiHoRow[]; categories: ExpenseCategory[]; settings: DriverAppSettings; ptCategories: string[] }) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("missing");
  const [open, setOpen] = useState<string | null>(null);
  const sheetMode = settings.expense_sheet_photo;
  const withState = useMemo(() => rows.map((r) => ({ r, st: chiHoListState(r, sheetMode || !!r.outsourced) })), [rows, sheetMode]);
  const counts = {
    missing: withState.filter((x) => x.st !== "entered").length,
    entered: withState.filter((x) => x.st === "entered").length,
    all: withState.length,
  };
  // Gõ số cont: tìm trong mọi chuyến (kể cả đã nhập) để tài xế biết chuyến đó đã nhập hay chưa
  const searching = q.replace(/[^A-Za-z0-9]/g, "").length > 0;
  const shown = withState.filter(({ r, st }) =>
    searching ? chiHoListMatch(r, q) : filter === "all" ? true : filter === "entered" ? st === "entered" : st !== "entered",
  );

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground" />
        <Input
          data-chi-ho-search
          inputMode="text"
          autoCapitalize="characters"
          className="h-14 pl-11 font-mono text-lg uppercase tracking-wider"
          placeholder="Tìm số cont, ví dụ 3054383"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Tìm theo số cont"
        />
      </div>
      {searching ? (
        <p className="text-sm text-muted-foreground">
          Tìm thấy {shown.length} chuyến (cả chuyến đã nhập).{" "}
          <button type="button" className="font-medium text-primary underline" onClick={() => setQ("")}>
            Xóa tìm
          </button>
        </p>
      ) : (
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1" role="tablist">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              role="tab"
              aria-selected={filter === f.value}
              onClick={() => setFilter(f.value)}
              className={`h-10 rounded-lg text-sm font-medium ${filter === f.value ? "bg-card text-primary shadow-xs" : "text-muted-foreground"}`}
            >
              {f.label} ({counts[f.value]})
            </button>
          ))}
        </div>
      )}

      {shown.length === 0 ? (
        <div data-chi-ho-empty className="rounded-2xl border bg-card p-6 text-center text-sm text-muted-foreground">
          {searching ? "Không có chuyến có chi hộ nào khớp số cont này. Kiểm tra lại số cont, hoặc chuyến chưa tick \"Có chi hộ\" (gọi điều phối)." : filter === "missing" ? "Không còn chuyến nào chờ nhập phí chi hộ." : "Chưa có chuyến."}
        </div>
      ) : (
        shown.map(({ r, st }) => {
          const isOpen = open === r.shipment_id;
          const s = STATE[st];
          const driverAmt = Number(r.driver_amount ?? 0);
          const officeAmt = Number(r.office_amount ?? 0);
          return (
            <div key={r.shipment_id} data-chi-ho-item={r.shipment_code} className={`rounded-2xl border-2 bg-card shadow-xs ${st === "missing" ? "border-amber-500" : "border-transparent"}`}>
              <button type="button" className="flex w-full items-start gap-3 p-4 text-left" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : r.shipment_id)}>
                <div className="min-w-0 flex-1 break-words">
                  <div className="font-mono text-xl font-bold tracking-wider text-primary">{r.container_no ? formatContainerNo(r.container_no) : "Chưa có số cont"}</div>
                  <div className="font-mono text-sm font-semibold">
                    {r.shipment_code} · {formatDate(r.pickup_at)}
                  </div>
                  <div className="text-sm text-muted-foreground">
                    {[r.pickup_name, r.delivery_name, r.empty_return_name].filter(Boolean).join(" → ")}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <Badge variant={s.variant}>{s.label}</Badge>
                    {driverAmt > 0 ? <Badge variant="secondary">Tài xế nhập {formatVND(driverAmt)}</Badge> : null}
                    {officeAmt > 0 ? <Badge variant="secondary">{r.outsourced ? "Đã ghi" : "Văn phòng ghi"} {formatVND(officeAmt)}</Badge> : null}
                  </div>
                </div>
                <ChevronDown className={`mt-1 size-5 shrink-0 text-muted-foreground transition-transform ${isOpen ? "rotate-180" : ""}`} />
              </button>
              {isOpen ? (
                <div className="border-t px-4 pb-4">
                  {r.outsourced ? (
                    <>
                      <LiftFeeCard key={`${r.lift_amount}-${r.lift_ref}`} shipmentId={r.shipment_id} code={r.shipment_code} amount={r.lift_amount ?? null} invoice={r.lift_ref ?? null} locked={!!r.locked} />
                      {settings.photos_enabled ? (
                        <AddSheetButton shipmentId={r.shipment_id} code={r.shipment_code} chiHo={{ required: true, categoryIds: ptCategories, otherCodes: [] }} />
                      ) : null}
                    </>
                  ) : sheetMode ? (
                    <AddSheetButton shipmentId={r.shipment_id} code={r.shipment_code} chiHo={{ required: true, categoryIds: ptCategories, otherCodes: [] }} />
                  ) : (
                    <AddExpenseButton
                      shipmentId={r.shipment_id}
                      code={r.shipment_code}
                      categories={categories}
                      photos={settings.photos_enabled}
                      chiHo={{ required: true, categoryIds: ptCategories, otherCodes: [] }}
                    />
                  )}
                  {r.container ? (
                    <ContainerCard
                      key={`${r.container.empty_amount}-${r.container.empty_ref}-${r.container.deposit_amount}-${r.container.deposit_ref}-${r.container.empty_return_state}`}
                      c={r.container}
                      code={r.shipment_code}
                      completed
                    />
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })
      )}
    </div>
  );
}
