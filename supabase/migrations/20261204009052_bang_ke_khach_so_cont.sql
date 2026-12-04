-- =============================================================================
-- GHA 9052: BẢNG KÊ CỦA TÀI KHOẢN KHÁCH HIỆN SỐ CONT + HÀNG HÓA (04/12/2026)
--   Lỗi 04/12: tài khoản khách (VAP) xem bảng kê thì cột Số cont trống, cột số tấn / mã hàng cũng trống,
--   vì tài khoản khách chỉ đọc view statement_shipment_list mà view chưa có các cột này.
--   Thêm vào cuối view: container_no, goods_items (danh sách mã hàng của chuyến: mã, tên, số lượng, đơn vị, kg).
--   Chỉ thay view, không đổi dữ liệu. Chạy lại nhiều lần không sao.
-- =============================================================================

create or replace view public.statement_shipment_list with (security_barrier = true) as
select s.id,
       s.shipment_code,
       s.order_id,
       o.order_code,
       o.customer_id,
       c.code as customer_code,
       c.name as customer_name,
       s.pickup_at,
       s.expected_delivery_at,
       s.pickup_location_id,
       pl.name as pickup_name,
       pl.billing_address as pickup_billing_address,
       s.delivery_location_id,
       dl.name as delivery_name,
       dl.billing_address as delivery_billing_address,
       (pl.name || ' → ') || dl.name as route_label,
       er.name as empty_return_name,
       orl.name as offroute_return_name,
       vt.name as vehicle_type_name,
       v.plate_number,
       d.full_name as driver_name,
       s.quantity,
       s.pricing_unit,
       s.unit_price,
       s.freight_amount,
       s.surcharge_amount,
       s.fuel_support_rate,
       s.fuel_support_amount,
       s.extra_fee_amount,
       s.pass_through_amount,
       s.freight_amount + s.surcharge_amount + s.fuel_support_amount + s.extra_fee_amount as total_revenue,
       s.freight_amount + s.surcharge_amount + s.fuel_support_amount + s.extra_fee_amount + s.pass_through_amount as amount_due,
       coalesce(ft.transport_fee, s.freight_amount + s.surcharge_amount + s.fuel_support_amount) as transport_fee,
       coalesce(ft.pass_through_fee, 0::numeric) as pass_through_fee,
       coalesce(ft.declaration_fee, 0::numeric) as declaration_fee,
       coalesce(ft.loading_fee, 0::numeric) as loading_fee,
       coalesce(ft.other_fee, 0::numeric) as other_fee,
       s.status,
       s.notes,
       s.custom_fields,
       o.custom_fields as order_custom_fields,
       s.load_group_id,
       s.container_no,
       coalesce((
         select jsonb_agg(jsonb_build_object(
                  'item_code', i.item_code, 'item_name', i.item_name, 'quantity', i.quantity,
                  'unit', i.unit, 'weight_kg', i.weight_kg) order by i.line_no)
         from public.shipment_items i where i.shipment_id = s.id
       ), '[]'::jsonb) as goods_items
from public.shipments s
join public.transport_orders o on o.id = s.order_id
left join public.customers c on c.id = o.customer_id
left join public.locations pl on pl.id = s.pickup_location_id
left join public.locations dl on dl.id = s.delivery_location_id
left join public.locations er on er.id = s.empty_return_location_id
left join public.locations orl on orl.id = s.offroute_return_location_id
left join public.vehicle_types vt on vt.id = s.vehicle_type_id
left join public.vehicles v on v.id = s.vehicle_id
left join public.drivers d on d.id = s.driver_id
left join lateral (
  select t.transport_fee, t.pass_through_fee, t.declaration_fee, t.loading_fee, t.other_fee
  from public.shipment_fee_role_totals t where t.shipment_id = s.id
) ft on true
where s.status <> 'cancelled'
  and (select private.has_perm('statements.view'))
  and o.customer_id = any((select private.my_customer_ids())::uuid[]);
comment on view public.statement_shipment_list is 'Chuyến cho bảng kê của tài khoản khách: chỉ cột của bảng kê, chỉ khách hàng được gán';

grant select on public.statement_shipment_list to authenticated;
