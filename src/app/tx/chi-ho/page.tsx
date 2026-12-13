import type { Metadata } from "next";
import { anonClient, driverLinkToken } from "@/lib/driver-link/server";
import { parseDriverAppSettings } from "@/lib/driver-link/settings";
import { PlateForm } from "../plate-form";
import type { ExpenseCategory } from "../expense-forms";
import { ChiHoList, type ChiHoRow } from "./chi-ho-list";

export const metadata: Metadata = { title: "Cont chờ nhập phí chi hộ" };
export const dynamic = "force-dynamic";

/** Tab "Cont chờ nhập phí chi hộ": chuyến có tick "Có chi hộ" đã hoàn thành của xe (90 ngày), tìm theo số cont (9064) */
export default async function DriverChiHo() {
  const token = await driverLinkToken();
  const supabase = anonClient();
  const me = token ? ((await supabase.rpc("driver_link_me", { p_token: token })).data as { plate: string } | null) : null;
  if (!me) return <PlateForm />;

  const [listRes, fin, cfg, ptRes] = await Promise.all([
    supabase.rpc("driver_link_pass_through_list", { p_token: token }),
    supabase.rpc("driver_link_categories", { p_token: token }),
    supabase.rpc("driver_app_settings"),
    supabase.rpc("driver_link_pass_through", { p_token: token }),
  ]);
  const settings = parseDriverAppSettings(cfg.data);
  const categories = ((fin.data as { categories?: ExpenseCategory[] } | null)?.categories ?? []) as ExpenseCategory[];
  const ptCategories = ((ptRes.data ?? null) as { categories?: string[] } | null)?.categories ?? [];

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-card p-4 shadow-xs">
        <h1 className="text-lg font-semibold">Cont chờ nhập phí chi hộ</h1>
        <p className="text-sm text-muted-foreground">
          Chuyến có phí chi hộ (nâng, hạ, chuyển kho, cược cont…) của xe <b className="font-mono">{me.plate}</b> đã hoàn thành trong 90 ngày. Gõ số cont để tìm, bấm vào chuyến để nhập phí.
        </p>
      </div>
      {listRes.error ? (
        <div data-chi-ho-not-ready className="rounded-2xl border bg-card p-6 text-center text-sm text-muted-foreground">
          Danh sách chưa được cập nhật trên máy chủ. Báo văn phòng, trong lúc chờ vẫn nhập ở thẻ chuyến như trước.
        </div>
      ) : !settings.expense_enabled ? (
        <div className="rounded-2xl border bg-card p-6 text-center text-sm text-muted-foreground">Công ty đã tắt nhập chi phí trên điện thoại. Báo phí chi hộ cho văn phòng.</div>
      ) : (
        <ChiHoList rows={(listRes.data ?? []) as ChiHoRow[]} categories={categories} settings={settings} ptCategories={ptCategories} />
      )}
    </div>
  );
}
