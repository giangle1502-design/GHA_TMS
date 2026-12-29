"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { getEntityMetas, searchReferences, syncReferences } from "@/lib/entities/actions";
import { ENTITIES } from "@/lib/entities/definitions";
import type { EntityAccess } from "@/lib/entities/access";
import type { CustomFieldRow } from "@/lib/entities/types";
import { filterRefList, preferColOf, REF_LISTS, type RefList, type RefOption, type RefPrefer } from "@/lib/entities/ref-list";

/*
 * Danh mục lưu tạm cho mọi ô chọn (LE 28/12/2026): mở ô là hiện ngay, gõ là lọc ngay trên máy.
 * Mỗi lần mở ô vẫn hỏi máy chủ "danh mục có đổi không", nên mục người khác vừa thêm / sửa / xóa hiện ra ngay.
 * Chuyến, cước, tồn kho không đi qua đây.
 */

const PREFIX = "gha-ref:";
/** Đang gõ tìm: không hỏi lại máy chủ nếu vừa kiểm tra trong khoảng này */
const FRESH_MS = 15_000;

let owner = "";
type Entry = { list: RefList | null; checkedAt: number; tooMany?: boolean };
const lists = new Map<string, Entry>();
/** Kết quả tìm ở máy chủ của các danh mục không lưu cả danh sách */
const searches = new Map<string, RefOption[]>();
const syncing = new Map<string, Promise<void>>();

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Xóa danh mục đã lưu trên máy; giữ lại phần của người dùng keep (nếu có) */
function purge(keep?: string) {
  const s = storage();
  if (!s) return;
  for (const k of Object.keys(s)) if (k.startsWith(PREFIX) && !(keep && k.startsWith(`${PREFIX}${keep}:`))) s.removeItem(k);
}

/** Gắn bộ nhớ tạm với người đang đăng nhập: đổi người là bỏ hết dữ liệu của người trước */
export function setRefOwner(userId: string) {
  if (owner === userId) return;
  owner = userId;
  lists.clear();
  searches.clear();
  syncing.clear();
  metaCache.clear();
  purge(userId);
}

/** Đăng xuất: xóa sạch khỏi máy */
export function clearRefStore() {
  setRefOwner("");
  purge();
}

const storageKey = (key: string) => `${PREFIX}${owner}:${key}`;

function readEntry(refKey: string, key: string): Entry | null {
  const mem = lists.get(key);
  if (mem) return mem;
  if (!owner || REF_LISTS[refKey] !== "may") return null;
  try {
    const raw = storage()?.getItem(storageKey(key));
    const list = raw ? (JSON.parse(raw) as RefList) : null;
    if (!list || typeof list.version !== "string" || !Array.isArray(list.rows)) return null;
    const e = { list, checkedAt: 0 };
    lists.set(key, e);
    return e;
  } catch {
    return null;
  }
}

function writeEntry(refKey: string, key: string, e: Entry) {
  lists.set(key, e);
  if (!owner || REF_LISTS[refKey] !== "may") return;
  try {
    if (e.list) storage()?.setItem(storageKey(key), JSON.stringify(e.list));
    else storage()?.removeItem(storageKey(key));
  } catch {
    // Máy hết chỗ hoặc chặn lưu: vẫn dùng bản trong phiên
  }
}

/** Hỏi máy chủ danh mục có đổi không, có thì tải lại. Nhiều ô cùng hỏi một danh mục thì chỉ gửi một lần. */
function sync(refKey: string, where: Record<string, string>, key: string): Promise<void> {
  const running = syncing.get(key);
  if (running) return running;
  const by = owner;
  const p = (async () => {
    const cur = readEntry(refKey, key);
    const r = await syncReferences(refKey, where, cur?.list?.version ?? null);
    if (owner !== by) return;
    if (!r.ok || !r.data) {
      // Mất quyền hoặc lỗi: không dùng tiếp bản cũ
      writeEntry(refKey, key, { list: null, checkedAt: 0 });
      return;
    }
    if ("same" in r.data) lists.set(key, { list: cur!.list, checkedAt: Date.now() });
    else if ("tooMany" in r.data) writeEntry(refKey, key, { list: null, checkedAt: Date.now(), tooMany: true });
    else writeEntry(refKey, key, { list: r.data.list, checkedAt: Date.now() });
  })().finally(() => {
    if (syncing.get(key) === p) syncing.delete(key);
  });
  syncing.set(key, p);
  return p;
}

/** Vừa sửa / xóa một mục ngay trong ô chọn: bỏ bản tạm của danh mục đó (cả các ô khác dùng chung bảng) */
export function invalidateRefs(refKey: string) {
  searches.clear();
  const table = ENTITIES[refKey]?.table;
  const same = (k: string) => ENTITIES[k.split("|")[0]]?.table === table;
  for (const k of [...lists.keys()]) if (same(k)) lists.delete(k);
  for (const k of [...syncing.keys()]) if (same(k)) syncing.delete(k);
  const s = storage();
  if (!s || !owner) return;
  const p = storageKey("");
  for (const k of Object.keys(s)) if (k.startsWith(p) && same(k.slice(p.length))) s.removeItem(k);
}

type Params = { refKey: string; value?: string | null; where?: Record<string, string>; prefer?: RefPrefer };

/** Danh sách của một ô chọn. search(từ khóa, true) khi vừa mở ô: luôn kiểm tra lại với máy chủ. */
export function useRefSearch({ refKey, value, where, prefer: preferProp }: Params) {
  const [options, setOptions] = useState<RefOption[]>([]);
  const [loading, startLoading] = useTransition();
  const seq = useRef(0);

  function search(term: string, opening = false) {
    const id = ++seq.current;
    const show = (xs: RefOption[]) => {
      if (seq.current === id) setOptions(xs);
    };
    const entity = ENTITIES[refKey];
    const prefer = preferProp?.value ? preferProp : undefined;
    const w = where ?? {};
    const listKey = `${refKey}|${JSON.stringify(w)}`;

    const askServer = async () => {
      const key = `${listKey}|${prefer?.value ?? ""}|${term.trim().toLowerCase()}|${value ?? ""}`;
      const hit = searches.get(key);
      if (hit) show(hit);
      const by = owner;
      const r = await searchReferences(refKey, term, value ? [value] : [], w, prefer);
      if (!r.ok || owner !== by) return;
      if (searches.size > 300) searches.clear();
      searches.set(key, r.data ?? []);
      show(r.data ?? []);
    };

    const cacheable = entity && Object.hasOwn(REF_LISTS, refKey) && (!prefer || prefer.col === preferColOf(entity));
    if (!cacheable) return startLoading(askServer);

    const local = () => {
      const e = readEntry(refKey, listKey);
      return e?.list ? filterRefList(entity, e.list, term, prefer) : null;
    };
    const entry = readEntry(refKey, listKey);
    const now = local();
    if (now) show(now);
    // Đang gõ, danh sách vừa kiểm tra xong và có kết quả: khỏi hỏi máy chủ
    if (!opening && now?.length && Date.now() - entry!.checkedAt < FRESH_MS) return;
    startLoading(async () => {
      if (!entry?.tooMany) await sync(refKey, w, listKey);
      const xs = local();
      if (!xs) return askServer();
      show(xs);
      // Mục đang chọn đã ngừng sử dụng nên không có trong danh sách: lấy riêng để vẫn thấy ở đầu
      if (value && !term.trim() && !lists.get(listKey)?.list?.rows.some((r) => r[0] === value)) {
        const r = await searchReferences(refKey, "", [value], w);
        const mine = r.ok ? r.data?.find((o) => o.value === value) : undefined;
        if (mine) show([mine, ...xs]);
      }
    });
  }

  // Ô đã đóng / rời trang: bỏ kết quả về muộn
  useEffect(() => () => void seq.current++, []);

  return { options, setOptions, loading, search };
}

export type RefMeta = { customRows: CustomFieldRow[]; access: EntityAccess };
const metaCache = new Map<string, Promise<RefMeta | null>>();
let metaBatch: { keys: string[]; done: Promise<Record<string, RefMeta>> } | null = null;

/** Quyền + trường bổ sung của danh mục (để mở hộp Thêm mới), nhớ trong phiên. Các ô cùng hiện một lúc được gộp vào một lần gọi. */
export function loadMeta(refKey: string): Promise<RefMeta | null> {
  const hit = metaCache.get(refKey);
  if (hit) return hit;
  if (!metaBatch) {
    const keys: string[] = [];
    metaBatch = {
      keys,
      done: Promise.resolve().then(async () => {
        metaBatch = null;
        const r = await getEntityMetas(keys);
        return r.ok && r.data ? r.data : {};
      }),
    };
  }
  metaBatch.keys.push(refKey);
  const p = metaBatch.done.then((m) => {
    if (!m[refKey]) metaCache.delete(refKey);
    return m[refKey] ?? null;
  });
  metaCache.set(refKey, p);
  return p;
}
