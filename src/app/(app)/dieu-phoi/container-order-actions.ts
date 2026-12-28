"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { missingColumn } from "@/lib/supabase/missing-column";
import { ActionError, requirePermission, runAction, type ActionResult } from "@/lib/auth/action";
import { CONTAINER_ORDER_MAX, containerDistance, parseContainerOrder, withoutToken } from "@/lib/container-order";

/*
 * Lệnh lấy cont (shipments.container_order_no, SQL 9069):
 * - Ô Lệnh trên dòng Điều phối / Quản lý chuyến: dán "mã lệnh + số cont" là lưu lệnh, số cont khác thì sửa theo lệnh
 * - Hộp Lệnh lấy cont: dán nhiều dòng, tự tìm chuyến ở mọi ngày (theo mã chuyến, số cont, lệnh, số cont gần giống)
 */

const NEED_SQL = "CSDL chưa có ô Lệnh lấy cont. Nhờ quản trị chạy SQL 9069.";
const COL = "container_order_no";

const saveSchema = z.object({
  shipmentId: z.uuid("Giá trị không hợp lệ"),
  /** undefined = giữ lệnh đang có, null = xóa */
  orderNo: z.string().max(CONTAINER_ORDER_MAX, `Mã lệnh tối đa ${CONTAINER_ORDER_MAX} ký tự`).nullable().optional(),
  /** undefined = giữ số cont đang có */
  containerNo: z
    .string()
    .regex(/^[A-Z]{4}\d{7}$/, "Số cont không hợp lệ (VD: CXDU2283488)")
    .optional(),
});

export type ContainerOrderSaved = {
  orderNo: string | null;
  containerNo: string | null;
  /** Số cont trước khi sửa theo lệnh; null khi không đổi số đã có */
  replaced: string | null;
  /** Mã chuyến khác (trong 30 ngày quanh ngày nhận) đang có cùng số cont: có thể dán nhầm dòng */
  sameCont: string[];
};

/** Lưu lệnh lấy cont, kèm sửa số cont của chuyến theo lệnh */
export async function saveContainerOrder(input: z.input<typeof saveSchema>): Promise<ActionResult<ContainerOrderSaved>> {
  return runAction(async () => {
    await requirePermission("shipments.update", "dispatch.update");
    const p = saveSchema.safeParse(input);
    if (!p.success) throw new ActionError(p.error.issues[0]?.message ?? "Dữ liệu không hợp lệ");
    const { shipmentId, orderNo, containerNo } = p.data;
    const supabase = await createClient();
    const { data: cur, error: curErr } = await supabase
      .from("shipments")
      .select("status, container_no, container_order_no, pickup_at, load_group_id")
      .eq("id", shipmentId)
      .maybeSingle();
    if (curErr) throw missingColumn(curErr, COL) ? new ActionError(NEED_SQL) : curErr;
    if (!cur) throw new ActionError("Không tìm thấy chuyến.");
    if (cur.status === "cancelled") throw new ActionError("Chuyến đã hủy, không sửa được.");

    const oldCont = (cur.container_no as string | null) ?? null;
    const patch: Record<string, string | null> = {};
    if (orderNo !== undefined && (orderNo || null) !== (cur.container_order_no ?? null)) patch.container_order_no = orderNo || null;
    if (containerNo && containerNo !== oldCont) patch.container_no = containerNo;
    if (Object.keys(patch).length) {
      const { data, error } = await supabase.from("shipments").update(patch).eq("id", shipmentId).select("id");
      if (error) throw error;
      if (!data?.length) throw new ActionError("Bạn không có quyền sửa chuyến này.");
      revalidatePath("/dieu-phoi", "layout");
      revalidatePath("/chuyen-xe", "layout");
    }

    let sameCont: string[] = [];
    if (patch.container_no) {
      const t = Date.parse(cur.pickup_at as string);
      const { data } = await supabase
        .from("shipments")
        .select("shipment_code, load_group_id")
        .eq("container_no", patch.container_no)
        .neq("id", shipmentId)
        .neq("status", "cancelled")
        .gte("pickup_at", new Date(t - 30 * 86400_000).toISOString())
        .lte("pickup_at", new Date(t + 30 * 86400_000).toISOString())
        .limit(5);
      sameCont = (data ?? []).filter((x) => !cur.load_group_id || x.load_group_id !== cur.load_group_id).map((x) => x.shipment_code as string);
    }
    return {
      orderNo: patch.container_order_no !== undefined ? patch.container_order_no : ((cur.container_order_no as string | null) ?? null),
      containerNo: patch.container_no ?? oldCont,
      replaced: patch.container_no ? oldCont : null,
      sameCont,
    };
  });
}

export type OrderMatchWhy = "code" | "cont" | "order" | "near";
export type OrderMatch = {
  id: string;
  code: string;
  pickupAt: string;
  customer: string | null;
  route: string | null;
  plate: string | null;
  containerNo: string | null;
  orderNo: string | null;
  why: OrderMatchWhy;
};
export type OrderLookupLine = {
  text: string;
  order: string | null;
  cont: string | null;
  /** Dòng có nhiều số cont: phải tách mỗi cont một dòng */
  error: string | null;
  matches: OrderMatch[];
};

type Trip = { id: string; shipment_code: string; container_no: string | null; container_order_no: string | null; load_group_id: string | null; pickup_at: string };
const TRIP_COLS = "id, shipment_code, container_no, container_order_no, load_group_id, pickup_at";
const MAX_LINES = 100;
const chunk = <T,>(l: T[], n: number) => Array.from({ length: Math.ceil(l.length / n) }, (_, i) => l.slice(i * n, i * n + n));

/** Tìm chuyến ở mọi ngày cho từng dòng dán: mã lệnh, số cont, có thể kèm mã chuyến. Chỉ đọc, chưa lưu gì. */
export async function lookupContainerOrders(text: string): Promise<ActionResult<OrderLookupLine[]>> {
  return runAction(async () => {
    await requirePermission("shipments.update", "dispatch.update");
    const lines = z.string().max(20_000, "Đoạn dán quá dài").parse(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) throw new ActionError("Dán lệnh, số cont hoặc mã chuyến vào ô trước.");
    if (lines.length > MAX_LINES) throw new ActionError(`Mỗi lần dán tối đa ${MAX_LINES} dòng.`);
    const parsed = lines.map((l) => ({ text: l, ...parseContainerOrder(l) }));
    const supabase = await createClient();

    const read = async (col: "shipment_code" | "container_no" | "container_order_no", values: string[]) => {
      const res = await Promise.all(
        chunk([...new Set(values)], 80).map((v) => supabase.from("shipments").select(TRIP_COLS).in(col, v).neq("status", "cancelled").order("pickup_at", { ascending: false }).limit(1000)),
      );
      const bad = res.find((r) => r.error)?.error;
      if (bad) throw missingColumn(bad, COL) ? new ActionError(NEED_SQL) : bad;
      return res.flatMap((r) => (r.data ?? []) as Trip[]);
    };
    const tokens = parsed.flatMap((p) => p.order?.split(" ") ?? []).filter((t) => t.length <= 40);
    const byCode = new Map((await read("shipment_code", tokens)).map((t) => [t.shipment_code.toUpperCase(), t]));
    const items = parsed.map((p) => {
      const token = p.order?.split(" ").find((t) => byCode.has(t));
      return { ...p, order: token ? withoutToken(p.order, token) : p.order, trip: token ? byCode.get(token)! : null };
    });
    const [contTrips, orderTrips] = await Promise.all([
      read("container_no", items.flatMap((i) => (i.trip ? [] : i.conts))),
      read("container_order_no", items.flatMap((i) => (i.trip || !i.order ? [] : [i.order]))),
    ]);

    const found = items.map((it): { t: Trip; why: OrderMatchWhy }[] => {
      if (it.conts.length > 1) return [];
      if (it.trip) return [{ t: it.trip, why: "code" }];
      const cont = it.conts[0];
      return [
        ...contTrips.filter((t) => cont && t.container_no === cont).map((t) => ({ t, why: "cont" as const })),
        ...orderTrips.filter((t) => it.order && t.container_order_no === it.order && t.container_no !== cont).map((t) => ({ t, why: "order" as const })),
      ];
    });

    // Không khớp đúng: tìm số cont gõ gần giống ở các chuyến gần đây (90 ngày) để người dùng tự chọn
    const needNear = items.some((it, i) => !found[i].length && it.conts.length === 1);
    if (needNear) {
      const recent: Trip[] = [];
      for (let p = 0; p < 5; p++) {
        const { data, error } = await supabase
          .from("shipments")
          .select(TRIP_COLS)
          .not("container_no", "is", null)
          .neq("status", "cancelled")
          .gte("pickup_at", new Date(Date.now() - 90 * 86400_000).toISOString())
          .order("pickup_at", { ascending: false })
          .order("id")
          .range(p * 1000, p * 1000 + 999);
        if (error) throw error;
        recent.push(...((data ?? []) as Trip[]));
        if ((data ?? []).length < 1000) break;
      }
      items.forEach((it, i) => {
        if (found[i].length || it.conts.length !== 1) return;
        found[i] = recent
          .map((t) => ({ t, d: containerDistance(it.conts[0], t.container_no!) }))
          .filter((x) => x.d <= 2)
          .sort((a, b) => a.d - b.d)
          .slice(0, 5)
          .map((x) => ({ t: x.t, why: "near" as const }));
      });
    }

    // Đơn ghép chung một xe là một cont: chỉ hiện một chuyến của nhóm (lưu một chuyến, CSDL chép sang chuyến còn lại)
    const kept = found.map((l) => {
      const seen = new Set<string>();
      return l.filter(({ t }) => {
        const k = t.load_group_id ?? t.id;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      }).slice(0, 10);
    });
    const ids = [...new Set(kept.flatMap((l) => l.map((x) => x.t.id)))];
    type Info = { id: string; customer_name: string | null; route_label: string | null; pickup_name: string | null; delivery_name: string | null; plate_number: string | null };
    const info = new Map<string, Info>();
    const infoRes = await Promise.all(
      chunk(ids, 150).map((c) => supabase.from("shipment_list").select("id, customer_name, route_label, pickup_name, delivery_name, plate_number").in("id", c)),
    );
    for (const r of infoRes) {
      if (r.error) throw r.error;
      for (const x of (r.data ?? []) as Info[]) info.set(x.id, x);
    }
    return items.map((it, i) => ({
      text: it.text,
      order: it.order,
      cont: it.conts[0] ?? null,
      error:
        it.conts.length > 1
          ? "Dòng này có nhiều số cont. Tách mỗi cont một dòng rồi dán lại."
          : (it.order?.length ?? 0) > CONTAINER_ORDER_MAX
            ? `Mã lệnh dài quá ${CONTAINER_ORDER_MAX} ký tự.`
            : null,
      matches: kept[i].map(({ t, why }) => {
        const x = info.get(t.id);
        return {
          id: t.id,
          code: t.shipment_code,
          pickupAt: t.pickup_at,
          customer: x?.customer_name ?? null,
          route: x ? (x.route_label ?? `${x.pickup_name ?? ""} → ${x.delivery_name ?? ""}`) : null,
          plate: x?.plate_number ?? null,
          containerNo: t.container_no,
          orderNo: t.container_order_no,
          why,
        };
      }),
    }));
  });
}
