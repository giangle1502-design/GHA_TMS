-- =============================================================================
-- GHA 9047: CẢNH BÁO CHI HỘ TRÊN APP TÀI XẾ (02/12/2026)
--   LE 02/12/2026: chuyến đã tick "Có chi hộ" (shipments.requires_pass_through, 9034) thì app tài xế
--   phải cảnh báo rõ để tài xế nhập phí chi hộ (nâng, hạ, cược cont…) vào ĐÚNG mã chuyến đó,
--   không nhập nhầm sang chuyến khác.
--   driver_link_pass_through(token) trả về:
--     * trips: các chuyến tài xế đang thấy có tick "Có chi hộ", kèm số tiền chi hộ tài xế đã nhập
--       (khoản chi phí loại chi hộ, chưa hủy / chưa bị từ chối).
--     * categories: id các loại chi phí là chi hộ (expense_categories.is_pass_through, 0067)
--       → app cảnh báo khi chọn loại chi hộ ở chuyến KHÔNG tick "Có chi hộ".
--   Chỉ thêm hàm đọc, không xóa, không sửa dữ liệu. Chạy lại nhiều lần không sao.
--   Chưa chạy tệp này thì app tài xế chạy như cũ (không có cảnh báo).
-- =============================================================================

create or replace function public.driver_link_pass_through(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'trips', coalesce((
      select jsonb_agg(jsonb_build_object(
               'shipment_id', s.id,
               'entered', coalesce((
                 select sum(e.amount) from public.shipment_expenses e
                 join public.expense_categories c on c.id = e.category_id
                 where e.shipment_id = s.id and c.is_pass_through and e.status not in ('cancelled', 'rejected')), 0)))
      from private.driver_link_session(p_token) me
      join public.shipments s on private.driver_link_visible(me.vehicle_id, s)
      where s.requires_pass_through
        and (s.status in ('assigned', 'accepted', 'in_transit')
             or (s.status in ('driver_completed', 'closed') and s.pickup_at > now() - interval '3 days'))), '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(c.id) from public.expense_categories c
      where c.is_active and c.is_pass_through and 'driver' = any (c.allowed_role_codes)), '[]'::jsonb));
$$;
revoke all on function public.driver_link_pass_through(text) from public;
grant execute on function public.driver_link_pass_through(text) to anon, authenticated;

comment on function public.driver_link_pass_through(text) is
  'App tài xế: chuyến có tick Có chi hộ (kèm số chi hộ đã nhập) + loại chi phí chi hộ, để cảnh báo nhập đúng mã chuyến (9047)';
