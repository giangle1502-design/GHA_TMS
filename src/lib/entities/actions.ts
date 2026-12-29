"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { ActionError, requirePermission, runAction, type ActionResult } from "@/lib/auth/action";
import { ENTITIES } from "./definitions";
import { entityAccess } from "./access";
import { missingColumn } from "@/lib/supabase/missing-column";
import { effectiveFields, isUuid, rowLabel, splitCustom, validateRecord } from "./record";
import { loadCustomFields, loadRecord, sanitizeSearch, visibleCustomRows } from "./server";
import { assertActiveRefs } from "./active-check";
import { REF_LIST_MAX, REF_LISTS, refListColumns, type RefList, type RefOption } from "./ref-list";
import type { EntityDef, TableViewConfig } from "./types";

function entityOr404(key: string): EntityDef {
  const e = ENTITIES[key];
  if (!e) throw new ActionError("Danh mục không tồn tại.");
  return e;
}

async function context(entityKey: string) {
  const entity = entityOr404(entityKey);
  const me = await requirePermission();
  const access = entityAccess(entity, me.permissions);
  const supabase = await createClient();
  return { entity, me, access, supabase };
}

export type SaveInput = {
  id?: string | null;
  parentId?: string | null;
  values: Record<string, unknown>;
  /** updated_at lúc mở biểu mẫu, để phát hiện người khác đã sửa */
  expectedUpdatedAt?: string | null;
  /** Tạo nhanh từ nút "+" */
  quick?: boolean;
  /** Đường dẫn cần làm mới */
  revalidate?: string;
};

export async function saveRecord(entityKey: string, input: SaveInput): Promise<ActionResult<{ id: string; label: string }>> {
  return runAction(async () => {
    const { entity, me, access, supabase } = await context(entityKey);
    const isUpdate = Boolean(input.id) || Boolean(entity.singleton && input.parentId);
    if (isUpdate ? !access.update : !access.create) throw new ActionError("Bạn không có quyền thực hiện thao tác này.");
    if (input.id && !isUuid(input.id)) throw new ActionError("Mã bản ghi không hợp lệ.");
    if (entity.parentKey && !isUuid(input.parentId)) throw new ActionError("Thiếu bản ghi cha.");

    const customRows = visibleCustomRows(await loadCustomFields(supabase, entity.customModule), me.permissions);
    const allFields = effectiveFields(entity, customRows, me.permissions);
    let fields = allFields;
    let raw = input.values ?? {};
    if (input.quick && !input.id) {
      // Tạo nhanh: chỉ nhận các trường tạo nhanh + trường bắt buộc; còn lại lấy giá trị mặc định
      const quick = new Set(entity.quickFields ?? []);
      fields = allFields.filter((f) => quick.has(f.key) || (f.required && f.defaultValue === undefined) || f.defaultValue !== undefined);
      raw = Object.fromEntries(fields.map((f) => [f.key, quick.has(f.key) || f.defaultValue === undefined ? raw[f.key] : f.defaultValue]));
    }
    const { data, errors } = validateRecord(fields, raw);
    const firstError = Object.values(errors)[0];
    if (firstError) throw new ActionError(firstError);
    const { columns, custom } = splitCustom(fields, data);
    const pk = entity.pk ?? "id";

    // Không cho chọn mới bản ghi đã ngừng hoạt động (VD khách hàng ngừng hoạt động); giá trị cũ giữ nguyên thì vẫn lưu được
    const refFields = fields.filter((f) => f.type === "reference" && f.ref && ENTITIES[f.ref]?.activeFilter && data[f.key]);
    if (refFields.length) {
      let prev: Record<string, unknown> = {};
      if (input.id) {
        const { data: cur, error } = await supabase.from(entity.table).select("*").eq(pk, input.id).maybeSingle();
        if (error) throw error;
        prev = (cur as Record<string, unknown> | null) ?? {};
      }
      const prevCustom = (prev.custom_fields ?? {}) as Record<string, unknown>;
      await assertActiveRefs(
        supabase,
        refFields.map((f) => ({ ref: f.ref!, id: String(data[f.key]), previous: (f.custom ? prevCustom[f.key] : prev[f.key]) as string | null, label: f.label })),
      );
    }
    if (entity.autoCode && "code" in columns && !columns.code) columns.code = "";

    const payload: Record<string, unknown> = { ...columns, ...(entity.writeFixed ?? {}), ...(entity.fixed ?? {}) };
    if (entity.parentKey) payload[entity.parentKey] = input.parentId;

    if (entity.customModule) {
      // Gộp với custom_fields hiện có để không làm mất trường người dùng không được xem/sửa
      let existing: Record<string, unknown> = {};
      if (input.id) {
        const { data: cur, error } = await supabase.from(entity.table).select("custom_fields").eq(pk, input.id).maybeSingle();
        if (error) throw error;
        existing = (cur?.custom_fields as Record<string, unknown>) ?? {};
      }
      const editable = new Set(allFields.filter((f) => f.custom && !f.readOnly).map((f) => f.key));
      const merged = { ...existing };
      for (const [k, v] of Object.entries(custom)) if (editable.has(k)) merged[k] = v;
      payload.custom_fields = merged;
    }

    // CSDL chưa chạy SQL thêm cột mới mà ô đó để trống: bỏ cột ra để vẫn lưu được như cũ
    for (const c of entity.optionalSearch ?? []) {
      if (!(c in payload) || payload[c] !== null) continue;
      const { error } = await supabase.from(entity.table).select(c).limit(1);
      if (missingColumn(error, c)) delete payload[c];
    }

    let saved: Record<string, unknown> | null = null;
    if (entity.singleton) {
      // Bản ghi đơn theo cha (khóa chính = khóa cha): upsert
      const { data: row, error } = await supabase.from(entity.table).upsert(payload, { onConflict: pk }).select("*").single();
      if (error) throw error;
      saved = row;
    } else if (input.id) {
      let q = supabase.from(entity.table).update(payload).eq(pk, input.id);
      for (const [k, v] of Object.entries(entity.fixed ?? {})) q = q.eq(k, v);
      if (input.expectedUpdatedAt) q = q.eq("updated_at", input.expectedUpdatedAt);
      const { data: rows, error } = await q.select("*");
      if (error) throw error;
      if (!rows?.length) {
        const { data: still } = await supabase.from(entity.table).select(pk).eq(pk, input.id).maybeSingle();
        if (still && input.expectedUpdatedAt) {
          throw new ActionError("Bản ghi vừa được người khác sửa. Vui lòng đóng biểu mẫu, tải lại trang và nhập lại.");
        }
        throw new ActionError("Không tìm thấy bản ghi hoặc bạn không có quyền sửa.");
      }
      saved = rows[0];
    } else {
      const { data: row, error } = await supabase.from(entity.table).insert(payload).select("*").single();
      if (error) throw error;
      saved = row;
    }
    if (input.revalidate) revalidatePath(input.revalidate);
    return { id: String(saved?.[pk] ?? ""), label: rowLabel(entity, saved ?? {}) };
  }, input.id || ENTITIES[entityKey]?.singleton ? "Đã lưu thay đổi." : `Đã thêm ${ENTITIES[entityKey]?.singular ?? "bản ghi"}.`);
}

export async function deleteRecord(entityKey: string, id: string, revalidate?: string): Promise<ActionResult> {
  return runAction(async () => {
    const { entity, access, supabase } = await context(entityKey);
    if (!isUuid(id)) throw new ActionError("Mã bản ghi không hợp lệ.");
    const pk = entity.pk ?? "id";
    let clear = entity.clearOnDelete;
    if (clear?.unless) {
      const { data: cur, error } = await supabase.from(entity.table).select(clear.unless).eq(pk, id).maybeSingle();
      if (error) throw error;
      if (!cur) throw new ActionError("Không tìm thấy bản ghi hoặc bạn không có quyền xóa.");
      if ((cur as unknown as Record<string, unknown>)[clear.unless]) clear = undefined;
    }
    if (clear ? !access.update : !access.delete) throw new ActionError("Bạn không có quyền xóa.");
    if (clear) {
      const { data, error } = await supabase.from(entity.table).update({ [clear.col]: null }).eq(pk, id).select(pk);
      if (error) throw error;
      if (!data?.length) throw new ActionError("Không tìm thấy bản ghi hoặc bạn không có quyền sửa.");
      if (revalidate) revalidatePath(revalidate);
      return;
    }
    let q = supabase.from(entity.table).delete().eq(pk, id);
    for (const [k, v] of Object.entries(entity.fixed ?? {})) q = q.eq(k, v);
    const { data, error } = await q.select(pk);
    if (error) {
      if (error.code === "23503") {
        throw new ActionError(entity.archiveHint ?? "Bản ghi đang được sử dụng ở nơi khác nên không xóa được; hãy chuyển sang ngừng sử dụng.");
      }
      throw error;
    }
    if (!data?.length) throw new ActionError("Không tìm thấy bản ghi hoặc bạn không có quyền xóa.");
    if (revalidate) revalidatePath(revalidate);
  }, "Đã xóa.");
}

export type { RefOption };

/** Điều kiện cố định của ô chọn: lọc theo where, chỉ mục đang dùng, xe nội bộ / 3PL... (dùng chung cho tìm kiếm và danh sách lưu tạm) */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyRefScope(query: any, entity: EntityDef, where: Record<string, string>) {
  let q = query;
  for (const [k, v] of Object.entries(where ?? {})) {
    const f = entity.fields.find((x) => x.key === k && !x.custom && (x.type === "reference" || x.type === "select"));
    if (!f || typeof v !== "string" || !v) continue;
    if (f.type === "reference" && !isUuid(v)) continue;
    q = q.eq(k, v);
  }
  for (const [k, v] of Object.entries(entity.fixed ?? {})) q = q.eq(k, v);
  for (const [k, v] of Object.entries(entity.refExclude ?? {})) q = q.neq(k, v);
  for (const c of entity.refNull ?? []) q = q.is(c, null);
  if (entity.activeFilter) q = q.eq(entity.activeFilter.col, entity.activeFilter.value);
  return q;
}

/**
 * Danh sách đầy đủ của một danh mục ít đổi để lưu tạm trên trình duyệt (qua RLS của người dùng).
 * Trình duyệt gửi phiên bản đang giữ (số dòng + lần sửa cuối); chưa ai thêm / sửa / xóa thì chỉ trả về "same".
 */
export async function syncReferences(
  refKey: string,
  where: Record<string, string> = {},
  known: string | null = null,
): Promise<ActionResult<{ same: true } | { tooMany: true } | { list: RefList }>> {
  return runAction(async () => {
    const entity = entityOr404(refKey);
    if (!Object.hasOwn(REF_LISTS, refKey)) throw new ActionError("Danh mục này không lưu tạm.");
    const me = await requirePermission();
    const supabase = await createClient();
    const all = refListColumns(entity);
    // Cột mới thêm bằng SQL mà CSDL chưa có: bỏ khỏi câu đọc, để trống trong danh sách
    let cols = all;
    if (entity.optionalSearch?.length) {
      const probe = await supabase.from(entity.table).select(entity.optionalSearch.join(",")).limit(1);
      const opt = entity.optionalSearch;
      if (opt.some((c) => missingColumn(probe.error, c))) cols = all.filter((c) => !opt.includes(c));
    }
    const scoped = (sel: string, opts?: { count: "exact" }) => {
      const q = applyRefScope(supabase.from(entity.table).select(sel, opts), entity, where);
      return entity.refOr ? q.or(entity.refOr) : q;
    };
    const head = await scoped("updated_at", { count: "exact" }).order("updated_at", { ascending: false }).limit(1);
    if (head.error) throw head.error;
    const count: number = head.count ?? 0;
    const version = [me.id, cols.join(","), count, head.data?.[0]?.updated_at ?? ""].join("|");
    if (known === version) return { same: true as const };
    if (count > REF_LIST_MAX) return { tooMany: true as const };
    // Supabase trả tối đa 1,000 dòng mỗi lần: đọc các đoạn song song
    const parts = await Promise.all(
      Array.from({ length: Math.ceil(count / 1000) }, (_, i) =>
        scoped(cols.join(",")).order(entity.labelCols[0]).order("id").range(i * 1000, i * 1000 + 999),
      ),
    );
    const rows: (string | null)[][] = [];
    for (const p of parts) {
      if (p.error) throw p.error;
      for (const r of (p.data ?? []) as Record<string, unknown>[]) rows.push(all.map((c) => (r[c] === null || r[c] === undefined ? null : String(r[c]))));
    }
    return { list: { version, rows } };
  });
}

/** Tìm bản ghi để chọn trong ô tham chiếu (qua RLS của người dùng) */
export async function searchReferences(
  refKey: string,
  q: string,
  includeIds: string[] = [],
  /** Lọc thêm theo cột tham chiếu / lựa chọn của danh mục (ví dụ chỉ xe của một nhà xe 3PL) */
  where: Record<string, string> = {},
  /** Đưa các dòng có cột = giá trị lên đầu, gắn nhãn nhóm (VD điểm giao của khách hàng đang chọn); vẫn hiện các dòng khác */
  prefer?: { col: string; value: string; label: string; otherLabel: string },
): Promise<ActionResult<RefOption[]>> {
  return runAction(async () => {
    const entity = entityOr404(refKey);
    await requirePermission();
    const supabase = await createClient();
    const preferField =
      prefer && typeof prefer.value === "string" && isUuid(prefer.value)
        ? entity.fields.find((x) => x.key === prefer.col && !x.custom && x.type === "reference")
        : undefined;
    let optional = entity.optionalSearch ?? [];
    let cols = "";
    const build = () => {
      cols = [...new Set(["id", ...entity.labelCols, ...optional])].join(",");
      let query = applyRefScope(supabase.from(entity.table).select(cols), entity, where);
      const term = sanitizeSearch(q ?? "");
      const searchCols = [...(entity.search.length ? entity.search : entity.labelCols), ...optional];
      const termOr = term ? searchCols.map((c) => `${c}.ilike.*${term}*`).join(",") : "";
      if (entity.refOr && termOr) query = query.or(`and(or(${entity.refOr}),or(${termOr}))`);
      else if (entity.refOr) query = query.or(entity.refOr);
      else if (termOr) query = query.or(termOr);
      return query;
    };
    const run = () =>
      Promise.all([
        build().order(entity.labelCols[0]).limit(30),
        preferField && prefer ? build().eq(prefer.col, prefer.value).order(entity.labelCols[0]).limit(50) : null,
      ]);
    let [main, pref] = await run();
    if (optional.some((c) => missingColumn(main.error, c))) {
      // CSDL chưa chạy SQL thêm cột: tìm như cũ
      optional = [];
      [main, pref] = await run();
    }
    if (main.error) throw main.error;
    // Cột chưa có (chưa chạy SQL) thì bỏ qua phần ưu tiên, ô chọn vẫn chạy như cũ
    const preferRows = pref && !pref.error ? ((pref.data ?? []) as unknown as Record<string, unknown>[]) : [];
    const preferIds = new Set(preferRows.map((r) => String(r.id)));
    const rows = ((main.data ?? []) as unknown as Record<string, unknown>[]).filter((r) => !preferIds.has(String(r.id)));
    const ids = includeIds.filter(isUuid).filter((id) => !rows.some((r) => r.id === id) && !preferIds.has(id));
    if (ids.length) {
      const { data: extra } = await supabase.from(entity.table).select(cols).in("id", ids);
      rows.unshift(...((extra ?? []) as unknown as Record<string, unknown>[]));
    }
    const grouped = preferRows.length > 0 && prefer;
    const codeOf = (r: Record<string, unknown>) => (entity.optionalSearch && r.delivery_code ? { code: String(r.delivery_code) } : {});
    return [
      ...preferRows.map((r) => ({ value: String(r.id), label: rowLabel(entity, r), ...codeOf(r), ...(grouped ? { group: prefer.label } : {}) })),
      ...rows.map((r) => ({ value: String(r.id), label: rowLabel(entity, r), ...codeOf(r), ...(grouped ? { group: prefer.otherLabel } : {}) })),
    ];
  });
}

const TABLE_KEY_RE = /^[a-z][a-z0-9_.]*$/;

export async function saveTableView(tableKey: string, config: TableViewConfig): Promise<ActionResult> {
  return runAction(async () => {
    await requirePermission();
    if (!TABLE_KEY_RE.test(tableKey)) throw new ActionError("Bảng không hợp lệ.");
    const clean: TableViewConfig = {
      hidden: (config.hidden ?? []).filter((k) => typeof k === "string").slice(0, 200),
      order: (config.order ?? []).filter((k) => typeof k === "string").slice(0, 200),
      pinned: (config.pinned ?? []).filter((k) => typeof k === "string").slice(0, 10),
      widths: Object.fromEntries(
        Object.entries(config.widths ?? {})
          .filter(([, v]) => typeof v === "number" && v >= 40 && v <= 1000)
          .slice(0, 200),
      ),
      density: config.density === "compact" ? "compact" : "normal",
      rowHeight: typeof config.rowHeight === "number" && config.rowHeight >= 28 && config.rowHeight <= 200 ? Math.round(config.rowHeight) : null,
      pageSize: [20, 50, 100].includes(config.pageSize ?? 0) ? config.pageSize : 20,
      sort: (Array.isArray(config.sort) ? config.sort : [])
        .filter((x) => x && typeof x.id === "string")
        .slice(0, 3)
        .map((x) => ({ id: x.id, desc: Boolean(x.desc) })),
    };
    const supabase = await createClient();
    const { error } = await supabase.rpc("save_table_view", { p_table_key: tableKey, p_config: clean });
    if (error) throw error;
  }, "Đã lưu cấu hình bảng.");
}

export async function resetTableView(tableKey: string): Promise<ActionResult> {
  return runAction(async () => {
    const me = await requirePermission();
    if (!TABLE_KEY_RE.test(tableKey)) throw new ActionError("Bảng không hợp lệ.");
    const supabase = await createClient();
    const { error } = await supabase.from("table_view_preferences").delete().eq("table_key", tableKey).eq("scope", "user").eq("user_id", me.id);
    if (error) throw error;
  }, "Đã khôi phục cấu hình mặc định.");
}

/** Thông tin để dựng biểu mẫu ở trình duyệt: trường động được xem + quyền */
export async function getEntityMeta(entityKey: string) {
  return runAction(async () => {
    const { entity, me, access, supabase } = await context(entityKey);
    const customRows = access.view || access.create ? visibleCustomRows(await loadCustomFields(supabase, entity.customModule), me.permissions) : [];
    return { customRows, access };
  });
}

/** Như getEntityMeta cho nhiều danh mục trong một lần gọi (biểu mẫu có nhiều ô chọn không phải chờ từng ô) */
export async function getEntityMetas(entityKeys: string[]) {
  return runAction(async () => {
    const me = await requirePermission();
    const supabase = await createClient();
    const keys = [...new Set(entityKeys)].filter((k) => Object.hasOwn(ENTITIES, k)).slice(0, 50);
    const metas = await Promise.all(
      keys.map(async (k) => {
        const entity = ENTITIES[k];
        const access = entityAccess(entity, me.permissions);
        const customRows = access.view || access.create ? visibleCustomRows(await loadCustomFields(supabase, entity.customModule), me.permissions) : [];
        return [k, { customRows, access }] as const;
      }),
    );
    return Object.fromEntries(metas);
  });
}

/** Ô chọn: tải bản ghi để mở hộp Sửa ngay tại chỗ (không phải vào danh mục) */
export async function loadRecordForEdit(entityKey: string, id: string) {
  return runAction(async () => {
    const { entity, me, access, supabase } = await context(entityKey);
    if (!access.update) throw new ActionError("Bạn không có quyền sửa.");
    if (!isUuid(id)) throw new ActionError("Mã bản ghi không hợp lệ.");
    const customRows = visibleCustomRows(await loadCustomFields(supabase, entity.customModule), me.permissions);
    const { record, refLabels } = await loadRecord(supabase, entity, customRows, id);
    if (!record) throw new ActionError("Không tìm thấy bản ghi hoặc bạn không có quyền xem.");
    return { record, refLabels };
  });
}

/** Giá trị "ngừng sử dụng" của danh mục (ẩn khỏi ô chọn), null nếu danh mục không có trạng thái */
function inactiveValue(entity: EntityDef): string | boolean | null {
  const af = entity.activeFilter;
  if (!af) return null;
  if (typeof af.value === "boolean") return !af.value;
  const f = entity.fields.find((x) => x.key === af.col);
  return f?.options?.some((o) => o.value === "inactive") ? "inactive" : null;
}

/** Ngừng sử dụng (ẩn khỏi ô chọn, giữ lịch sử) — dùng khi bản ghi đã được chuyến/đơn dùng nên không xóa được */
export async function archiveRecord(entityKey: string, id: string, revalidate?: string): Promise<ActionResult> {
  return runAction(async () => {
    const { entity, access, supabase } = await context(entityKey);
    if (!access.update) throw new ActionError("Bạn không có quyền sửa.");
    if (!isUuid(id)) throw new ActionError("Mã bản ghi không hợp lệ.");
    const v = inactiveValue(entity);
    if (v === null || !entity.activeFilter) throw new ActionError("Danh mục này không có trạng thái ngừng sử dụng.");
    const pk = entity.pk ?? "id";
    let q = supabase.from(entity.table).update({ [entity.activeFilter.col]: v }).eq(pk, id);
    for (const [k, val] of Object.entries(entity.fixed ?? {})) q = q.eq(k, val);
    const { data, error } = await q.select(pk);
    if (error) throw error;
    if (!data?.length) throw new ActionError("Không tìm thấy bản ghi hoặc bạn không có quyền sửa.");
    if (revalidate) revalidatePath(revalidate);
  }, "Đã ngừng sử dụng, mục này không còn hiện trong danh sách chọn.");
}
