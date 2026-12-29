import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { requirePagePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/layout/page-header";
import { ClosePageButton } from "@/components/layout/close-page-button";
import { Badge } from "@/components/ui/badge";
import { RecordCard } from "@/components/entities/record-card";
import { EntityListSection } from "@/components/entities/entity-list-section";
import { getEntity } from "@/lib/entities/definitions";
import { entityAccess } from "@/lib/entities/access";
import { isUuid } from "@/lib/entities/record";
import { loadCustomFields, loadRecord, visibleCustomRows } from "@/lib/entities/server";

export const metadata: Metadata = { title: "Chi tiết khách hàng" };

/** Khách hàng + các điểm giao hàng của khách (GHA 9046) */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requirePagePermission("customers.view");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!isUuid(id)) notFound();
  const supabase = await createClient();
  const customers = getEntity("customers");
  const customRows = visibleCustomRows(await loadCustomFields(supabase, "customers"), me.permissions);
  const { record, refLabels } = await loadRecord(supabase, customers, customRows, id);
  if (!record) notFound();
  const path = `/khach-hang/${id}`;
  const canEdit = entityAccess(customers, me.permissions).update;

  return (
    <>
      <Link href="/khach-hang" className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft className="size-4" /> Danh sách khách hàng
      </Link>
      <ClosePageButton fallbackHref="/khach-hang" />
      <PageHeader
        title={`${String(record.name ?? "")} (${String(record.code ?? "")})`}
        description={<Badge variant={record.status === "active" ? "success" : "secondary"}>{record.status === "active" ? "Đang hoạt động" : "Ngừng hoạt động"}</Badge>}
      />
      <div className="space-y-4">
        <RecordCard entityKey="customers" customRows={customRows} record={record} refLabels={refLabels} canEdit={canEdit} title="Thông tin khách hàng" revalidate={path} />
        <section className="space-y-2">
          <div>
            <h2 className="text-base font-semibold">Điểm giao hàng</h2>
            <p className="text-sm text-muted-foreground">
              Địa điểm giao hàng của khách này, hiện lên đầu ô Điểm giao khi tạo đơn. Một địa điểm có nhiều mã giao hàng, mỗi mã một địa chỉ thì thêm ở{" "}
              <Link href={`/khach-hang?tab=delivery_points&f_customer_id=${id}`} className="text-primary hover:underline">
                tab Điểm giao
              </Link>
              .
            </p>
          </div>
          <EntityListSection entityKey="customer_locations" searchParams={sp} revalidate={path} parentId={id} />
        </section>
      </div>
    </>
  );
}
