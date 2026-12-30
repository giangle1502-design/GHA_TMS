import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requirePagePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadTableView } from "@/lib/entities/server";
import { isUuid } from "@/lib/entities/record";
import { todayVN } from "@/lib/format";
import { loadCarrierStatement, loadCarrierSuppliers, STATEMENT_MAX_ROWS } from "@/lib/freight-statement-data";
import { CARRIER_STATEMENT_TABLE_KEY, STATEMENT_STATUS_OPTIONS, monthRange, parseStatementConfig, type StatementStatusFilter } from "@/lib/freight-statement";
import { CompactDensity } from "@/components/layout/compact-density";
import { StatementBuilder, type StatementTemplate } from "../../chuyen-xe/bang-ke/statement-builder";

export const metadata: Metadata = { title: "Bảng kê 3PL" };

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/** Bảng kê chi phí trả nhà xe thuê ngoài 3PL: cùng bố cục, tick chọn chuyến, cộng dồn và in như bảng kê khách hàng */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePagePermission("reports.view", "receivables.view");
  if (!me.permissions.has("carriers.view")) redirect("/khong-co-quyen");
  const sp = await searchParams;
  const month = monthRange(todayVN());
  let tu = YMD.test(one(sp.tu)) ? one(sp.tu) : month.tu;
  let den = YMD.test(one(sp.den)) ? one(sp.den) : month.den;
  if (den < tu) [tu, den] = [den, tu];
  const nx = isUuid(one(sp.nx)) ? one(sp.nx) : "";
  const kh = isUuid(one(sp.kh)) ? one(sp.kh) : "";
  const tt = (STATEMENT_STATUS_OPTIONS.some((o) => o.value === one(sp.tt)) ? one(sp.tt) : "giao") as StatementStatusFilter;

  const supabase = await createClient();
  const [suppliers, custRes, data, tplRes, surchargeView] = await Promise.all([
    loadCarrierSuppliers(supabase),
    supabase.from("customers").select("id, code, name").eq("status", "active").order("name").limit(3000),
    loadCarrierStatement(supabase, me.permissions, { nx, kh, tu, den, tt }),
    supabase.from("table_view_preferences").select("id, name, scope, user_id, config").eq("table_key", CARRIER_STATEMENT_TABLE_KEY).order("name"),
    loadTableView(supabase, "carrier_surcharge_queue", me.id),
  ]);
  if (custRes.error) throw custRes.error;
  if (tplRes.error) throw tplRes.error;
  const templates: StatementTemplate[] = ((tplRes.data ?? []) as { id: string; name: string; scope: string; user_id: string | null; config: unknown }[])
    .filter((t) => t.scope === "system" || t.user_id === me.id)
    .map((t) => ({ id: t.id, name: t.name, shared: t.scope === "system", config: parseStatementConfig(t.config, data.catalog, "carrier") }));

  return (
    <>
      <CompactDensity />
      <StatementBuilder
        variant="carrier"
        filters={{ nx, kh, tu, den, tt }}
        customers={suppliers.map((c) => ({ id: c.id, code: c.code, name: c.name }))}
        customerOptions={(custRes.data ?? []) as { id: string; code: string; name: string }[]}
        data={data}
        templates={templates}
        initialTemplateId={one(sp.mau)}
        surchargeView={surchargeView}
        canEditCosts={me.permissions.has("dispatch.update") || me.permissions.has("shipments.update") || me.permissions.has("receivables.create")}
        canExport
        canShare={me.permissions.has("settings.configure")}
        maxRows={STATEMENT_MAX_ROWS}
        today={todayVN()}
      />
    </>
  );
}
