"use client";
import { createContext, useContext, type ComponentProps } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { withReturnTo } from "@/lib/return-to";

/** Trang đang xem (đường dẫn + bộ lọc): trang mở ra từ đây sẽ quay về đúng chỗ này */
const ReturnToContext = createContext<string | null>(null);

/** Đường dẫn + tham số của trang hiện tại */
export function useCurrentUrl() {
  const path = usePathname();
  const q = useSearchParams().toString();
  return q ? `${path}?${q}` : path;
}

/** Bọc bảng: mọi ReturnLink bên trong gắn ?ve=<trang hiện tại> */
export function ReturnToProvider({ children }: { children: React.ReactNode }) {
  const url = useCurrentUrl();
  return <ReturnToContext.Provider value={url}>{children}</ReturnToContext.Provider>;
}

/** Link sang trang chi tiết; trong ReturnToProvider thì Đóng ở trang đó quay lại trang này */
export function ReturnLink({ href, ...props }: ComponentProps<typeof Link> & { href: string }) {
  const ve = useContext(ReturnToContext);
  return <Link href={withReturnTo(href, ve)} {...props} />;
}
