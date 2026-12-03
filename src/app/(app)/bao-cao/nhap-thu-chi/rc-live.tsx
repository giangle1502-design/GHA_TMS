"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { saveRevenueCost } from "@/lib/finance/revenue-cost-actions";
import type { RcChange, RcRow } from "@/lib/finance/revenue-cost-types";

/**
 * Gõ trên bảng "Nhập doanh thu và chi phí" mà không phải đợi:
 * - Ô hiện ngay số vừa gõ (cập nhật lạc quan), con trỏ sang ô kế tiếp liền.
 * - Các ô gõ liên tiếp được gom lại, ghi một lần sau khoảng nghỉ ngắn (mỗi lúc chỉ một lượt ghi chạy).
 * - Máy chủ trả về đúng các dòng vừa sửa đã tính lại (Tổng cước, Doanh thu, Lời / lỗ…), không tải lại cả trang.
 * - Ô lưu hỏng tô đỏ, rê chuột xem lý do; các ô khác không ảnh hưởng.
 */

export type CellState = { value: number | string | null; status: "saving" | "saved" | "error"; error?: string; ver: number };
const keyOf = (shipmentId: string, field: string) => `${shipmentId}|${field}`;
const WAIT_MS = 350;

class RcSaver {
  private cells = new Map<string, CellState>();
  private queue = new Map<string, RcChange>();
  private listeners = new Map<string, Set<() => void>>();
  private all = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight = 0;
  private ver = 0;
  private snap = { pending: 0, errors: 0 };

  constructor(
    private onRows: (rows: RcRow[]) => void,
    private onReload: () => void,
  ) {}

  subscribe = (key: string, fn: () => void) => {
    let s = this.listeners.get(key);
    if (!s) this.listeners.set(key, (s = new Set()));
    s.add(fn);
    return () => void s.delete(fn);
  };
  subscribeAll = (fn: () => void) => {
    this.all.add(fn);
    return () => void this.all.delete(fn);
  };
  get = (key: string) => this.cells.get(key);
  status = () => this.snap;
  busy = () => this.queue.size > 0 || this.inflight > 0;

  private emit(keys: Iterable<string>) {
    for (const k of keys) this.listeners.get(k)?.forEach((f) => f());
    const pending = this.queue.size + this.inflight;
    let errors = 0;
    for (const c of this.cells.values()) if (c.status === "error") errors++;
    if (pending !== this.snap.pending || errors !== this.snap.errors) {
      this.snap = { pending, errors };
      this.all.forEach((f) => f());
    }
  }

  /** Ghi nhận một ô vừa gõ: hiện ngay, lưu nền */
  set(change: RcChange) {
    const key = keyOf(change.shipmentId, change.field);
    this.cells.set(key, { value: change.value, status: "saving", ver: ++this.ver });
    this.queue.set(key, change);
    this.emit([key]);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), WAIT_MS);
  }

  /** Bỏ trạng thái lỗi của ô (khi người dùng bắt đầu sửa lại) */
  clearError(shipmentId: string, field: string) {
    const key = keyOf(shipmentId, field);
    if (this.cells.get(key)?.status !== "error") return;
    this.cells.delete(key);
    this.emit([key]);
  }

  /** Bỏ các ô đã lưu xong sau khi bảng đã nhận dòng tính lại (để ô không nháy về số cũ) */
  dropSaved() {
    const keys: string[] = [];
    for (const [k, c] of this.cells) if (c.status === "saved") keys.push(k);
    for (const k of keys) this.cells.delete(k);
    if (keys.length) this.emit(keys);
  }

  async flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.inflight || !this.queue.size) return;
    const batch = [...this.queue.entries()].map(([key, change]) => ({ key, change, ver: this.cells.get(key)?.ver ?? 0 }));
    this.queue.clear();
    this.inflight = batch.length;
    this.emit([]);

    let res: Awaited<ReturnType<typeof saveRevenueCost>>;
    try {
      res = await saveRevenueCost(
        batch.map((b) => b.change),
        { rows: true },
      );
    } catch {
      res = { ok: false, error: "Mất kết nối, chưa lưu được. Bấm vào ô gõ lại." };
    }
    const errors: string[] = [];
    const touched: string[] = [];
    for (const b of batch) {
      const cur = this.cells.get(b.key);
      const r = res.ok ? res.data?.results.find((x) => x.shipmentId === b.change.shipmentId && x.field === b.change.field) : undefined;
      const err = !res.ok ? res.error : !r ? "Không có kết quả lưu" : r.ok ? "" : (r.error ?? "Không lưu được");
      if (err) errors.push(`${b.change.code}: ${err}`);
      // Ô đã gõ tiếp số mới trong lúc đang lưu: để lượt sau lo
      if (!cur || cur.ver !== b.ver) continue;
      this.cells.set(b.key, err ? { ...cur, status: "error", error: err } : { ...cur, status: "saved" });
      touched.push(b.key);
    }
    this.inflight = 0;
    if (res.ok && res.data?.rows) this.onRows(res.data.rows);
    else if (res.ok) {
      // Đã ghi nhưng không tính lại được dòng: tải lại trang ở nền
      this.onReload();
      setTimeout(() => this.dropSaved(), 1500);
    }
    this.emit(touched);
    if (errors.length) {
      const uniq = [...new Set(errors)];
      toast.error(uniq.length === 1 ? uniq[0] : `${uniq.length} ô chưa lưu được (ô tô đỏ). ${uniq[0]}`);
    }
    if (this.queue.size) this.timer = setTimeout(() => void this.flush(), 0);
  }
}

type Live = {
  saver: RcSaver;
  rows: RcRow[];
  /** Dòng ban đầu (từ máy chủ) theo id, để tính chênh lệch cho thẻ tổng */
  original: RcRow[];
  /** Thay các dòng vừa tính lại từ máy chủ (ví dụ sau khi tick Có chi hộ) */
  applyRows: (rows: RcRow[]) => void;
  /** Tải lại trang ở nền */
  reload: () => void;
};
const Ctx = createContext<Live | null>(null);
const EMPTY = new Map<string, RcRow>();

/** Bao trang: giữ các dòng đã tính lại sau khi gõ, và hàng đợi lưu */
export function RcLiveProvider({ rows, children }: { rows: RcRow[]; children: ReactNode }) {
  const router = useRouter();
  const [patch, setPatch] = useState<{ base: RcRow[]; map: Map<string, RcRow> }>(() => ({ base: rows, map: new Map() }));
  // Trang tải lại (Nhập cước, Nhập Excel…) → số máy chủ mới nhất, bỏ các dòng tính tạm
  const map = patch.base === rows ? patch.map : EMPTY;
  if (patch.base !== rows) setPatch({ base: rows, map: EMPTY });

  const onRows = useCallback(
    (fresh: RcRow[]) =>
      setPatch((p) => {
        const m = new Map(p.map);
        for (const r of fresh) m.set(r.id, r);
        return { base: p.base, map: m };
      }),
    [],
  );
  const [saver] = useState(() => new RcSaver(onRows, () => router.refresh()));

  // Bảng đã hiện dòng mới → bỏ số tạm của các ô đã lưu
  useEffect(() => saver.dropSaved(), [patch, saver]);

  // Rời trang khi còn ô chưa lưu: ghi ngay, và hỏi nếu đóng tab
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (!saver.busy()) return;
      void saver.flush();
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      void saver.flush();
    };
  }, [saver]);

  const live = useMemo<Live>(
    () => ({ saver, rows: map.size ? rows.map((r) => map.get(r.id) ?? r) : rows, original: rows, applyRows: onRows, reload: router.refresh }),
    [saver, rows, map, onRows, router],
  );
  return <Ctx.Provider value={live}>{children}</Ctx.Provider>;
}

export function useRcLive() {
  const v = useContext(Ctx);
  if (!v) throw new Error("Thiếu RcLiveProvider");
  return v;
}

/** Trạng thái một ô (số tạm đang lưu / lỗi) */
export function useRcCell(shipmentId: string, field: string) {
  const { saver } = useRcLive();
  const key = keyOf(shipmentId, field);
  return useSyncExternalStore(
    useCallback((fn: () => void) => saver.subscribe(key, fn), [saver, key]),
    () => saver.get(key),
    () => undefined,
  );
}

/** Số ô đang lưu / lỗi, cho dòng trạng thái trên thanh công cụ */
export function useRcStatus() {
  const { saver } = useRcLive();
  return useSyncExternalStore(saver.subscribeAll, saver.status, saver.status);
}
