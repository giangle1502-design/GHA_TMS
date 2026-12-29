# Khi GitHub hoặc Vercel mất kết nối

**Claude không đẩy được code (lỗi 403 "Claude doesn't have GitHub access")**
Mở https://github.com/settings/installations. Dòng Claude có chữ Suspended thì Configure → Unsuspend; không có dòng Claude thì cài lại và chọn All repositories.

**Đã merge mà web chưa đổi, Vercel không tạo bản dựng**
1. Trang trên phải có dòng Vercel, không Suspended. Thiếu thì cài lại, chọn All repositories.
2. Vercel → gha-tms → Settings → Git: phải nối với `giangle1502-design/GHA_TMS`. Thiếu thì Connect lại.
3. Lần merge bị lỡ không tự dựng bù: Vercel → Deployments → Create Deployment → chọn `main`. Không dùng Redeploy ở bản cũ (dựng lại code cũ).
