import type { Permission } from "@/lib/permissions";

export type NavItem = {
  href: string;
  label: string;
  icon: string; // tên icon lucide (ánh xạ trong Sidebar)
  anyOf: Permission[]; // hiển thị khi có ít nhất một quyền
  phase?: number; // giai đoạn sẽ hoàn thiện; không có = đã hoạt động
};

export type NavGroup = { label: string; items: NavItem[] };

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Vận hành",
    items: [
      { href: "/tong-quan", label: "Tổng quan", icon: "LayoutDashboard", anyOf: ["dashboard.view"] },
      { href: "/ke-hoach", label: "Lập kế hoạch", icon: "CalendarRange", anyOf: ["dispatch.view"] },
      { href: "/dieu-phoi", label: "Điều phối", icon: "Route", anyOf: ["dispatch.view"] },
      { href: "/chuyen-xe", label: "Quản lý chuyến xe", icon: "Truck", anyOf: ["shipments.view"] },
      { href: "/dieu-phoi/chuyen-huy", label: "Chuyến hủy", icon: "Ban", anyOf: ["dispatch.view", "shipments.view"] },
      { href: "/nha-xe", label: "Nhà xe 3PL đăng ký xe", icon: "Truck", anyOf: ["carrier_portal.use"] },
      { href: "/chuyen-xe/theo-doi", label: "Theo dõi chuyến hàng", icon: "PackageSearch", anyOf: ["customer_trips.view"] },
      { href: "/chuyen-xe/bang-ke", label: "Bảng kê cước", icon: "ReceiptText", anyOf: ["shipments.view", "statements.view"] },
      { href: "/chuyen-xe/vo-chua-tra", label: "Vỏ chưa trả rỗng", icon: "Container", anyOf: ["dispatch.view"] },
      { href: "/phi-chua-nhap", label: "Phí bốc xếp, chi hộ chưa nhập", icon: "ClipboardList", anyOf: ["dispatch.view", "shipments.view", "reports.view"] },
      { href: "/so-chuyen", label: "Số chuyến xe, tài xế", icon: "ListOrdered", anyOf: ["dispatch.view", "reports.view"] },
      { href: "/tai-xe", label: "Tài xế", icon: "IdCard", anyOf: ["drivers.view"] },
      { href: "/phuong-tien", label: "Phương tiện", icon: "Bus", anyOf: ["vehicles.view"] },
      { href: "/kho", label: "Kho GHA nhập xuất tồn", icon: "Warehouse", anyOf: ["inventory.view"] },
      { href: "/dau-xe", label: "Dầu theo xe", icon: "Fuel", anyOf: ["fuel.view"] },
      { href: "/khach-hang", label: "Khách hàng và địa điểm", icon: "Building2", anyOf: ["customers.view", "locations.view"] },
      { href: "/bang-gia", label: "Bảng giá", icon: "Tags", anyOf: ["price_lists.view"] },
    ],
  },
  {
    label: "Nhân sự",
    items: [
      { href: "/giao-viec", label: "Giao việc", icon: "ListChecks", anyOf: ["tasks.view", "tasks.create", "dashboard.view", "dispatch.view", "shipments.view", "approvals.view", "users.view"] },
      { href: "/tro-chuyen", label: "Trò chuyện", icon: "MessageCircle", anyOf: ["dashboard.view", "dispatch.view", "shipments.view", "approvals.view", "users.view"] },
      { href: "/nghi-phep", label: "Xin nghỉ, bàn giao", icon: "CalendarOff", anyOf: ["dashboard.view", "dispatch.view", "shipments.view", "approvals.view", "users.view"] },
      { href: "/cham-cong", label: "Chấm công tài xế", icon: "CalendarCheck2", anyOf: ["dispatch.view", "settlements.view", "settlements.update"] },
      { href: "/luong-tai-xe", label: "Lương tài xế", icon: "HandCoins", anyOf: ["settlements.view", "settlements.update"] },
    ],
  },
  {
    label: "Tài chính",
    items: [
      { href: "/chi-phi", label: "Ứng tiền và chi phí", icon: "Receipt", anyOf: ["expenses.view", "advances.view", "settlements.view"] },
      { href: "/de-nghi", label: "Đề nghị chi, mua sắm", icon: "ClipboardList", anyOf: ["purchase_requests.view", "purchase_requests.create", "purchase_requests.pay"] },
      { href: "/cong-no", label: "Công nợ", icon: "Wallet", anyOf: ["receivables.view", "payments.view"] },
      { href: "/bao-cao/nhap-thu-chi", label: "Nhập doanh thu và chi phí", icon: "Calculator", anyOf: ["carriers.view"] },
      { href: "/thue-ngoai", label: "Xe thuê ngoài 3PL", icon: "Handshake", anyOf: ["reports.view", "receivables.view"] },
      { href: "/thue-ngoai/boc-xep", label: "Bốc xếp 3PL", icon: "PackageOpen", anyOf: ["carriers.view"] },
      { href: "/thue-ngoai/bang-ke", label: "Bảng kê 3PL", icon: "ScrollText", anyOf: ["carriers.view"] },
      { href: "/thue-ngoai/chi-ho-cho-chuyen", label: "Phí chi hộ chờ chuyển 3PL", icon: "ArrowRightLeft", anyOf: ["carriers.view"] },
      { href: "/chi-phi-ngoai", label: "Chi phí ngoài chuyến", icon: "Coins", anyOf: ["overhead.view"] },
      { href: "/so-hoa-don", label: "Sổ hóa đơn bán ra, mua vào", icon: "ReceiptText", anyOf: ["overhead.view"] },
      { href: "/in-phieu", label: "Đề nghị thanh toán, tạm ứng", icon: "Printer", anyOf: ["overhead.view", "overhead.create"] },
      { href: "/tong-chi", label: "Tổng chi theo nhóm", icon: "PieChart", anyOf: ["reports.view"] },
      { href: "/bao-cao-thue", label: "Cân đối thuế", icon: "Scale", anyOf: ["overhead.view"] },
      { href: "/phe-duyet", label: "Phê duyệt", icon: "BadgeCheck", anyOf: ["approvals.view"] },
      { href: "/bao-cao", label: "Báo cáo", icon: "BarChart3", anyOf: ["reports.view"] },
    ],
  },
  {
    label: "Quản trị",
    items: [
      { href: "/danh-muc?tab=products", label: "Danh mục mã hàng", icon: "Package", anyOf: ["products.view"] },
      { href: "/danh-muc", label: "Danh mục hệ thống", icon: "ListTree", anyOf: ["catalogs.view"] },
      { href: "/truong-du-lieu", label: "Quản lý trường dữ liệu", icon: "Columns3", anyOf: ["fields.view"] },
      { href: "/bieu-mau", label: "Quản lý biểu mẫu", icon: "FileInput", anyOf: ["forms.view"], phase: 8 },
      { href: "/quy-trinh", label: "Quản lý quy trình", icon: "Workflow", anyOf: ["workflows.view"], phase: 8 },
      { href: "/nguoi-dung", label: "Người dùng và phân quyền", icon: "Users", anyOf: ["users.view"] },
      { href: "/nhat-ky", label: "Nhật ký hệ thống", icon: "ScrollText", anyOf: ["audit_logs.view"] },
      { href: "/cau-hinh", label: "Cấu hình", icon: "Settings", anyOf: ["settings.view"] },
    ],
  },
];
