-- =============================================================================
-- GHA 9064: APP TÀI XẾ — TAB "CONT CHỜ NHẬP PHÍ CHI HỘ" (13/12/2026)
--   LE 13/12/2026: tài xế nhập phí nâng hạ / chuyển kho cho chuyến có tick "Có chi hộ" phải lục tìm lại
--   chuyến cũ rất lâu (trang Chuyến chỉ giữ chuyến đã xong trong 3 ngày). Thêm tab riêng: danh sách
--   chuyến có tick "Có chi hộ" của xe này, tìm theo số cont, bấm vào là nhập phí chi hộ ngay.
--
--   driver_link_pass_through_list(token) trả về mảng jsonb, mỗi phần tử là một chuyến:
--     * chuyến của xe đang đăng nhập (driver_link_visible), có tick "Có chi hộ" (requires_pass_through),
--       tài xế đã bấm Hoàn thành (driver_completed), xe nội bộ (không phải 3PL), ngày lấy hàng trong 90 ngày;
--       chuyến văn phòng đã đóng (closed) không còn nhập được nên không hiện;
--     * số cont (của chuyến hoặc chuyến đầu chuỗi vỏ), điểm nhận / giao / hạ rỗng, ngày;
--     * driver_amount: chi hộ tài xế đã nhập (khoản chi phí loại chi hộ, chưa hủy / từ chối);
--     * office_amount: chi hộ văn phòng đã ghi trên chuyến (shipments.pass_through_amount, gồm hạ rỗng / cược);
--     * sheet_count: số ảnh phiếu chi phí đã gửi (chế độ chụp phiếu);
--     * container: thông tin trả rỗng & cược cont (giống driver_link_containers) nếu là chuyến chở cont.
--   App coi chuyến là "Đã nhập" khi driver_amount > 0 hoặc office_amount > 0 hoặc đã có phí hạ rỗng / cược cont.
--   Chỉ thêm hàm đọc, không xóa, không sửa dữ liệu. Chạy lại nhiều lần không sao.
--   Chưa chạy tệp này thì tab báo "chưa cập nhật", phần còn lại của app chạy như cũ.
-- =============================================================================

create or replace function public.driver_link_pass_through_list(p_token text)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(x.j order by x.pickup_at desc), '[]'::jsonb)
  from (
    select s.pickup_at, jsonb_build_object(
             'shipment_id', s.id,
             'shipment_code', s.shipment_code,
             'status', s.status,
             'pickup_at', s.pickup_at,
             'completed_at', s.completed_at,
             'container_no', coalesce(s.container_no, r.container_no),
             'pickup_name', pl.name,
             'delivery_name', dl.name,
             'empty_return_name', el.name,
             'driver_name', d.full_name,
             'driver_amount', coalesce((
               select sum(e.amount) from public.shipment_expenses e
               join public.expense_categories c on c.id = e.category_id
               where e.shipment_id = s.id and c.is_pass_through and e.status not in ('cancelled', 'rejected')), 0),
             'office_amount', coalesce(s.pass_through_amount, 0),
             'sheet_count', (select count(*) from public.documents doc
               where doc.entity_type = 'shipment' and doc.entity_id = s.id and doc.doc_type = 'receipt' and doc.archived_at is null),
             'container', case when private.shipment_uses_container(s) then jsonb_build_object(
               'shipment_id', s.id,
               'container_no', coalesce(s.container_no, r.container_no),
               'empty_return_state', s.empty_return_state,
               'prev_code', p.shipment_code,
               'next_code', n.shipment_code,
               'root_id', r.id,
               'root_code', r.shipment_code,
               'empty_amount', (fx ->> 'empty_amount')::numeric,
               'empty_ref', fx ->> 'empty_ref',
               'deposit_amount', (fx ->> 'deposit_amount')::numeric,
               'deposit_ref', fx ->> 'deposit_ref',
               'locked', r.receivable_id is not null or r.status = 'cancelled') end) as j
    from private.driver_link_session(p_token) me
    join public.shipments s on private.driver_link_visible(me.vehicle_id, s)
    join public.shipments r on r.id = private.container_root(s.id)
    left join public.shipments p on p.id = s.container_prev_id
    left join lateral (select n0.shipment_code from public.shipments n0
                       where n0.container_prev_id = s.id and n0.status <> 'cancelled' limit 1) n on true
    left join public.locations pl on pl.id = s.pickup_location_id
    left join public.locations dl on dl.id = s.delivery_location_id
    left join public.locations el on el.id = s.empty_return_location_id
    left join public.drivers d on d.id = s.driver_id
    cross join lateral private.container_fees(r.id) fx
    where s.requires_pass_through
      and s.status = 'driver_completed'
      and s.pickup_at > now() - interval '90 days'
      and not private.shipment_is_3pl(s)
    order by s.pickup_at desc
    limit 300
  ) x;
$$;
revoke all on function public.driver_link_pass_through_list(text) from public;
grant execute on function public.driver_link_pass_through_list(text) to anon, authenticated;

comment on function public.driver_link_pass_through_list(text) is
  'App tài xế: tab Cont chờ nhập phí chi hộ — chuyến có tick Có chi hộ đã hoàn thành của xe (90 ngày), kèm số cont, chi hộ đã nhập, trả rỗng/cược (9064)';
