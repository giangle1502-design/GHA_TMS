import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/session";
import { PageHeader } from "@/components/layout/page-header";
import { EntityListSection, resolveEntityTabs } from "@/components/entities/entity-list-section";

export const metadata: Metadata = { title: "Khách hàng và địa điểm" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePagePermission("customers.view", "locations.view");
  const sp = await searchParams;
  const { active, nav } = await resolveEntityTabs({
    basePath: "/khach-hang",
    searchParams: sp,
    tabs: [{ key: "customers" }, { key: "suppliers" }, { key: "locations" }, { key: "delivery_points" }, { key: "routes" }],
  });
  return (
    <>
      <PageHeader
        title="Khách hàng và địa điểm"
        description="Khách hàng, nhà cung cấp, địa điểm nhận/giao hàng và tuyến đường dùng chung cho điều phối và bảng giá."
      />
      {nav}
      {active === "delivery_points" ? (
        <p className="mb-3 text-sm text-muted-foreground">
          Mỗi dòng là một mã giao hàng: chọn địa điểm (VD TOPSAIL), đặt mã giao hàng, rồi nhập địa chỉ, thông tin xuất hóa đơn và map riêng của mã đó. Một địa điểm có bao nhiêu mã cũng được.
        </p>
      ) : null}
      {active ? <EntityListSection entityKey={active} searchParams={sp} revalidate="/khach-hang" /> : null}
    </>
  );
}
