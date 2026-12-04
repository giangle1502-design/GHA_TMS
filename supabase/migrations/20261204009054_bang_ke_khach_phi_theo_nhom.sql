-- =============================================================================
-- GHA 9054: BẢNG KÊ CỦA TÀI KHOẢN KHÁCH HIỆN ĐỦ PHÍ BỐC XẾP / CHI HỘ / PHÍ KHÁC (04/12/2026)
--   Lỗi 04/12: tài khoản khách xem bảng kê thì Phí bốc xếp, Phí chi hộ, Phí khai báo, Phí khác = 0
--   (VAP 11/2026: bốc xếp 45,766,500 đ, chi hộ 120,128,656 đ mà khách thấy 0).
--   Nguyên nhân: statement_shipment_list lấy tổng nhóm phí từ view shipment_fee_role_totals (security_invoker),
--   tài khoản khách không có quyền đọc shipment_fees nên ra 0.
--   Sửa: tính tổng nhóm phí ngay trong view bảng kê. Chỉ thay view, không đổi dữ liệu. Chạy lại nhiều lần không sao.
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
-- Tổng theo nhóm phí đọc thẳng từ shipment_fees (view này chạy bằng quyền chủ view).
-- Không dùng shipment_fee_role_totals: view đó security_invoker nên tài khoản khách đọc ra 0.
left join lateral (
  select s.freight_amount + s.surcharge_amount + s.fuel_support_amount
           + coalesce(sum(sf.amount) filter (where g.report_role = 'freight'), 0) as transport_fee,
         coalesce(sum(sf.amount) filter (where g.report_role = 'pass_through'), 0) as pass_through_fee,
         coalesce(sum(sf.amount) filter (where g.report_role = 'declaration'), 0) as declaration_fee,
         coalesce(sum(sf.amount) filter (where g.report_role = 'loading'), 0) as loading_fee,
         coalesce(sum(sf.amount) filter (where coalesce(g.report_role, 'other') = 'other'), 0) as other_fee
  from public.shipment_fees sf
  left join public.fee_types fty on fty.id = sf.fee_type_id
  left join public.fee_groups g on g.id = fty.fee_group_id
  where sf.shipment_id = s.id
) ft on true
where s.status <> 'cancelled'
  and (select private.has_perm('statements.view'))
  and o.customer_id = any((select private.my_customer_ids())::uuid[]);
comment on view public.statement_shipment_list is 'Chuyến cho bảng kê của tài khoản khách: chỉ cột của bảng kê, chỉ khách hàng được gán';

grant select on public.statement_shipment_list to authenticated;
