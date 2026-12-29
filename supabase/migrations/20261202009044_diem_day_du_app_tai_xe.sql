-- =============================================================================
-- GHA 9044: APP TÀI XẾ HIỆN ĐỦ ĐIỂM NHẬN, ĐIỂM GIAO, ĐIỂM HẠ RỖNG (02/12/2026)
--   LE 02/12/2026: trên app tài xế phải hiện đủ Điểm nhận, Điểm giao, Điểm hạ rỗng (nếu có).
--   driver_link_place_extras(token) trả thêm cho từng chuyến tài xế đang thấy:
--     * load_group_id: các đơn ghép chung một xe → app hiện đủ điểm nhận/giao của cả nhóm
--       trên cùng một thẻ chuyến (trước đây chỉ thấy điểm của một đơn).
--     * Liên hệ, SĐT, cổng, link bản đồ của điểm hạ rỗng / hạ rỗng trái tuyến
--       → nút "Chỉ đường", "Gọi" giống điểm nhận, điểm giao.
--   Chỉ thêm hàm đọc, không xóa, không sửa dữ liệu. Chạy lại nhiều lần không sao.
-- =============================================================================

create or replace function public.driver_link_place_extras(p_token text)
returns table (
  shipment_id uuid,
  load_group_id uuid,
  empty_return_contact text,
  empty_return_phone text,
  empty_return_maps_url text,
  empty_return_gate_instructions text,
  offroute_return_contact text,
  offroute_return_phone text,
  offroute_return_maps_url text,
  offroute_return_gate_instructions text
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.load_group_id,
         er.contact_name, er.phone,
         coalesce(er.google_maps_url, case when er.latitude is not null then
           'https://www.google.com/maps/search/?api=1&query=' || er.latitude || ',' || er.longitude end),
         er.gate_instructions,
         orl.contact_name, orl.phone,
         coalesce(orl.google_maps_url, case when orl.latitude is not null then
           'https://www.google.com/maps/search/?api=1&query=' || orl.latitude || ',' || orl.longitude end),
         orl.gate_instructions
  from private.driver_link_session(p_token) me
  join public.shipments s on private.driver_link_visible(me.vehicle_id, s)
  left join public.locations er on er.id = s.empty_return_location_id
  left join public.locations orl on orl.id = s.offroute_return_location_id
  where s.status in ('assigned', 'accepted', 'in_transit')
     or (s.status in ('driver_completed', 'closed') and s.pickup_at > now() - interval '3 days');
$$;
revoke all on function public.driver_link_place_extras(text) from public;
grant execute on function public.driver_link_place_extras(text) to anon, authenticated;

notify pgrst, 'reload schema';
