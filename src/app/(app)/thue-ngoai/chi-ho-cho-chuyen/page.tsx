import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requirePagePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadTableView } from "@/lib/entities/server";
import { todayVN } from "@/lib/format";
import { monthRange } from "@/lib/freight-statement";
import { PageHeader } from "@/components/layout/page-header";
import { CompactDensity } from "@/components/layout/compact-density";
import { PassCarrierQueue, type PassQueueRow } from "./pass-carrier-queue";

export const metadata: Metadata = { title: "Phí chi hộ chờ chuyển 3PL" };

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/**
 * Phí chi hộ chờ chuyển 3PL: phí chi hộ thu khách (hạ, nâng, cược cont…) trên chuyến 3PL mà chưa có khoản
 * "Chi hộ 3PL" phải trả nhà xe. Chuyển từng dòng / nhiều dòng, hoặc bỏ qua nếu phí không trả 3PL (SQL 9055).
 */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePagePermission("reports.view", "receivables.view", "dispatch.view");
  if (!me.permissions.has("carriers.view")) redirect("/khong-co-quyen");
  const sp = await searchParams;
  const month = monthRange(todayVN());
  let tu = YMD.test(one(sp.tu)) ? one(sp.tu) : month.tu;
  let den = YMD.test(one(sp.den)) ? one(sp.den) : month.den;
  if (den < tu) [tu, den] = [den, tu];

  const supabase = await createClient();
  // Máy chủ dữ liệu trả tối đa 1,000 dòng mỗi lần: đọc theo từng trang
  const readAll = async () => {
    const out: PassQueueRow[] = [];
    for (let from = 0; from < 50000; from += 1000) {
      const { data, error } = await supabase.rpc("pass_carrier_queue", { p_from: tu, p_to: den }).range(from, from + 999);
      if (error) return { data: null, error };
      out.push(...((data ?? []) as PassQueueRow[]));
      if ((data ?? []).length < 1000) break;
    }
    return { data: out, error: null };
  };
  const [res, view] = await Promise.all([readAll(), loadTableView(supabase, "pass_carrier_queue", me.id)]);
  const has = (k: string) => me.permissions.has(k as never);
  return (
    <>
      <CompactDensity />
      <PageHeader
        title="Phí chi hộ chờ chuyển 3PL"
        description="Phí chi hộ thu khách (hạ, nâng, cược cont…) trên chuyến xe 3PL mà chưa có khoản Chi hộ 3PL phải trả nhà xe. Bấm Chuyển 3PL để thêm vào chi phí trả nhà xe (bảng kê 3PL, công nợ 3PL); phí GHA tự trả, không trả 3PL thì bấm Bỏ qua."
      />
      {res.error ? (
        <p className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
          Chưa đọc được danh sách: cần chạy SQL 9055 (9055_chi_ho_cho_chuyen_3pl.sql) trên Supabase. ({res.error.message})
        </p>
      ) : (
        <PassCarrierQueue
          tu={tu}
          den={den}
          rows={(res.data ?? []) as PassQueueRow[]}
          view={view}
          canEdit={has("dispatch.update") || has("shipments.update") || has("receivables.create")}
        />
      )}
    </>
  );
}
