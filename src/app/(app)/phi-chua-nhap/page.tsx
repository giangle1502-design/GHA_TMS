import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadCustomFields, loadTableView, visibleCustomRows } from "@/lib/entities/server";
import { layoutOf, moduleCustomFields } from "@/lib/entities/record";
import { linesTons, missingWeightReason, type WeightLine } from "@/lib/trip-weight";
import { PageHeader } from "@/components/layout/page-header";
import { CompactDensity } from "@/components/layout/compact-density";
import { MissingFees, type MissingFeeRow } from "./missing-fees";

export const metadata: Metadata = { title: "Phí chưa nhập" };

/**
 * Phí bốc xếp và chi hộ chưa nhập: chuyến đã tick "Có chi phí bốc xếp" / "Có chi hộ" khi tạo đơn mà chưa nhập phí.
 * Bấm dòng mở khung nhập phí ngay tại trang, không phải quay lại Điều phối hay Quản lý chuyến xe.
 */
export default async function Page() {
  const me = await requirePagePermission("dispatch.view", "shipments.view", "reports.view");
  const supabase = await createClient();
  const [res, view, itemFieldRows] = await Promise.all([
    supabase.from("report_missing_fees").select("*").order("pickup_date").limit(2000),
    loadTableView(supabase, "missing_fees", me.id),
    loadCustomFields(supabase, "shipment_items"),
  ]);
  // Chuyến Tấn = 0: đọc lại dòng hàng để lấy số KG theo ĐVT, không có thì nói rõ vì sao để nhập ngay tại đây
  const rows = (res.data ?? []) as MissingFeeRow[];
  const noTons = rows.filter((r) => !(Number(r.tons) > 0)).map((r) => r.id);
  const chunks = Array.from({ length: Math.ceil(noTons.length / 100) }, (_, i) => noTons.slice(i * 100, i * 100 + 100));
  type ItemRow = WeightLine & { shipment_id: string; product: { kg_per_unit: number | null } | { kg_per_unit: number | null }[] | null };
  const itemRes = await Promise.all(
    chunks.map((ids) => supabase.from("shipment_items").select("shipment_id, item_code, item_name, quantity, unit, weight_kg, product:products(kg_per_unit)").in("shipment_id", ids)),
  );
  const itemsOk = itemRes.every((r) => !r.error);
  const linesOf = new Map<string, WeightLine[]>();
  for (const it of itemRes.flatMap((r) => (r.data ?? []) as unknown as ItemRow[])) {
    const product = Array.isArray(it.product) ? it.product[0] : it.product;
    linesOf.set(it.shipment_id, [...(linesOf.get(it.shipment_id) ?? []), { ...it, kg_per_unit: product?.kg_per_unit ?? null }]);
  }
  const withTons = !itemsOk
    ? rows
    : rows.map((r) => {
        if (Number(r.tons) > 0) return r;
        const lines = linesOf.get(r.id) ?? [];
        return { ...r, tons: linesTons(lines), no_weight: missingWeightReason(lines) };
      });
  const has = (k: string) => me.permissions.has(k as never);
  return (
    <>
      <CompactDensity />
      <PageHeader
        title="Phí bốc xếp, chi hộ chưa nhập"
        description="Chuyến đã tick “Có chi phí bốc xếp” hoặc “Có chi hộ” khi tạo đơn mà chưa nhập phí. Bấm Nhập trên dòng (hoặc bấm vào dòng) để nhập ngay; nhập xong chuyến tự rời danh sách."
      />
      {res.error ? (
        <p className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
          Chưa đọc được danh sách: cần chạy SQL 9034 (9034_chi_ho_bat_buoc_phi_chua_nhap.sql) trên Supabase. ({res.error.message})
        </p>
      ) : (
        <MissingFees
          rows={withTons}
          view={view}
          canEdit={has("dispatch.update") || has("shipments.update") || has("receivables.create")}
          canLoading={has("carriers.view")}
          canItems={has("dispatch.update") || has("dispatch.create")}
          itemsSetup={{
            fields: moduleCustomFields("shipment_items", visibleCustomRows(itemFieldRows, me.permissions), me.permissions),
            layout: layoutOf("shipment_items", itemFieldRows),
            fieldRows: itemFieldRows,
            canAddField: has("fields.configure"),
          }}
        />
      )}
    </>
  );
}
