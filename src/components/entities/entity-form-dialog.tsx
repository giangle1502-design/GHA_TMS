"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useForm, useWatch, type Resolver } from "react-hook-form";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formatNumber } from "@/lib/format";
import { getEntity } from "@/lib/entities/definitions";
import { effectiveFields, formatValue, isFieldShown, isShownByRefLabel, numericValues, toFormValues, validateRecord } from "@/lib/entities/record";
import { computeFormula } from "@/lib/formula";
import { saveRecord } from "@/lib/entities/actions";
import type { CustomFieldRow, FieldDef } from "@/lib/entities/types";
import type { RefLabels } from "@/lib/entities/server";
import { FieldInput } from "./field-input";
import { AddFieldButton } from "./add-field-button";
import { InvoiceImageFill } from "./invoice-image-fill";
import { matchInvoicePartner } from "@/app/(app)/so-hoa-don/actions";

type Values = Record<string, unknown>;

/** Các trường hiện trong biểu mẫu (tạo nhanh: chỉ trường tạo nhanh + bắt buộc không có mặc định) */
export function formFields(entityKey: string, customRows: CustomFieldRow[], quick: boolean): FieldDef[] {
  const entity = getEntity(entityKey);
  const all = effectiveFields(entity, customRows).filter((f) => !f.hideInForm && f.key !== entity.parentKey);
  if (!quick || entity.quickFull) return all;
  const q = new Set(entity.quickFields ?? []);
  return all.filter((f) => q.has(f.key) || (f.required && f.defaultValue === undefined && !f.readOnly && f.type !== "formula"));
}

export function EntityFormDialog({
  entityKey,
  customRows,
  open,
  onOpenChange,
  record,
  parentId,
  refLabels,
  quick = false,
  revalidate,
  onSaved,
  readOnly = false,
  initialValues,
  canAddField = false,
}: {
  entityKey: string;
  customRows: CustomFieldRow[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record?: Record<string, unknown> | null;
  parentId?: string;
  refLabels?: RefLabels;
  quick?: boolean;
  revalidate?: string;
  onSaved?: (res: { id: string; label: string }) => void;
  readOnly?: boolean;
  /** Giá trị điền sẵn khi thêm mới (ví dụ chữ vừa gõ để tìm, thông tin chuyến đang tạo) */
  initialValues?: Values;
  /** Hiện liên kết "Thêm trường" (người có quyền cấu hình trường dữ liệu) */
  canAddField?: boolean;
}) {
  const entity = getEntity(entityKey);
  const fields = useMemo(() => formFields(entityKey, customRows, quick), [entityKey, customRows, quick]);
  const isEdit = Boolean(record);
  const pk = entity.pk ?? "id";
  const [pending, startTransition] = useTransition();

  const resolver: Resolver<Values> = async (values) => {
    const visible = fields.filter((f) => isFieldShown(f, values));
    const { errors } = validateRecord(visible, values);
    const keys = Object.keys(errors);
    if (keys.length === 0) return { values, errors: {} };
    return { values: {}, errors: Object.fromEntries(keys.map((k) => [k, { type: "validate", message: errors[k] }])) };
  };

  const blank = () =>
    initialValues ? toFormValues(fields, { ...Object.fromEntries(fields.map((f) => [f.key, f.defaultValue])), ...initialValues }) : toFormValues(fields, null);
  const form = useForm<Values>({ resolver, defaultValues: record ? toFormValues(fields, record) : blank(), mode: "onSubmit" });
  // Mỗi lần mở: điền lại từ đầu. Thêm mới: chữ vừa gõ, thông tin chuyến. Sửa: dữ liệu của bản ghi
  // (LE 29/12: lưu xong mở lại đúng dòng đó thì biểu mẫu trống; bấm Hủy rồi mở lại thì còn chữ gõ dở)
  const openedWith = useRef<Values | null>(null);
  useEffect(() => {
    if (open) {
      const init = record ? toFormValues(fields, record) : blank();
      openedWith.current = init;
      form.reset(init);
    }
    autoNames.current = {};
    lastAuto.current = "";
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const values = useWatch({ control: form.control }) as Values;
  // Ô tự tính (autoCalc): đổi Thành tiền / Thuế suất thì tính lại Tiền VAT; không đè khi ô đích được điền cùng lúc
  const calcPrev = useRef<{ key: string; values: Values } | null>(null);
  const calcKey = `${open}|${String(record?.[pk] ?? "new")}`;
  useEffect(() => {
    const last = calcPrev.current;
    calcPrev.current = { key: calcKey, values };
    if (!last || last.key !== calcKey) return; // vừa mở / đổi bản ghi: chỉ ghi nhận
    const init = openedWith.current;
    if (init && fields.every((f) => String(init[f.key] ?? "") === String(values[f.key] ?? ""))) return; // vừa điền dữ liệu lúc mở
    const prev = last.values;
    for (const f of fields) {
      if (!f.autoCalc) continue;
      const changed = f.autoCalc.from.some((k) => String(prev[k] ?? "") !== String(values[k] ?? ""));
      if (!changed || String(prev[f.key] ?? "") !== String(values[f.key] ?? "")) continue;
      const n = computeFormula(f.autoCalc.formula, numericValues(fields, values));
      const next = n === null || !Number.isFinite(n) ? "" : formatNumber(n);
      if (next !== String(values[f.key] ?? "")) form.setValue(f.key, next, { shouldDirty: true });
    }
  }, [values, fields, form, calcKey]);
  // Tự ghép tên (VD tên tuyến) từ nhãn hai ô tham chiếu; chỉ ghi đè khi ô tên trống hoặc đang là tên tự ghép
  const autoNames = useRef<Record<string, string>>({});
  const lastAuto = useRef("");
  // Nhãn đang chọn của các ô tham chiếu (cho điều kiện hiện showIfRefLabel)
  // nhãn vừa chọn trong lần mở này (gắn với bản ghi đang sửa để không lẫn sang bản ghi khác)
  const recId = String(record?.[pk] ?? "new");
  const [picked, setPicked] = useState<{ rec: string; labels: Record<string, string> }>({ rec: recId, labels: {} });
  const curLabels: Record<string, string> = {
    ...Object.fromEntries(fields.filter((f) => f.type === "reference" && record?.[f.key]).map((f) => [f.key, refLabels?.[f.key]?.[String(record![f.key])] ?? ""])),
    ...(picked.rec === recId ? picked.labels : {}),
  };
  function onRefChange(key: string, label: string) {
    setPicked((x) => ({ rec: recId, labels: { ...(x.rec === recId ? x.labels : {}), [key]: label } }));
    const an = entity.autoName;
    if (!an || !an.from.includes(key)) return;
    autoNames.current[key] = label.split(" – ")[0].trim();
    const [a, b] = an.from.map((k) => autoNames.current[k] ?? (record ? (refLabels?.[k]?.[String(record[k])] ?? "").split(" – ")[0] : ""));
    const cur = String(form.getValues(an.target) ?? "");
    if (!a || !b || (cur && cur !== lastAuto.current)) return;
    lastAuto.current = `${a}${an.sep ?? " → "}${b}`;
    form.setValue(an.target, lastAuto.current, { shouldValidate: form.formState.isSubmitted });
  }

  function onSubmit(v: Values) {
    startTransition(async () => {
      const res = await saveRecord(entityKey, {
        id: entity.singleton ? null : ((record?.[pk] as string) ?? null),
        parentId,
        values: v,
        expectedUpdatedAt: (record?.updated_at as string) ?? null,
        quick,
        revalidate,
      });
      if (res.ok) {
        toast.success(res.message);
        onOpenChange(false);
        form.reset(blank());
        if (res.data) onSaved?.(res.data);
      } else {
        toast.error(res.error);
      }
    });
  }

  const title = readOnly
    ? `Chi tiết ${entity.singular}`
    : quick
      ? `${entity.quickFull ? "Thêm" : "Thêm nhanh"} ${entity.singular}${entity.quickFull ? " vào Danh mục hệ thống" : ""}`
      : isEdit
        ? `Sửa ${entity.singular}${record?.code ? ` ${record.code}` : ""}`
        : `Thêm ${entity.singular}`;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (o) form.reset(toFormValues(fields, record ?? null));
      }}
    >
      <DialogContent className={cn(quick && !entity.quickFull ? "max-w-lg" : "max-w-3xl")} onInteractOutside={(e) => form.formState.isDirty && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {quick && !entity.quickFull
              ? "Chỉ cần các thông tin chính; bổ sung chi tiết sau trong danh mục."
              : quick
                ? "Nhập đầy đủ như trong Danh mục hệ thống để báo cáo tổng hợp đúng. Trường có dấu * là bắt buộc."
                : "Trường có dấu * là bắt buộc."}
          </DialogDescription>
          {canAddField && entity.customModule && !quick && !readOnly ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <AddFieldButton module={entity.customModule} entityKey={entityKey} customRows={customRows} label="Thêm trường cho biểu mẫu này" />
              <span className="text-xs text-muted-foreground">Ví dụ: số trục, màu xe, số hợp đồng… Có thể là chữ, số, ngày, danh sách chọn hoặc công thức tự tính.</span>
            </div>
          ) : null}
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.stopPropagation(); // không gửi biểu mẫu cha khi đang tạo nhanh
            form.handleSubmit(onSubmit)(e);
          }}
          noValidate
          className="space-y-4"
        >
          {entity.imageFill && !readOnly && !quick ? (
            <InvoiceImageFill
              mode={entity.imageFill === "invoice" ? "invoice" : values.direction === "sale" ? "sale_invoice" : "purchase_invoice"}
              autoDirection={entity.imageFill === "tax_invoice"}
              onParsed={
                entity.imageFill === "tax_invoice"
                  ? async (p, dir) => {
                      const r = await matchInvoicePartner({
                        direction: dir,
                        taxCode: (dir === "sale" ? p.buyer_tax_code : p.seller_tax_code) ?? null,
                        name: (dir === "sale" ? p.buyer_name : p.seller_name) ?? null,
                        isFuel: p.is_fuel,
                        hasCategory: Boolean(form.getValues("category_id")),
                      });
                      if (!r.ok || !r.data) return;
                      const m = r.data;
                      const set = (k: string, v: string) => form.setValue(k, v, { shouldDirty: true });
                      if (m.category_id) set("category_id", m.category_id);
                      if (m.customer_id) set("customer_id", m.customer_id);
                      if (m.supplier_id) set("supplier_id", m.supplier_id);
                      if (m.category_id) {
                        // Hạng mục chọn tự động: lấy nhãn để hiện / ẩn ô nhà cung cấp
                        const { searchReferences } = await import("@/lib/entities/actions");
                        const l = await searchReferences("tax_invoice_categories", "", [m.category_id]);
                        if (l.ok) onRefChange("category_id", l.data?.find((o) => o.value === m.category_id)?.label ?? "");
                      }
                      if (m.matched) toast.info(`Đã chọn ${dir === "sale" ? "khách hàng" : "nhà cung cấp"} trong danh mục: ${m.matched}`);
                    }
                  : undefined
              }
              disabled={pending || !open}
              getNotes={() => String(form.getValues("notes") ?? "")}
              onFill={(vals) => {
                const keys = new Set(fields.map((f) => f.key));
                for (const [k, v] of Object.entries(vals)) if (keys.has(k)) form.setValue(k, v, { shouldDirty: true, shouldValidate: form.formState.isSubmitted });
              }}
            />
          ) : null}
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            {fields.map((f) => {
              if (!isFieldShown(f, values) || !isShownByRefLabel(f, values, curLabels)) return null;
              const err = form.formState.errors[f.key]?.message as string | undefined;
              const wide = f.wide || f.type === "multiselect" || f.type === "textarea";
              if (f.type === "formula" || (f.readOnly && f.custom)) {
                const v = f.type === "formula" ? computeFormula(f.formula, numericValues(fields, values)) : record?.[f.key];
                return (
                  <div key={f.key} className={cn("space-y-1.5", wide && "sm:col-span-2")}>
                    <Label>{f.label}</Label>
                    <div className="flex h-9 items-center rounded-md border bg-muted/40 px-3 text-sm">{formatValue(f, v) || "—"}</div>
                    {f.type === "formula" ? <p className="text-xs text-muted-foreground">{f.help ?? `Tự tính: ${f.formula}`}</p> : null}
                  </div>
                );
              }
              if (f.readOnly) {
                if (!record) return null;
                return (
                  <div key={f.key} className={cn("space-y-1.5", wide && "sm:col-span-2")}>
                    <Label>{f.label}</Label>
                    <div className="flex h-9 items-center rounded-md border bg-muted/40 px-3 text-sm">{formatValue(f, record[f.key]) || "—"}</div>
                    {f.help ? <p className="text-xs text-muted-foreground">{f.help}</p> : null}
                  </div>
                );
              }
              return (
                <div key={f.key} className={cn("space-y-1.5", wide && "sm:col-span-2")}>
                  {f.type !== "boolean" ? (
                    <Label htmlFor={`f_${f.key}`}>
                      {f.label}
                      {f.required ? <span className="text-destructive"> *</span> : null}
                      {f.custom ? <span className="ml-1 text-[10px] font-normal text-muted-foreground">(trường bổ sung)</span> : null}
                    </Label>
                  ) : null}
                  <FieldInput
                    field={f}
                    control={form.control}
                    register={form.register}
                    invalid={Boolean(err)}
                    refLabel={f.type === "reference" && record ? refLabels?.[f.key]?.[String(record[f.key])] : undefined}
                    disabled={readOnly || pending}
                    onRefChange={(label) => onRefChange(f.key, label)}
                  />
                  {err ? <p className="text-xs text-destructive">{err}</p> : f.help ? <p className="text-xs text-muted-foreground">{f.help}</p> : null}
                </div>
              );
            })}
          </div>
          {!readOnly ? (
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
                Hủy
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="animate-spin" /> : null}
                {pending ? "Đang lưu…" : "Lưu"}
              </Button>
            </DialogFooter>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}

