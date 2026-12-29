import "server-only";
import { z } from "zod";
import { zodMessageVi } from "@/lib/zod-vi";
import { getCurrentUser, type CurrentUser } from "@/lib/auth/session";
import type { Permission } from "@/lib/permissions";

export type ActionResult<T = void> = { ok: true; data?: T; message?: string } | { ok: false; error: string };

export class ActionError extends Error {}

/**
 * Dùng trong Server Action: kiểm tra đăng nhập, trạng thái và quyền phía máy chủ.
 * RLS trong CSDL vẫn là lớp kiểm tra cuối cùng.
 */
export async function requirePermission(...anyOf: Permission[]): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) throw new ActionError("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
  if (user.status !== "active") throw new ActionError("Tài khoản chưa được cấp quyền hoặc đã bị khóa.");
  if (anyOf.length > 0 && !anyOf.some((p) => user.permissions.has(p))) {
    throw new ActionError("Bạn không có quyền thực hiện thao tác này.");
  }
  return user;
}

type PgLikeError = { code?: string; message?: string; details?: string | null } | null | undefined;

/** Chuyển lỗi PostgreSQL/PostgREST thành thông báo tiếng Việt cho người dùng. */
export function toUserMessage(err: PgLikeError | unknown): string {
  if (err instanceof ActionError) return err.message;
  const e = err as PgLikeError;
  const code = e?.code;
  const msg = e?.message ?? "";
  if (code === "42501" && /[À-ỹ]/.test(msg)) return msg; // thông báo tiếng Việt từ trigger/hàm
  if (code === "22023" && /[À-ỹ]/.test(msg)) return msg;
  if (code === "42501" || /row-level security/i.test(msg)) return "Bạn không có quyền thực hiện thao tác này.";
  if (code === "23505" && msg.includes("locations_customer_delivery_code_key")) return "Mã giao hàng này đã đặt cho điểm giao khác của cùng khách hàng. Đặt mã khác, hoặc sửa điểm đang giữ mã này.";
  if (code === "23505" && msg.includes("locations_parent_delivery_code_key")) return "Địa điểm này đã có mã giao hàng đó. Đặt mã khác, hoặc sửa mã đang có.";
  if (code === "23505") return "Dữ liệu bị trùng với bản ghi đã có.";
  if (code === "23503") return "Dữ liệu đang được tham chiếu hoặc tham chiếu không tồn tại.";
  if (code === "23514") return "Dữ liệu không hợp lệ theo ràng buộc của hệ thống.";
  if (code === "23P01") return "Dữ liệu chồng lấn với bản ghi đang hiệu lực.";
  if (code === "P0001" && msg) return msg;
  // Mã nguồn mới hơn CSDL: còn file nâng cấp SQL chưa chạy
  if (code === "PGRST204" || code === "42703" || code === "42P01" || code === "PGRST205") {
    const what = /'([^']+)' column|column "?([\w.]+)"? does not exist|relation "?([\w.]+)"? does not exist|table '([^']+)'/.exec(msg);
    const name = what?.slice(1).find(Boolean);
    return `Cơ sở dữ liệu chưa được nâng cấp${name ? ` (thiếu ${name})` : ""}. Chạy các file nâng cấp SQL mới nhất trong Supabase SQL Editor rồi thử lại.`;
  }
  if (err instanceof z.ZodError) return zodMessageVi(err);
  return "Đã có lỗi xảy ra. Vui lòng thử lại hoặc liên hệ quản trị viên.";
}

/** Bọc server action: bắt lỗi và trả về ActionResult, không lộ lỗi thô ra giao diện. */
export async function runAction<T>(fn: () => Promise<T>, successMessage?: string): Promise<ActionResult<T>> {
  try {
    const data = await fn();
    return { ok: true, data, message: successMessage };
  } catch (err) {
    if (!(err instanceof ActionError)) console.error("[action]", err);
    return { ok: false, error: toUserMessage(err) };
  }
}
