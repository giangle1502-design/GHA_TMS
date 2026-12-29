-- =============================================================================
-- GHA 9065: CỘT "SỐ HÓA ĐƠN" TRÊN BẢNG KÊ CHO TÀI KHOẢN KHÁCH (14/12/2026)
--   LE 14/12/2026: bảng kê khách hàng + bảng kê 3PL có cột "Số hóa đơn" gộp số HĐ phí hạ / nâng / cược
--   ("Số hóa đơn hạ: 11112" mỗi phí một dòng). Nhân viên GHA đọc thẳng shipment_fees.ref_no nên không cần SQL;
--   tài khoản khách đọc qua view statement_shipment_fees, view này chưa có ref_no → thêm cột ref_no (cuối view).
--   Chỉ đổi view, không đổi dữ liệu. Chạy lại nhiều lần không sao.
--   Chưa chạy tệp này: tài khoản khách thấy cột "Số hóa đơn" trống, mọi thứ khác vẫn chạy.
-- =============================================================================

create or replace view public.statement_shipment_fees with (security_barrier = true) as
select f.shipment_id, f.fee_type_id, f.amount, f.ref_no
from public.shipment_fees f
join public.shipments s on s.id = f.shipment_id
join public.transport_orders o on o.id = s.order_id
where s.status <> 'cancelled'
  and (select private.has_perm('statements.view'))
  and o.customer_id = any((select private.my_customer_ids())::uuid[]);
comment on view public.statement_shipment_fees is 'Từng loại phí của chuyến (kèm số hóa đơn) cho bảng kê tài khoản khách';

revoke all on public.statement_shipment_fees from anon;
grant select on public.statement_shipment_fees to authenticated;
