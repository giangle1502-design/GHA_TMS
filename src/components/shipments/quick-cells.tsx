"use client";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, ChevronDown, Loader2, Plus, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { ENTITIES } from "@/lib/entities/definitions";
import { DELIVERY_PREFER } from "@/components/entities/reference-select";
import { invalidateRefs, loadMeta, useRefSearch } from "@/components/entities/ref-store";
import { EntityFormDialog } from "@/components/entities/entity-form-dialog";
import { useRefItemActions } from "@/components/entities/ref-item-actions";
import { AddOptionButton, useFieldOptions } from "@/components/entities/add-option";
import { quickEditShipment, setDeliveryCode, type QuickEditInput } from "@/app/(app)/dieu-phoi/actions";
import { updateShipmentCustom, updateShipmentField } from "@/app/(app)/chuyen-xe/actions";
import { formatValue, parseNumberVN } from "@/lib/entities/record";
import type { FieldDef } from "@/lib/entities/types";
import type { ShipmentListRow } from "@/lib/shipments";
import { deliveryPlaceOf } from "@/lib/entities/delivery-code-actions";
import type { RefOption } from "@/lib/entities/ref-list";
import { cn } from "@/lib/utils";

/*
 * Ô sửa nhanh trên bảng Quản lý chuyến: bấm vào ô để sửa, không phải mở chi tiết chuyến.
 * Lưu xong tải lại dữ liệu bảng (router.refresh) để các cột tính toán (cước, doanh thu…) cập nhật theo.
 */

const cellBtn =
  "flex h-7 w-full min-w-0 items-center gap-1 rounded border border-dashed border-transparent px-1 text-left hover:border-muted-foreground/50 hover:bg-background disabled:opacity-60";
const empty = <span className="text-xs text-muted-foreground">…</span>;

/** Lưu một ô của chuyến qua quickEditShipment, báo kết quả và tải lại bảng */
export function useQuickSave(r: ShipmentListRow, label: string) {
  const router = useRouter();
  const [pending, start] = useTransition();
  function save(input: Omit<QuickEditInput, "shipmentId" | "version">) {
    start(async () => {
      const res = await quickEditShipment({ ...input, shipmentId: r.id, version: r.version } as QuickEditInput);
      if (!res.ok) return void toast.error(`${r.shipment_code}: ${res.error}`);
      const note = res.data?.note;
      if (note) toast.warning(`${r.shipment_code}: đã lưu ${label.toLowerCase()}. ${note}`, { duration: 10000 });
      else toast.success(`${r.shipment_code}: đã lưu ${label.toLowerCase()}.`);
      router.refresh();
    });
  }
  return { pending, save };
}

/** Ô chọn từ danh mục (địa điểm, loại xe, tài xế…): bấm để mở ô tìm, chọn là lưu */
export function RefPickCell({
  refKey,
  value,
  display,
  editable,
  allowClear = false,
  pending,
  onPick,
  title,
  hint,
  prefer,
  quickDefaults,
  where,
  firstOption,
  startOpen = false,
  triggerClassName,
}: {
  refKey: string;
  value: string | null | undefined;
  display: ReactNode;
  editable: boolean;
  allowClear?: boolean;
  pending?: boolean;
  onPick: (id: string, label: string) => void;
  title: string;
  /** Ghi chú cuối danh sách chọn */
  hint?: string;
  /** Đưa các dòng có cột = giá trị lên đầu (VD điểm giao của khách hàng của chuyến) */
  prefer?: { col: string; value: string; label: string; otherLabel: string };
  /** Giá trị điền sẵn khi bấm Thêm mới */
  quickDefaults?: Record<string, unknown>;
  /** Chỉ hiện dòng có cột = giá trị */
  where?: Record<string, string>;
  /** Lựa chọn cố định đứng đầu, không sửa / xóa tại đây (VD "Tại địa điểm") */
  firstOption?: RefOption;
  /** Mở sẵn danh sách khi vừa hiện */
  startOpen?: boolean;
  /** Nút dạng chữ nằm trong câu (thay cho nút chiếm hết ô) */
  triggerClassName?: string;
}) {
  const [open, setOpen] = useState(startOpen);
  const [q, setQ] = useState("");
  const { options, setOptions, loading, search } = useRefSearch({ refKey, value, where, prefer });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Nút "+ Thêm mới" (quy tắc của LE: ô chọn nào cũng thêm mới được tại chỗ)
  const entity = ENTITIES[refKey];
  const [meta, setMeta] = useState<Awaited<ReturnType<typeof loadMeta>>>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickName, setQuickName] = useState("");
  const router = useRouter();
  // Nút Sửa / Xóa cạnh từng mục (quy tắc của LE: mục tạo sai sửa/xóa ngay tại chỗ)
  const itemActs = useRefItemActions({
    refKey,
    meta,
    beforeOpen: () => setOpen(false),
    onEdited: (id, newLabel) => {
      invalidateRefs(refKey);
      setOptions((xs) => xs.map((o) => (o.value === id ? { ...o, label: newLabel } : o)));
      // Mục đang chọn đổi tên: tải lại bảng để hiện tên mới
      if (id === (value ?? "")) router.refresh();
    },
    onRemoved: (id) => {
      invalidateRefs(refKey);
      setOptions((xs) => xs.filter((o) => o.value !== id));
      if (id === (value ?? "") && allowClear) onPick("", "");
    },
  });
  const onStart = useRef(startOpen ? () => (search("", true), loadMeta(refKey).then(setMeta)) : null);
  useEffect(() => {
    onStart.current?.();
    onStart.current = null;
  }, []);
  if (!editable) return <div className="truncate">{display}</div>;
  const canQuick = Boolean(entity?.quickFields && meta?.access.create);

  function pick(id: string, label: string) {
    setOpen(false);
    if (id === (value ?? "")) return;
    onPick(id, label);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          search(q, true);
          if (entity && !meta) loadMeta(refKey).then(setMeta);
        }
      }}
    >
      <PopoverTrigger asChild>
        <button type="button" disabled={pending} title={title} className={triggerClassName ?? cn(cellBtn, "group/ref")}>
          {triggerClassName ? display : pending ? <Loader2 className="size-3.5 animate-spin" /> : <span className="min-w-0 flex-1 truncate">{display || empty}</span>}
          {triggerClassName ? null : <ChevronDown className="size-3 shrink-0 opacity-0 group-hover/ref:opacity-60" />}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className={cn("w-72 p-0", firstOption && "w-96 max-w-[calc(100vw-1rem)]")}>
        <div className="border-b p-2">
          <Input autoFocus placeholder="Gõ để tìm…" value={q} onChange={(e) => {
            const t = e.target.value;
            setQ(t);
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => search(t), 150);
          }} className="h-8" />
        </div>
        <ul className="max-h-64 overflow-y-auto p-1 text-sm" role="listbox" aria-label={title}>
          {loading && options.length === 0 ? (
            <li className="flex items-center gap-2 px-2 py-2 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Đang tìm…
            </li>
          ) : null}
          {firstOption ? (
            <li>
              <button type="button" role="option" aria-selected={firstOption.value === value} onClick={() => pick(firstOption.value, firstOption.label)} title={firstOption.label} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-accent">
                <Check className={cn("size-4 shrink-0", firstOption.value === value ? "opacity-100" : "opacity-0")} />
                <span className="truncate">{firstOption.label}</span>
              </button>
            </li>
          ) : null}
          {!loading && options.length === 0 ? (
            <li className="px-2 py-2 text-muted-foreground">
              {q.trim() ? `Không có “${q.trim()}”.` : "Danh mục đang trống."}
              {canQuick ? " Bấm “Thêm mới” bên dưới để tạo ngay." : ""}
            </li>
          ) : null}
          {options.filter((o) => o.value !== firstOption?.value).map((o, i) => (
            <li key={o.value}>
              {o.group && o.group !== options[i - 1]?.group ? (
                <div className={cn("px-2 pt-1.5 pb-1 text-xs font-semibold text-muted-foreground uppercase", i > 0 && "mt-1 border-t")}>{o.group}</div>
              ) : null}
              <div className="group/opt flex items-center rounded hover:bg-accent">
                <button type="button" role="option" aria-selected={o.value === value} onClick={() => pick(o.value, o.label)} title={o.label} className="flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-1.5 text-left">
                  <Check className={cn("size-4 shrink-0", o.value === value ? "opacity-100" : "opacity-0")} />
                  {o.code ? <span className="shrink-0 rounded border border-primary/40 bg-primary/5 px-1.5 text-xs font-semibold text-primary">{o.code}</span> : null}
                  <span className="truncate">{o.label}</span>
                </button>
                {itemActs.itemButtons(o)}
              </div>
            </li>
          ))}
        </ul>
        {allowClear && value ? (
          <div className="border-t p-1">
            <button type="button" onClick={() => pick("", "")} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-accent">
              <X className="size-4" /> Bỏ chọn
            </button>
          </div>
        ) : null}
        {canQuick ? (
          <div className="border-t p-1">
            <button
              type="button"
              onClick={() => {
                setQuickName(q.trim());
                setOpen(false);
                setQuickOpen(true);
              }}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm text-primary hover:bg-accent"
            >
              <Plus className="size-4" /> {q.trim() ? `Thêm mới “${q.trim()}”` : `Thêm ${entity.singular} mới`}
            </button>
          </div>
        ) : null}
        {hint ? <p className="border-t px-2 py-1.5 text-xs text-muted-foreground">{hint}</p> : null}
      </PopoverContent>
      {canQuick && meta ? (
        <EntityFormDialog
          entityKey={refKey}
          customRows={meta.customRows}
          open={quickOpen}
          onOpenChange={setQuickOpen}
          canAddField={meta.access.configureFields}
          quick
          initialValues={
            quickName || quickDefaults
              ? { ...(quickDefaults ?? {}), ...(quickName ? { [entity.quickFields?.[0] ?? entity.labelCols[0]]: quickName } : {}) }
              : undefined
          }
          onSaved={(res) => {
            invalidateRefs(refKey);
            pick(res.id, res.label);
          }}
        />
      ) : null}
      {itemActs.dialogs}
    </Popover>
  );
}

/** Ô ngày (YYYY-MM-DD): bấm để chọn ngày, đổi là lưu */
export function DateCell({
  value,
  display,
  editable,
  pending,
  allowEmpty = false,
  onSave,
  title,
}: {
  value: string;
  display: ReactNode;
  editable: boolean;
  pending?: boolean;
  allowEmpty?: boolean;
  onSave: (ymd: string) => void;
  title: string;
}) {
  const [editing, setEditing] = useState(false);
  if (!editable) return <div className="truncate">{display}</div>;
  if (editing)
    return (
      <input
        type="date"
        autoFocus
        aria-label={title}
        defaultValue={value}
        className="h-7 w-full min-w-0 rounded border border-ring bg-background px-1 text-sm outline-none"
        onKeyDown={(e) => {
          if (e.key === "Escape") setEditing(false);
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          setEditing(false);
          const v = e.currentTarget.value;
          if (v === value || (!v && !allowEmpty)) return;
          onSave(v);
        }}
      />
    );
  return (
    <button type="button" disabled={pending} title={title} className={cellBtn} onClick={() => setEditing(true)}>
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : <span className="truncate">{display || empty}</span>}
    </button>
  );
}

/** Ô lựa chọn (danh sách cố định) */
export function SelectCell({
  value,
  options,
  display,
  editable,
  pending,
  onSave,
  title,
  allowEmpty = false,
}: {
  value: string;
  options: { value: string; label: string }[];
  display: ReactNode;
  editable: boolean;
  pending?: boolean;
  onSave: (v: string) => void;
  title: string;
  allowEmpty?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  if (!editable) return <div className="truncate">{display}</div>;
  if (editing)
    return (
      <select
        autoFocus
        aria-label={title}
        defaultValue={value}
        className="h-7 w-full min-w-0 rounded border border-ring bg-background px-1 text-sm outline-none"
        onChange={(e) => {
          setEditing(false);
          if (e.target.value !== value) onSave(e.target.value);
        }}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => e.key === "Escape" && setEditing(false)}
      >
        {allowEmpty || !value ? <option value="">—</option> : null}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  return (
    <button type="button" disabled={pending} title={title} className={cellBtn} onClick={() => setEditing(true)}>
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : <span className="truncate">{display || empty}</span>}
    </button>
  );
}

/** Kiểu trường bổ sung sửa được ngay trên bảng */
const CUSTOM_INLINE = ["text", "textarea", "email", "phone", "url", "number", "currency", "percent", "date", "select", "boolean", "reference"];

/** Ô trường bổ sung (cột người dùng tự thêm) của chuyến */
export function CustomFieldCell({ r, def, display, editable }: { r: ShipmentListRow; def: FieldDef; display: ReactNode; editable: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState(false);
  const cur = r.custom_fields?.[def.key];
  const can = editable && r.status !== "cancelled" && !def.readOnly && CUSTOM_INLINE.includes(def.type);
  if (!can) return <div className="truncate">{display}</div>;

  function save(v: unknown) {
    start(async () => {
      // Gửi kèm các trường bổ sung đang có để không bị báo thiếu trường bắt buộc khác
      const res = await updateShipmentCustom(r.id, { ...(r.custom_fields ?? {}), [def.key]: v }, r.version);
      if (!res.ok) return void toast.error(`${r.shipment_code}: ${res.error}`);
      toast.success(`${r.shipment_code}: đã lưu ${def.label.toLowerCase()}.`);
      router.refresh();
    });
  }
  const title = `Bấm để sửa ${def.label.toLowerCase()} chuyến ${r.shipment_code}`;

  if (def.type === "reference" && def.ref)
    return <RefPickCell refKey={def.ref} value={typeof cur === "string" ? cur : ""} display={display} editable allowClear={!def.required} pending={pending} title={title} onPick={(id) => save(id || null)} />;
  if (def.type === "select") return <CustomSelectCell def={def} cur={cur} display={display} pending={pending} title={title} onSave={(v) => save(v || null)} />;
  if (def.type === "boolean")
    return (
      <label className="flex h-7 items-center gap-1.5" title={title}>
        <input type="checkbox" className="size-4" disabled={pending} checked={cur === true} onChange={(e) => save(e.target.checked)} />
        {pending ? <Loader2 className="size-3.5 animate-spin" /> : null}
      </label>
    );
  if (def.type === "date")
    return <DateCell value={typeof cur === "string" ? cur.slice(0, 10) : ""} display={display} editable pending={pending} allowEmpty={!def.required} title={title} onSave={(v) => save(v || null)} />;

  const numeric = ["number", "currency", "percent"].includes(def.type);
  if (editing)
    return (
      <input
        autoFocus
        aria-label={title}
        defaultValue={cur === null || cur === undefined ? "" : numeric ? formatValue(def, cur).replace(/%$/, "") : String(cur)}
        inputMode={numeric ? "decimal" : undefined}
        maxLength={def.maxLength ?? 1000}
        className={cn("h-7 w-full min-w-0 rounded border border-ring bg-background px-1.5 text-sm outline-none", numeric && "text-right")}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key === "Escape") setEditing(false);
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          setEditing(false);
          const v = e.currentTarget.value.trim();
          const before = cur === null || cur === undefined ? "" : numeric ? formatValue(def, cur).replace(/%$/, "") : String(cur);
          if (v === before.trim()) return;
          save(v === "" ? null : v);
        }}
      />
    );
  return (
    <button type="button" disabled={pending} title={title} className={cn(cellBtn, numeric && "justify-end")} onClick={() => setEditing(true)}>
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : <span className="truncate">{display || empty}</span>}
    </button>
  );
}

const ymdVN = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }) : "");

/** Ngày nhận / Ngày giao dự kiến của chuyến */
export function ShipmentDateCell({ r, field, display, editable }: { r: ShipmentListRow; field: "pickup_at" | "expected_delivery_at"; display: ReactNode; editable: boolean }) {
  const label = field === "pickup_at" ? "Ngày nhận" : "Ngày giao dự kiến";
  const { pending, save } = useQuickSave(r, label);
  return (
    <DateCell
      value={ymdVN(r[field])}
      display={display}
      editable={editable && r.status !== "cancelled"}
      pending={pending}
      allowEmpty={field === "expected_delivery_at"}
      title={`Bấm để sửa ${label.toLowerCase()} chuyến ${r.shipment_code}`}
      onSave={(v) => save({ field, value: v } as Omit<QuickEditInput, "shipmentId" | "version">)}
    />
  );
}

type RefField = "pickup_location_id" | "delivery_location_id" | "empty_return_location_id" | "offroute_return_location_id" | "vehicle_type_id" | "driver_id";
const REF_META: Record<RefField, { refKey: string; label: string; clear: boolean; hint?: string }> = {
  pickup_location_id: { refKey: "locations", label: "Điểm nhận", clear: false, hint: "Đổi điểm nhận: hệ thống tìm lại bảng giá theo tuyến mới." },
  delivery_location_id: { refKey: "delivery_places", label: "Điểm giao", clear: false, hint: "Đổi điểm giao: hệ thống tìm lại bảng giá theo tuyến mới." },
  empty_return_location_id: { refKey: "locations_depot", label: "Điểm hạ rỗng", clear: true },
  offroute_return_location_id: { refKey: "locations_depot", label: "Hạ rỗng trái tuyến", clear: true },
  vehicle_type_id: { refKey: "vehicle_types", label: "Loại xe", clear: true, hint: "Đổi loại xe: hệ thống tìm lại bảng giá." },
  driver_id: { refKey: "drivers_internal", label: "Tài xế", clear: false, hint: "Chỉ tài xế công ty, giữ xe đang gắn. Tài xế 3PL: bấm Đổi ở Điều phối." },
};
const ASSIGNABLE = ["draft", "assigned", "accepted"];

/** Điểm nhận / giao / hạ rỗng, loại xe, tài xế của chuyến: chọn trong danh mục */
export function ShipmentRefCell({ r, field, display, editable }: { r: ShipmentListRow; field: RefField; display: ReactNode; editable: boolean }) {
  const m = REF_META[field];
  const { pending, save } = useQuickSave(r, m.label);
  const ok = editable && r.status !== "cancelled" && (field !== "driver_id" || ASSIGNABLE.includes(r.status));
  return (
    <RefPickCell
      refKey={m.refKey}
      value={(r[field] as string | null | undefined) ?? ""}
      display={display}
      editable={ok}
      allowClear={m.clear}
      pending={pending}
      hint={m.hint}
      prefer={field === "delivery_location_id" && r.customer_id ? { ...DELIVERY_PREFER, value: r.customer_id } : undefined}
      quickDefaults={field === "delivery_location_id" && r.customer_id ? { customer_id: r.customer_id } : undefined}
      title={`Bấm để đổi ${m.label.toLowerCase()} chuyến ${r.shipment_code}`}
      onPick={(id) => save({ field, value: id } as Omit<QuickEditInput, "shipmentId" | "version">)}
    />
  );
}

const legBtn = "inline rounded border-b border-dashed border-primary/50 text-left hover:border-primary hover:bg-background hover:text-primary disabled:opacity-60";

/**
 * Phần Điểm giao trong ô Tuyến đường: bấm để chọn mã giao hàng của địa điểm đó, hoặc "Tại địa điểm" (GHA 9072).
 * Chỉ đổi nơi giao trong cùng địa điểm nên giữ nguyên giá. Xe ghép nhiều đơn giao cùng chỗ: đổi cho cả nhóm.
 */
export function DeliveryCodeCell({ ids, locationId, name, code, onSaved }: { ids: string[]; locationId: string; name: string; /** Mã chuyến, để báo kết quả */ code: string; onSaved?: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [info, setInfo] = useState<{ id: string; base: string; site: string | null } | null>(null);
  const title = `Bấm để chọn điểm giao / mã giao hàng chuyến ${code}`;
  const display = (
    <>
      {name}
      {pending ? <Loader2 className="ml-0.5 inline size-3 animate-spin" /> : <ChevronDown className="ml-0.5 inline size-3 text-primary" />}
    </>
  );
  const cur = info?.id === locationId ? info : null;
  if (!cur)
    return (
      <button
        type="button"
        disabled={pending}
        title={title}
        className={legBtn}
        onClick={() =>
          start(async () => {
            const res = await deliveryPlaceOf(locationId);
            if (!res.ok || !res.data) return void toast.error(res.ok ? "Không tìm thấy điểm giao." : res.error);
            setInfo({ id: locationId, base: res.data.base, site: res.data.site });
          })
        }
      >
        {display}
      </button>
    );
  return (
    <RefPickCell
      key={locationId}
      refKey="delivery_codes"
      value={locationId}
      display={display}
      editable
      startOpen
      triggerClassName={legBtn}
      pending={pending}
      where={{ parent_location_id: cur.base }}
      quickDefaults={{ parent_location_id: cur.base }}
      firstOption={cur.site !== null ? { value: cur.base, label: cur.site ? `Tại địa điểm – ${cur.site}` : "Tại địa điểm" } : undefined}
      hint="Chỉ gồm các điểm giao của địa điểm này. Đổi sang địa điểm khác: sửa ở cột Điểm giao, hoặc bấm bút chì cạnh tuyến ở Quản lý chuyến xe."
      title={title}
      onPick={(id) =>
        start(async () => {
          const res = await setDeliveryCode({ shipmentIds: ids, locationId: id });
          if (!res.ok) return void toast.error(`${code}: ${res.error}`);
          toast.success(`${code}: đã đổi điểm giao.`);
          if (onSaved) onSaved();
          else router.refresh();
        })
      }
    />
  );
}

/** Tuyến đường một dòng, phần Điểm giao bấm được để chọn mã giao hàng */
export function RouteWithDelivery({ route, name, ...cell }: { route: string } & Parameters<typeof DeliveryCodeCell>[0]) {
  const i = name ? route.indexOf(`→ ${name}`) : -1;
  if (i < 0) return route;
  return (
    <>
      {route.slice(0, i + 2)}
      <DeliveryCodeCell name={name} {...cell} />
      {route.slice(i + 2 + name.length)}
    </>
  );
}

/** Đơn vị tính giá (Chuyến / Km / Tấn) */
export function PricingUnitCell({ r, display, editable, options }: { r: ShipmentListRow; display: ReactNode; editable: boolean; options: { value: string; label: string }[] }) {
  const { pending, save } = useQuickSave(r, "ĐVT");
  return (
    <SelectCell
      value={r.pricing_unit}
      options={options}
      display={display}
      editable={editable && r.status !== "cancelled"}
      pending={pending}
      title={`Bấm để đổi đơn vị tính giá chuyến ${r.shipment_code}`}
      onSave={(v) => save({ field: "pricing_unit", value: v as "trip" | "km" | "ton" })}
    />
  );
}

/**
 * Ô gõ trực tiếp Đơn giá / % hỗ trợ dầu / Ghi chú của chuyến (bảng Điều phối): bấm vào ô, gõ, Enter hoặc bấm ra ngoài để lưu, Esc để thôi.
 * Số nhập kiểu Việt Nam (3,500,000 hoặc 3500000). Lưu xong trả dòng mới cho bảng và tải lại dữ liệu.
 */
export function ShipmentInputCell({
  r,
  field,
  label,
  display,
  editable,
  onSaved,
  className,
}: {
  r: ShipmentListRow;
  field: "unit_price" | "fuel_support_rate" | "notes" | "quantity" | "trip_order";
  label: string;
  display: ReactNode;
  editable: boolean;
  onSaved?: (row: ShipmentListRow) => void;
  className?: string;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();
  const isText = field === "notes";
  const raw = r[field] as number | string | null | undefined;
  const can = editable && r.status !== "cancelled";
  if (!can) return <div className={cn("truncate", className)}>{display}</div>;
  const initial = raw === null || raw === undefined || raw === "" ? "" : isText ? String(raw) : formatNumberPlain(Number(raw));

  function commit(text: string) {
    setEditing(false);
    const v = text.trim();
    if (v === initial.trim()) return;
    let value: number | string | null;
    if (isText) value = v || null;
    else if (!v) {
      if (field !== "fuel_support_rate" && field !== "trip_order") return void toast.error(`${r.shipment_code}: ${label} không được để trống.`);
      value = null;
    } else {
      const n = parseNumberVN(v, field === "unit_price");
      if (n === null || Number.isNaN(n)) return void toast.error(`${r.shipment_code}: ${label} phải là số.`);
      value = n;
    }
    start(async () => {
      const res = await updateShipmentField(r.id, field, value, r.version);
      if (!res.ok || !res.data) return void toast.error(`${r.shipment_code}: ${res.ok ? "Không lưu được" : res.error}`);
      onSaved?.(res.data);
      toast.success(`${r.shipment_code}: đã lưu ${label.toLowerCase()}.`);
      router.refresh();
    });
  }

  const title = `Bấm để gõ ${label.toLowerCase()} chuyến ${r.shipment_code}`;
  if (editing)
    return (
      <input
        autoFocus
        aria-label={title}
        defaultValue={initial}
        inputMode={isText ? undefined : "decimal"}
        maxLength={isText ? 1000 : 20}
        className={cn("h-7 w-full min-w-0 rounded border border-ring bg-background px-1.5 text-sm outline-none", !isText && "text-right tabular-nums")}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key === "Escape") setEditing(false);
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        onBlur={(e) => commit(e.currentTarget.value)}
      />
    );
  return (
    <button type="button" disabled={pending} title={title} className={cn(cellBtn, !isText && "justify-end", className)} onClick={() => setEditing(true)}>
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : <span className="truncate">{display || empty}</span>}
    </button>
  );
}

/** Số không dấu phân cách để sửa (3500000, 8.5) */
function formatNumberPlain(n: number) {
  return Number.isFinite(n) ? String(n) : "";
}

/** Ô trường bổ sung kiểu Lựa chọn: chọn trong danh sách, nút + thêm lựa chọn mới rồi chọn luôn */
function CustomSelectCell({ def, cur, display, pending, title, onSave }: { def: FieldDef; cur: unknown; display: ReactNode; pending: boolean; title: string; onSave: (v: string) => void }) {
  const { options, canAdd } = useFieldOptions(def);
  return (
    <div className="flex items-center gap-0.5">
      <div className="min-w-0 flex-1">
        <SelectCell value={typeof cur === "string" ? cur : ""} options={options} display={display} editable pending={pending} title={title} allowEmpty={!def.required} onSave={onSave} />
      </div>
      {canAdd ? <AddOptionButton field={def} className="size-6 shrink-0" onAdded={(o) => onSave(o.value)} /> : null}
    </div>
  );
}
