-- =============================================================================
-- GHA 9070: Mã giao hàng cho từng điểm giao của khách (LE 29/12/2026)
--   Một khách có nhiều điểm giao: mỗi điểm có thêm Mã giao hàng do LE tự đặt (VD VAP-01, VAP-02).
--   Tạo đơn chọn khách rồi chọn / gõ mã là ra đúng điểm giao (địa chỉ, định vị, thông tin xuất hóa đơn).
--   Khách không dùng mã thì để trống, chọn điểm giao như cũ.
--   Hai điểm giao đang hoạt động của cùng một khách không được trùng mã (không phân biệt hoa thường).
-- Chỉ thêm cột, không đổi dữ liệu cũ. Chạy một lần trong Supabase SQL Editor. Chạy lại không sao.
-- =============================================================================
begin;

alter table public.locations
  add column if not exists delivery_code text
  check (delivery_code is null or (delivery_code = btrim(delivery_code) and length(delivery_code) between 1 and 40));
comment on column public.locations.delivery_code is 'Mã giao hàng do người dùng đặt cho điểm giao của khách (GHA 9070), VD VAP-01. Trống = không dùng mã.';

create unique index if not exists locations_customer_delivery_code_key
  on public.locations (customer_id, upper(delivery_code))
  where customer_id is not null and delivery_code is not null and status = 'active';

commit;

notify pgrst, 'reload schema';

-- Kết quả: phải hiện 1 dòng delivery_code
select column_name as "Cột đã thêm" from information_schema.columns
where table_schema = 'public' and table_name = 'locations' and column_name = 'delivery_code';
