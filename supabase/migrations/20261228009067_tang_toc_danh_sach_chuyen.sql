-- =============================================================================
-- GHA 9067: Quản lý chuyến / Điều phối nhanh hơn khi nhiều chuyến (LE 28/12/2026)
--   View shipment_list trước đây cộng phí của TẤT CẢ chuyến mỗi lần đọc, dù chỉ xem một tháng hay một chuyến.
--   Nay chỉ cộng phí của đúng các chuyến đang xem. Cột, công thức, quyền xem và kết quả giữ nguyên.
--   Đo trên CSDL tạm (1,000 chuyến, 4,000 dòng phí): bảng chuyến 137 → 7 ms, phần tổng hợp 646 → 9 ms.
--   Không đổi bảng, không đổi dữ liệu. Chạy lại nhiều lần không sao.
-- =============================================================================

create or replace view public.shipment_list with (security_invoker = true) as
select
  s.id, s.shipment_code, s.order_id, o.order_code, s.sequence_in_order,
  o.customer_id, c.name as customer_name, c.code as customer_code,
  s.pickup_at, s.expected_delivery_at,
  s.pickup_location_id, pl.name as pickup_name,
  s.delivery_location_id, dl.name as delivery_name,
  s.vehicle_type_id, vt.name as vehicle_type_name,
  s.vehicle_id, v.plate_number,
  s.driver_id, d.full_name as driver_name, d.code as driver_code,
  s.price_list_id, s.unit_price, s.pricing_unit, s.quantity, s.freight_amount, s.surcharge_amount,
  s.fuel_support_rate, s.fuel_support_base, s.fuel_support_amount,
  s.freight_amount + s.surcharge_amount + s.fuel_support_amount + s.extra_fee_amount as total_revenue,
  s.status, s.document_status, s.settlement_status,
  s.notes, s.version, s.created_at, s.updated_at,
  s.custom_fields, o.custom_fields as order_custom_fields,
  s.vehicle_day_order,
  s.extra_fee_amount, s.pass_through_amount,
  s.freight_amount + s.surcharge_amount + s.fuel_support_amount + s.extra_fee_amount + s.pass_through_amount as amount_due,
  s.dispatch_approval, s.dispatch_approval_request_id,
  s.dispatch_reject_reason,
  (s.dispatch_approval = 'pending' and s.dispatch_approval_request_id is not null
     and private.can_approve(s.dispatch_approval_request_id)) as can_approve_dispatch,
  coalesce(ft.transport_fee, s.freight_amount + s.surcharge_amount + s.fuel_support_amount) as transport_fee,
  coalesce(ft.pass_through_fee, 0) as pass_through_fee,
  coalesce(ft.declaration_fee, 0) as declaration_fee,
  coalesce(ft.loading_fee, 0) as loading_fee,
  coalesce(ft.other_fee, 0) as other_fee,
  pl.name || ' → ' || dl.name as route_label,
  s.trip_order,
  s.empty_return_location_id, er.name as empty_return_name,
  s.offroute_return_location_id, orl.name as offroute_return_name,
  s.plan_id, tp.code as plan_code,
  coalesce(s.pickup_phone, pl.phone) as pickup_phone,
  coalesce(s.delivery_phone, dl.phone) as delivery_phone,
  s.delivery_days,
  private.shipment_work_days(s.pickup_at, s.expected_delivery_at, s.delivery_days) as work_days,
  case when (select private.can_view_3pl()) then cr.id end as carrier_supplier_id,
  case when (select private.can_view_3pl()) then cr.name end as carrier_name,
  s.load_group_id,
  s.no_charge,
  s.no_charge_reason
from public.shipments s
join public.transport_orders o on o.id = s.order_id
left join public.customers c on c.id = o.customer_id
left join public.locations pl on pl.id = s.pickup_location_id
left join public.locations dl on dl.id = s.delivery_location_id
left join public.vehicle_types vt on vt.id = s.vehicle_type_id
left join public.vehicles v on v.id = s.vehicle_id
left join public.drivers d on d.id = s.driver_id
left join public.locations er on er.id = s.empty_return_location_id
left join public.locations orl on orl.id = s.offroute_return_location_id
left join public.transport_plans tp on tp.id = s.plan_id
left join lateral (
  select
    s.freight_amount + s.surcharge_amount + s.fuel_support_amount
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
left join public.suppliers cr on cr.id = coalesce(
  s.carrier_supplier_id,
  case when v.ownership_type = 'outsourced' or v.supplier_id is not null then v.supplier_id end,
  case when d.is_outsourced then d.supplier_id end);

comment on view public.shipment_list is 'Danh sách chuyến (Điều phối, Quản lý chuyến); carrier_* chỉ có giá trị với người có quyền xem 3PL';

notify pgrst, 'reload schema';
