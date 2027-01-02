"use client";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ClipboardPaste, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AddFieldButton } from "@/components/entities/add-field-button";
import { applyLayout, formatValue, parseNumberVN, systemLabel, systemSettingsOf } from "@/lib/entities/record";
import { computeFormula } from "@/lib/formula";
import { formatNumber } from "@/lib/format";
import type { CustomFieldRow, FieldDef } from "@/lib/entities/types";
import { AddOptionButton, useFieldOptions } from "@/components/entities/add-option";
import { createClient } from "@/lib/supabase/client";
import { autoBagCount } from "@/lib/bags";
import { linesTons, missingWeightReason, type WeightLine } from "@/lib/trip-weight";

type Product = { code: string; name: string; unit: string | null; kg_per_unit: number | null; kg_per_bag: number | null };
let productCache: Promise<Product[]> | null = null;

async function loadProducts(): Promise<Product[]> {
  productCache ??= (async () => {
    const { data, error } = await createClient().from("products").select("code, name, unit, kg_per_unit, kg_per_bag").eq("status", "active").order("code").limit(10000);
    if (error) {
      productCache = null;
      return [];
    }
    return (data ?? []) as Product[];
  })();
  return productCache;
}

const weightLine = (l: ItemLine, p: Product | undefined): WeightLine => ({ item_code: l.item_code, item_name: l.item_name, quantity: l.quantity, unit: p?.unit || l.unit, kg_per_unit: p?.kg_per_unit ?? null });

/** Vì sao từng chuyến chưa có trọng tải (null = đã có), để hỏi lại trước khi lưu đơn */
export async function weightGaps(list: ItemLine[][]): Promise<(string | null)[]> {
  const byCode = new Map((await loadProducts()).map((p) => [norm(p.code), p]));
  return list.map((lines) => missingWeightReason(lines.map((l) => weightLine(l, byCode.get(norm(l.item_code))))));
}

/** Danh mục mã hàng (đang dùng) để gợi ý khi nhập Mã hàng / Tên hàng; tải một lần mỗi phiên */
function useProducts() {
  const [list, setList] = useState<Product[]>([]);
  useEffect(() => {
    let alive = true;
    void loadProducts().then((d) => alive && setList(d));
    return () => {
      alive = false;
    };
  }, []);
  return list;
}

const norm = (v: string) => v.trim().toUpperCase();

export type ItemLine = { key: number; item_code: string; item_name: string; quantity: string; unit: string; bag_count: string; note: string; custom: Record<string, unknown> };

let seq = 0;
export const newItem = (from?: Partial<ItemLine>): ItemLine => ({
  key: ++seq,
  item_code: from?.item_code ?? "",
  item_name: from?.item_name ?? "",
  quantity: from?.quantity ?? "",
  unit: from?.unit ?? "",
  bag_count: from?.bag_count ?? "",
  note: from?.note ?? "",
  custom: { ...(from?.custom ?? {}) },
});

/** Dữ liệu gửi lên máy chủ (dòng trống bị bỏ qua ở máy chủ) */
export const itemsPayload = (lines: ItemLine[]) =>
  lines.map((l) => ({ item_code: l.item_code, item_name: l.item_name, quantity: l.quantity, unit: l.unit, bag_count: l.bag_count, note: l.note, custom: l.custom }));

const SYSTEM_COLS = [
  { key: "item_code", label: "Mã hàng", width: "min-w-56", placeholder: "VD: MH001" },
  { key: "item_name", label: "Tên hàng", width: "min-w-48", placeholder: "VD: Thép cuộn" },
  { key: "quantity", label: "Số lượng", width: "w-24", placeholder: "Nhập số" },
  { key: "unit", label: "ĐVT", width: "w-20", placeholder: "kiện" },
  { key: "bag_count", label: "Số bao", width: "w-24", placeholder: "" },
  { key: "note", label: "Ghi chú", width: "min-w-40", placeholder: "" },
] as const;
type SysKey = (typeof SYSTEM_COLS)[number]["key"];

const lineVars = (l: ItemLine) => ({ ...l.custom, quantity: parseNumberVN(l.quantity) ?? null });
// Chỉ cộng tổng cột số lượng/trọng lượng (số) và cột công thức; không cộng đơn giá
const NUMERIC = ["number", "currency", "percent", "formula"];

/** Bảng hàng hóa của chuyến: mỗi dòng một mã hàng, thêm dòng, dán từ Excel, cột bổ sung do người dùng tự thêm */
export function ItemsEditor({
  value,
  onChange,
  fields,
  layout,
  canAddField,
  fieldRows,
  idPrefix,
  headerExtra,
}: {
  /** Ô thêm trên tiêu đề (VD: Kho GHA nhập vào / xuất từ GHA1, GHA2) */
  headerExtra?: ReactNode;
  value: ItemLine[];
  onChange: (lines: ItemLine[]) => void;
  fields: FieldDef[];
  layout: string[];
  canAddField: boolean;
  fieldRows: CustomFieldRow[];
  idPrefix: string;
}) {
  const [paste, setPaste] = useState<string | null>(null);
  const sysSet = systemSettingsOf("shipment_items", fieldRows);
  const cols = applyLayout([...SYSTEM_COLS.map((c) => ({ key: c.key as string, sys: { ...c, label: systemLabel(sysSet, c.key, c.label) }, field: null as FieldDef | null })), ...fields.map((f) => ({ key: f.key, sys: null, field: f }))], layout);
  const set = (key: number, patch: Partial<ItemLine>) => onChange(value.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const products = useProducts();
  const byCode = useMemo(() => new Map(products.map((p) => [norm(p.code), p])), [products]);
  /** Mã hàng có trong danh mục thì Tên hàng và ĐVT lấy theo thiết lập của mã hàng */
  const fromProduct = (code: string): Partial<ItemLine> => {
    const p = byCode.get(norm(code));
    return p ? { item_code: p.code, item_name: p.name, unit: p.unit ?? "" } : {};
  };
  // Dòng đã lưu trước đây: ĐVT theo thiết lập hiện tại của mã hàng
  useEffect(() => {
    if (!byCode.size) return;
    const unitOf = (l: ItemLine) => byCode.get(norm(l.item_code))?.unit ?? null;
    if (value.some((l) => unitOf(l) !== null && unitOf(l) !== l.unit)) onChange(value.map((l) => (unitOf(l) !== null ? { ...l, unit: unitOf(l)! } : l)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byCode]);
  /** Số bao tự chia theo Số KG/bao của mã hàng; null = không tính được (mã hàng ngoài danh mục) thì cho nhập tay */
  const autoBags = (l: ItemLine) => autoBagCount(parseNumberVN(l.quantity) ?? null, l.unit, byCode.get(norm(l.item_code)) ?? null);
  // Số bao tính được thì không lưu số nhập tay (số đọc từ ảnh / dán Excel), phiếu giao hàng luôn in số tự tính
  useEffect(() => {
    if (!byCode.size) return;
    if (value.some((l) => l.bag_count !== "" && autoBags(l) !== null)) onChange(value.map((l) => (l.bag_count !== "" && autoBags(l) !== null ? { ...l, bag_count: "" } : l)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byCode, value]);
  function setSys(l: ItemLine, key: SysKey, v: string) {
    set(l.key, key === "item_code" ? { item_code: v, ...fromProduct(v) } : ({ [key]: v } as Partial<ItemLine>));
  }
  const totalQty = value.reduce((a, l) => a + (parseNumberVN(l.quantity) ?? 0), 0);
  const bagsOf = (l: ItemLine) => autoBags(l) ?? parseNumberVN(l.bag_count) ?? null;
  const totalBags = value.reduce((a, l) => a + (bagsOf(l) ?? 0), 0);
  const sumOf = (f: FieldDef) => value.reduce((a, l) => a + (f.type === "formula" ? (computeFormula(f.formula, lineVars(l)) ?? 0) : (parseNumberVN(l.custom[f.key], f.type === "currency") ?? 0)), 0);

  const weightLines = value.map((l) => weightLine(l, byCode.get(norm(l.item_code))));
  const noWeight = missingWeightReason(weightLines);
  /** Dòng đã có mã/tên hàng mà chưa có số lượng: tô đỏ ô Số lượng */
  const needQty = (l: ItemLine) => Boolean(l.item_code.trim() || l.item_name.trim()) && !((parseNumberVN(l.quantity) ?? 0) > 0);

  function applyPaste() {
    const lines = (paste ?? "")
      .split(/\r?\n/)
      .map((r) => r.split("\t"))
      .filter((c) => c.some((x) => x.trim()));
    const add = lines.map(([item_code = "", item_name = "", quantity = "", unit = "", note = "", bag_count = ""]) =>
      newItem({ item_code: item_code.trim(), item_name: item_name.trim(), quantity: quantity.trim(), unit: unit.trim(), note: note.trim(), bag_count: bag_count.trim(), ...fromProduct(item_code) }),
    );
    onChange([...value.filter((l) => l.item_code || l.item_name || l.quantity || l.bag_count || l.note), ...add].slice(0, 500));
    setPaste(null);
  }

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-medium">
          Hàng hóa (mã hàng) <span className="font-normal text-muted-foreground">· không bắt buộc, dùng khi khách yêu cầu kê từng mã hàng</span>
        </div>
        {headerExtra}
        <div className="flex flex-wrap gap-1">
          <Button type="button" variant="outline" size="sm" onClick={() => onChange([...value, newItem({ unit: value.at(-1)?.unit })])}>
            <Plus /> Thêm dòng
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setPaste("")}>
            <ClipboardPaste /> Dán từ Excel
          </Button>
        </div>
      </div>
      {value.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" aria-label="Hàng hóa của chuyến">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="w-8 py-1 pr-2">#</th>
                {cols.map((c) => (
                  <th key={c.key} className={`py-1 pr-2 font-medium ${c.sys?.width ?? "min-w-28"}`}>
                    {c.sys?.label ?? c.field?.label}
                    {c.field?.required ? <span className="text-destructive"> *</span> : null}
                  </th>
                ))}
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {value.map((l, i) => (
                <tr key={l.key} className="align-top">
                  <td className="py-1 pr-2 pt-3 text-muted-foreground">{i + 1}</td>
                  {cols.map((c) => (
                    <td key={c.key} className="py-1 pr-2">
                      {c.key === "item_code" && products.length ? (
                        <NativeSelect
                          aria-label={`${c.sys!.label} dòng ${i + 1}`}
                          id={i === 0 ? `${idPrefix}${c.key}` : undefined}
                          className="h-8"
                          value={byCode.get(norm(l.item_code))?.code ?? l.item_code}
                          onChange={(e) => setSys(l, "item_code", e.target.value)}
                        >
                          <option value="">— Chọn mã hàng —</option>
                          {products.map((p) => (
                            <option key={p.code} value={p.code}>
                              {p.code} · {p.name}
                            </option>
                          ))}
                          {l.item_code && !byCode.has(norm(l.item_code)) ? <option value={l.item_code}>{l.item_code} (chưa có trong danh mục)</option> : null}
                        </NativeSelect>
                      ) : c.key === "bag_count" && autoBags(l) !== null ? (
                        <Input
                          aria-label={`${c.sys!.label} dòng ${i + 1}`}
                          id={i === 0 ? `${idPrefix}${c.key}` : undefined}
                          className="h-8 bg-muted/50"
                          value={formatNumber(autoBags(l))}
                          readOnly
                          title="Tự tính: Số lượng (KG) ÷ Số KG/bao của mã hàng (sửa Số KG/bao trong Danh mục mã hàng)"
                        />
                      ) : c.sys ? (
                        <Input
                          aria-label={`${c.sys.label} dòng ${i + 1}`}
                          id={i === 0 ? `${idPrefix}${c.key}` : undefined}
                          className={`h-8 ${c.key === "unit" && byCode.has(norm(l.item_code)) ? "bg-muted/50" : ""} ${c.key === "quantity" && needQty(l) ? "border-red-500 bg-red-50 dark:bg-red-950/40" : ""}`}
                          aria-invalid={c.key === "quantity" && needQty(l) ? true : undefined}
                          inputMode={c.key === "quantity" || c.key === "bag_count" ? "decimal" : undefined}
                          placeholder={i === 0 ? c.sys.placeholder : undefined}
                          value={l[c.key as SysKey]}
                          maxLength={c.key === "item_name" ? 300 : c.key === "note" ? 500 : c.key === "bag_count" ? 20 : 100}
                          readOnly={c.key === "unit" && byCode.has(norm(l.item_code))}
                          title={
                            c.key === "unit" && byCode.has(norm(l.item_code))
                              ? "ĐVT theo thiết lập của mã hàng (sửa trong Danh mục mã hàng)"
                              : c.key === "bag_count"
                                ? "Mã hàng chưa có trong danh mục (hoặc chưa có Số KG/bao) nên nhập tay số bao"
                                : undefined
                          }
                          onChange={(e) => setSys(l, c.key as SysKey, e.target.value)}
                        />
                      ) : (
                        <CellInput field={c.field!} line={l} index={i} onChange={(v) => set(l.key, { custom: { ...l.custom, [c.field!.key]: v } })} />
                      )}
                    </td>
                  ))}
                  <td className="py-1">
                    <Button type="button" variant="ghost" size="icon" className="size-8 text-destructive" aria-label={`Xóa dòng ${i + 1}`} onClick={() => onChange(value.filter((x) => x.key !== l.key))}>
                      <Trash2 />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t text-sm font-medium">
                <td className="py-1.5 pr-2" />
                {cols.map((c) => (
                  <td key={c.key} className="py-1.5 pr-2">
                    {c.key === "item_code"
                      ? `Tổng ${value.length} dòng`
                      : c.key === "quantity"
                        ? formatNumber(totalQty)
                        : c.key === "bag_count"
                          ? (totalBags ? formatNumber(totalBags) : "")
                        : c.field && (c.field.type === "number" || c.field.type === "formula")
                          ? formatValue(c.field.type === "formula" ? { ...c.field, type: "number" } : c.field, sumOf(c.field))
                          : ""}
                  </td>
                ))}
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Chưa có dòng hàng nào. Bấm “Thêm dòng” để nhập từng mã hàng, hoặc “Dán từ Excel” để dán nhiều dòng cùng lúc.</p>
      )}
      {noWeight ? (
        <p role="status" className="text-sm font-medium text-red-700 dark:text-red-300">
          Chưa có trọng tải: {noWeight}.
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          Trọng tải: <b>{formatNumber(linesTons(weightLines))} tấn</b>
        </p>
      )}
      {canAddField ? <AddFieldButton module="shipment_items" customRows={fieldRows} label="Thêm cột (VD: Số seal, Trọng lượng, Thành tiền)" /> : null}

      <Dialog open={paste !== null} onOpenChange={(o) => !o && setPaste(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Dán hàng hóa từ Excel</DialogTitle>
            <DialogDescription>Trong Excel, chọn các ô theo thứ tự cột: Mã hàng, Tên hàng, Số lượng, ĐVT, Ghi chú, Số bao (cột nào không có thì để trống), bấm Ctrl+C rồi dán vào đây.</DialogDescription>
          </DialogHeader>
          <Textarea aria-label="Dữ liệu dán từ Excel" className="min-h-40 font-mono text-xs" value={paste ?? ""} onChange={(e) => setPaste(e.target.value)} placeholder={"MH001\tThép cuộn\t12\ttấn\nMH002\tTôn lạnh\t30\tcuộn"} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setPaste(null)}>
              Đóng
            </Button>
            <Button onClick={applyPaste} disabled={!paste?.trim()}>
              Thêm vào bảng
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CellInput({ field: f, line, index, onChange }: { field: FieldDef; line: ItemLine; index: number; onChange: (v: unknown) => void }) {
  const label = `${f.label} dòng ${index + 1}`;
  const v = line.custom[f.key];
  if (f.type === "formula") {
    return <div className="flex h-8 items-center rounded-md border bg-muted/40 px-2 text-sm">{formatValue({ ...f, type: "number" }, computeFormula(f.formula, lineVars(line))) || "—"}</div>;
  }
  if (f.type === "select") return <CellSelect field={f} label={label} value={String(v ?? "")} onChange={onChange} />;
  if (f.type === "boolean") {
    return <input type="checkbox" aria-label={label} className="mt-2 size-4" checked={v === true} onChange={(e) => onChange(e.target.checked)} />;
  }
  return (
    <Input
      aria-label={label}
      className="h-8"
      type={f.type === "date" ? "date" : "text"}
      inputMode={NUMERIC.includes(f.type) ? "decimal" : undefined}
      value={String(v ?? "")}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** Ô chọn trong bảng hàng hóa, kèm nút + thêm lựa chọn mới */
function CellSelect({ field: f, label, value, onChange }: { field: FieldDef; label: string; value: string; onChange: (v: unknown) => void }) {
  const { options, canAdd } = useFieldOptions(f);
  return (
    <div className="flex gap-1">
      <NativeSelect aria-label={label} className="h-8" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
        {value && !options.some((o) => o.value === value) ? <option value={value}>{value}</option> : null}
      </NativeSelect>
      {canAdd ? <AddOptionButton field={f} className="size-8 shrink-0" onAdded={(o) => onChange(o.value)} /> : null}
    </div>
  );
}
