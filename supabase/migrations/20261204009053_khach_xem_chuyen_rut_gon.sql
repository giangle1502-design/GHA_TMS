-- =============================================================================
-- GHA 9053: TÀI KHOẢN KHÁCH XEM QUẢN LÝ CHUYẾN RÚT GỌN (04/12/2026)
--   LE: admin bên khách hàng cần biết một phần của Quản lý chuyến: Ngày giao, Tuyến đường, Số xe,
--   Số cont, Hàng hóa (một ô: mã hàng – tên hàng – số bao / số lượng), Tình trạng vận chuyển.
--   KHÔNG được thấy tên tài xế, nhà xe 3PL, cước 3PL; xe 3PL hiện như xe của GHA.
--   * Quyền mới customer_trips.view, cấp cho vai trò "Khách hàng – xem bảng kê" (customer_statement)
--     và "Quản trị bên khách hàng" (customer_admin).
--   * View public.customer_trip_list chỉ có các cột trên (không có tài xế, nhà xe, cước, chi phí),
--     tài khoản khách chỉ thấy chuyến của các công ty được gán (user_customers).
--     Nhân viên GHA có quyền xem chuyến cũng đọc được (để xem trước và thiết kế cột cho khách).
--   Chỉ thêm quyền + view, không đổi dữ liệu. Chạy lại nhiều lần không sao.
-- =============================================================================

-- 1. Quyền + gán vai trò khách ------------------------------------------------------
insert into public.permissions (code, module, action, name, description, sort_order) values
  ('customer_trips.view', 'customer_trips', 'view', 'Xem chuyến của khách (rút gọn)',
   'Cho tài khoản khách hàng: xem ngày giao, tuyến, số xe, số cont, hàng hóa, tình trạng các chuyến của khách hàng được gán. Không có tài xế, 3PL, cước', 2730)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_code)
select r.id, 'customer_trips.view' from public.roles r
where r.code in ('customer_statement', 'customer_admin')
on conflict do nothing;

-- 2. View chuyến rút gọn ------------------------------------------------------------
--    Chạy với quyền chủ view (không cần cho khách đọc bảng gốc); lọc khách hàng ngay trong view.
create or replace view public.customer_trip_list with (security_barrier = true) as
select s.id,
       s.shipment_code,
       o.order_code,
       o.customer_id,
       c.code as customer_code,
       c.name as customer_name,
       s.pickup_at,
       s.expected_delivery_at,
       coalesce(s.completed_at, s.arrived_delivery_at) as delivered_at,
       pl.name as pickup_name,
       dl.name as delivery_name,
       er.name as empty_return_name,
       vt.name as vehicle_type_name,
       v.plate_number,
       s.container_no,
       s.status,
       s.load_group_id,
       coalesce((
         select jsonb_agg(jsonb_build_object(
                  'item_code', i.item_code, 'item_name', i.item_name, 'quantity', i.quantity,
                  'unit', i.unit, 'weight_kg', i.weight_kg, 'bags', private.item_bag_count(i)) order by i.line_no)
         from public.shipment_items i where i.shipment_id = s.id
       ), '[]'::jsonb) as goods_items
from public.shipments s
join public.transport_orders o on o.id = s.order_id
left join public.customers c on c.id = o.customer_id
left join public.locations pl on pl.id = s.pickup_location_id
left join public.locations dl on dl.id = s.delivery_location_id
left join public.locations er on er.id = s.empty_return_location_id
left join public.vehicle_types vt on vt.id = s.vehicle_type_id
left join public.vehicles v on v.id = s.vehicle_id
where s.status <> 'cancelled'
  and (
    -- Tài khoản khách: chỉ công ty được gán
    ((select private.has_perm('customer_trips.view')) and o.customer_id = any((select private.my_customer_ids())::uuid[]))
    -- Nhân viên GHA xem được chuyến (không bị giới hạn theo khách): xem trước, thiết kế cột
    or ((select private.has_perm('shipments.view')) and not (select private.is_customer_scoped()))
  );
comment on view public.customer_trip_list is 'Quản lý chuyến rút gọn cho tài khoản khách: không có tài xế, 3PL, cước; chỉ khách hàng được gán';

revoke all on public.customer_trip_list from anon;
grant select on public.customer_trip_list to authenticated;
