"use client";
import { useEffect, useRef, useState } from "react";
import { Check, ChevronsUpDown, Loader2, Pencil, Plus, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ENTITIES } from "@/lib/entities/definitions";
import { searchReferences, type RefOption } from "@/lib/entities/actions";
import { invalidateRefs, loadMeta, useRefSearch, type RefMeta } from "./ref-store";
import { EntityFormDialog } from "./entity-form-dialog";
import { useRefItemActions } from "./ref-item-actions";

/** Ô Điểm giao: các điểm giao của khách hàng đang chọn đứng đầu danh sách (GHA 9046) */
export const DELIVERY_PREFER = { col: "customer_id", label: "Điểm giao của khách hàng", otherLabel: "Địa điểm khác" };

export { loadMeta };

/**
 * Hiện đủ nhãn, tự xuống dòng (không cắt "…").
 * Nhãn ghép "Tên – Địa chỉ": tên in đậm dòng trên, phần sau chữ nhỏ dòng dưới cho dễ phân biệt.
 */
function OptionLabel({ label }: { label: string }) {
  const i = label.indexOf(" – ");
  if (i < 0) return <span className="min-w-0 break-words">{label}</span>;
  return (
    <span className="flex min-w-0 flex-col">
      <span className="break-words font-medium">{label.slice(0, i)}</span>
      <span className="break-words text-xs text-muted-foreground">{label.slice(i + 3)}</span>
    </span>
  );
}

export function ReferenceSelect({
  id,
  refKey,
  value,
  initialLabel,
  onChange,
  disabled,
  invalid,
  allowQuickCreate = true,
  where,
  quickDefaults,
  prefer,
  placeholder,
  firstOption,
  onCatalogChange,
}: {
  id?: string;
  refKey: string;
  value: string;
  initialLabel?: string;
  onChange: (value: string, label: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  allowQuickCreate?: boolean;
  /** Chỉ hiện dòng có cột = giá trị (cột tham chiếu / lựa chọn của danh mục) */
  where?: Record<string, string>;
  /** Giá trị điền sẵn khi bấm Thêm mới */
  quickDefaults?: Record<string, unknown>;
  /** Đưa các dòng có cột = giá trị lên đầu danh sách (VD điểm giao của khách hàng đang chọn) */
  prefer?: { col: string; value: string; label: string; otherLabel: string };
  /** Chữ hiện khi chưa chọn */
  placeholder?: string;
  /** Lựa chọn cố định đứng đầu danh sách, không sửa / xóa tại đây (VD "Tại địa điểm") */
  firstOption?: RefOption;
  /** Vừa thêm / sửa / xóa một mục ngay trong ô: màn hình giữ bản danh mục riêng thì tải lại */
  onCatalogChange?: () => void;
}) {
  const entity = ENTITIES[refKey];
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const { options, setOptions, loading, search } = useRefSearch({ refKey, value, where, prefer });
  const [label, setLabel] = useState(initialLabel ?? "");
  const [meta, setMeta] = useState<RefMeta | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Giá trị đổi từ bên ngoài (VD dán ảnh hóa đơn tự chọn khách hàng): bỏ nhãn cũ để tải nhãn mới
  const labelFor = useRef(value);
  useEffect(() => {
    if (labelFor.current !== value) {
      labelFor.current = value;
      setLabel(options.find((o) => o.value === value)?.label ?? "");
    }
  }, [value, options]);
  // Hiển thị nhãn khi chỉ có id (ví dụ bản ghi mới tải)
  useEffect(() => {
    if (value && !label) {
      searchReferences(refKey, "", [value]).then((r) => {
        if (r.ok) setLabel(r.data?.find((o) => o.value === value)?.label ?? "");
      });
    }
  }, [value, label, refKey]);

  useEffect(() => {
    // Quyền thêm / sửa / xóa ngay trong ô chọn
    if (entity && !disabled) loadMeta(refKey).then(setMeta);
  }, [entity, disabled, refKey]);

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      search(q, true);
    }
  }

  function onQuery(term: string) {
    setQ(term);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => search(term), 150);
  }

  function pick(o: RefOption | null) {
    setLabel(o?.label ?? "");
    labelFor.current = o?.value ?? "";
    onChange(o?.value ?? "", o?.label ?? "");
    setOpen(false);
    // Mở lại ô thì hiện đủ danh sách, không giữ chữ vừa tìm
    setQ("");
  }

  const canQuick = allowQuickCreate && entity?.quickFields && meta?.access.create;
  // Nút Sửa / Xóa cạnh từng mục (quy tắc của LE: mục tạo sai sửa/xóa ngay tại chỗ)
  const itemActs = useRefItemActions({
    refKey,
    meta: allowQuickCreate ? meta : null,
    beforeOpen: () => setOpen(false),
    onEdited: (id, newLabel) => {
      invalidateRefs(refKey);
      setOptions((xs) => xs.map((o) => (o.value === id ? { ...o, label: newLabel } : o)));
      if (id === value) {
        setLabel(newLabel);
        onChange(id, newLabel);
      }
      onCatalogChange?.();
    },
    onRemoved: (id) => {
      invalidateRefs(refKey);
      setOptions((xs) => xs.filter((o) => o.value !== id));
      if (id === value) pick(null);
      onCatalogChange?.();
    },
  });

  return (
    <div className="flex gap-1">
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild disabled={disabled}>
          <button
            id={id}
            type="button"
            className={cn(
              "flex min-h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-card px-3 py-1 text-left text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50",
              !value && "text-muted-foreground",
              invalid && "border-destructive",
            )}
          >
            {/* Tên dài (VD tên công ty + địa chỉ) xuống tối đa 2 dòng; rê chuột xem đủ */}
            <span className="line-clamp-2 min-w-0 break-words leading-snug" title={value && label ? label : undefined}>
              {value ? (value === firstOption?.value ? firstOption.label : label) || "Đang tải…" : (placeholder ?? `Chọn ${entity?.singular ?? ""}`)}
            </span>
            <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          className="w-auto max-w-[calc(100vw-1rem)] p-0"
          style={{ width: "max(var(--radix-popover-trigger-width), min(36rem, calc(100vw - 1rem)))" }}
        >
          <div className="border-b p-2">
            <Input autoFocus placeholder="Gõ để tìm…" value={q} onChange={(e) => onQuery(e.target.value)} className="h-8" />
          </div>
          <ul className="max-h-80 overflow-y-auto p-1" role="listbox">
            {loading && options.length === 0 ? (
              <li className="flex items-center gap-2 px-2 py-2 text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Đang tìm…
              </li>
            ) : null}
            {firstOption ? (
              <li>
                <button
                  type="button"
                  role="option"
                  aria-selected={value === firstOption.value}
                  onClick={() => pick(firstOption)}
                  className={cn("flex w-full items-start gap-2 rounded px-2 py-1.5 text-left hover:bg-accent", value === firstOption.value && "bg-accent/60")}
                >
                  <Check className={cn("mt-0.5 size-4 shrink-0", value === firstOption.value ? "opacity-100" : "opacity-0")} />
                  <OptionLabel label={firstOption.label} />
                </button>
              </li>
            ) : null}
            {!loading && options.length === 0 ? (
              <li className="px-2 py-2 text-muted-foreground">
                {q.trim() ? `Chưa có “${q.trim()}”.` : "Danh sách đang trống."}
                {canQuick ? " Bấm “Thêm mới” bên dưới để tạo ngay." : allowQuickCreate && entity?.quickFields ? " Bạn chưa có quyền thêm mới, nhờ quản trị viên tạo trong danh mục." : ""}
              </li>
            ) : null}
            {options.filter((o) => o.value !== firstOption?.value).map((o, i) => (
              <li key={o.value}>
                {o.group && o.group !== options[i - 1]?.group ? (
                  <div className={cn("px-2 pt-1.5 pb-1 text-xs font-semibold text-muted-foreground uppercase", i > 0 && "mt-1 border-t")}>{o.group}</div>
                ) : null}
                <div className={cn("group/opt flex items-start rounded hover:bg-accent", o.value === value && "bg-accent/60")}>
                <button
                  type="button"
                  role="option"
                  aria-selected={o.value === value}
                  onClick={() => pick(o)}
                  title={o.label}
                  className="flex min-w-0 flex-1 items-start gap-2 rounded px-2 py-1.5 text-left"
                >
                  <Check className={cn("mt-0.5 size-4 shrink-0", o.value === value ? "opacity-100" : "opacity-0")} />
                  {o.code ? <span className="shrink-0 rounded border border-primary/40 bg-primary/5 px-1.5 text-xs font-semibold text-primary">{o.code}</span> : null}
                  <OptionLabel label={o.label} />
                </button>
                {itemActs.itemButtons(o)}
                </div>
              </li>
            ))}
          </ul>
          {canQuick ? (
            <div className="border-t p-1">
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-primary hover:bg-accent"
                onClick={() => {
                  setOpen(false);
                  setQuickOpen(true);
                }}
              >
                <Plus className="size-4" /> {q.trim() ? `Thêm mới “${q.trim()}”` : `Thêm ${entity.singular} mới`}
              </button>
            </div>
          ) : null}
        </PopoverContent>
      </Popover>
      {value && !disabled && itemActs.canEdit && value !== firstOption?.value ? (
        <button
          type="button"
          onClick={() => itemActs.openEdit({ value, label })}
          className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-card text-muted-foreground hover:text-foreground"
          aria-label={`Sửa ${entity?.singular ?? ""} đang chọn`}
          title={`Sửa ${entity?.singular ?? ""} đang chọn`}
        >
          <Pencil className="size-4" />
        </button>
      ) : null}
      {value && !disabled ? (
        <button
          type="button"
          onClick={() => pick(null)}
          className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-card text-muted-foreground hover:text-foreground"
          aria-label="Bỏ chọn"
          title="Bỏ chọn"
        >
          <X className="size-4" />
        </button>
      ) : null}
      {canQuick && !disabled ? (
        <button
          type="button"
          onClick={() => setQuickOpen(true)}
          className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-card text-primary hover:bg-accent"
          aria-label={`Thêm ${entity.singular} mới`}
          title={`Thêm ${entity.singular} mới`}
        >
          <Plus className="size-4" />
        </button>
      ) : null}
      {canQuick && meta ? (
        <EntityFormDialog
          entityKey={refKey}
          customRows={meta.customRows}
          open={quickOpen}
          onOpenChange={setQuickOpen}
          canAddField={meta.access.configureFields}
          quick
          initialValues={
            q.trim() || quickDefaults
              ? { ...(quickDefaults ?? {}), ...(q.trim() ? { [entity.quickFields?.[0] ?? entity.labelCols[0]]: q.trim() } : {}) }
              : undefined
          }
          onSaved={(res) => {
            invalidateRefs(refKey);
            pick({ value: res.id, label: res.label });
            onCatalogChange?.();
          }}
        />
      ) : null}
      {itemActs.dialogs}
    </div>
  );
}
