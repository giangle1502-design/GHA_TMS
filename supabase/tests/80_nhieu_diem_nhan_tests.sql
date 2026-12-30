-- =============================================================================
-- Kiểm thử 9073: nhiều điểm nhận trên một chuyến, tuyến đường đủ điểm, chuyến một điểm nhận giữ như cũ
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null
reset role;
update public.system_settings set value = 'false' where key = 'dispatch.require_director_approval';
insert into public.customers (id, code, name) values ('c9730000-0000-0000-0000-000000000001', 'T973-A', 'Khách 9073');
insert into public.locations (id, code, name, full_address, customer_id, delivery_code) values
  ('d9730000-0000-0000-0000-000000000001', 'T973-1', 'Kho A 9073', 'Q1', null, null),
  ('d9730000-0000-0000-0000-000000000002', 'T973-2', 'Kho B 9073', 'Q2', null, null),
  ('d9730000-0000-0000-0000-000000000003', 'T973-3', 'Kho C 9073', 'Q3', null, null),
  ('d9730000-0000-0000-0000-000000000004', 'T973-4', 'Nhà máy 9073', 'Q4', 'c9730000-0000-0000-0000-000000000001', 'NM-01'),
  ('d9730000-0000-0000-0000-000000000005', 'T973-5', 'Depot 9073', 'Q5', null, null);
insert into public.transport_orders (id, order_code, customer_id, payer_customer_id) values ('e9730000-0000-0000-0000-000000000001', 'T973-O', 'c9730000-0000-0000-0000-000000000001', 'c9730000-0000-0000-0000-000000000001');
insert into public.shipments (id, shipment_code, sequence_in_order, order_id, pickup_at, pickup_location_id, delivery_location_id, empty_return_location_id, unit_price, pricing_unit, quantity, requires_loading, extra_pickup_ids)
values
  ('f9730000-0000-0000-0000-000000000001', 'T973-S1', 1, 'e9730000-0000-0000-0000-000000000001', '2027-06-01 08:00+07', 'd9730000-0000-0000-0000-000000000001', 'd9730000-0000-0000-0000-000000000004', 'd9730000-0000-0000-0000-000000000005', 1000000, 'trip', 1, true,
   -- Thứ tự do người nhập, không theo mã
   array['d9730000-0000-0000-0000-000000000003', 'd9730000-0000-0000-0000-000000000002']::uuid[]),
  ('f9730000-0000-0000-0000-000000000002', 'T973-S2', 2, 'e9730000-0000-0000-0000-000000000001', '2027-06-01 08:00+07', 'd9730000-0000-0000-0000-000000000001', 'd9730000-0000-0000-0000-000000000004', 'd9730000-0000-0000-0000-000000000005', 1000000, 'trip', 1, true, default);

select tests.login('00000000-0000-0000-0000-0000000000a1');
select tests.assert((select route_label || '|' || pickup_name || '|' || extra_pickup_names from public.shipment_list where shipment_code = 'T973-S1')
  = 'Kho A 9073 → Kho C 9073 → Kho B 9073 → Nhà máy 9073 (NM-01)|Kho A 9073|Kho C 9073 → Kho B 9073', 'shipment_list: đủ điểm nhận, đúng thứ tự');
select tests.assert((select route_label = 'Kho A 9073 → Nhà máy 9073 (NM-01)' and extra_pickup_names is null from public.shipment_list where shipment_code = 'T973-S2'), 'Một điểm nhận: như cũ');
select tests.assert((select route_label from public.report_loading_trips where shipment_code = 'T973-S1') = 'Kho A 9073 → Kho C 9073 → Kho B 9073 → Nhà máy 9073 (NM-01) → Depot 9073', 'Bốc xếp: đủ điểm');
select tests.assert((select route_label from public.report_missing_fees where shipment_code = 'T973-S1') = 'Kho A 9073 → Kho C 9073 → Kho B 9073 → Nhà máy 9073 (NM-01) → Depot 9073', 'Phí chưa nhập: đủ điểm');
select tests.assert((select pickup_name from public.customer_trip_list where shipment_code = 'T973-S1') = 'Kho A 9073 → Kho C 9073 → Kho B 9073', 'Theo dõi chuyến hàng: đủ điểm nhận');
reset role;
update public.locations set name = 'Kho C mới' where code = 'T973-3';
select tests.assert((select route_label from public.shipment_list where shipment_code = 'T973-S1') like 'Kho A 9073 → Kho C mới → Kho B 9073 →%', 'Đổi tên địa điểm thì tuyến đổi theo');
do $$
declare x uuid[];
begin
  foreach x slice 1 in array array[
    ['d9730000-0000-0000-0000-000000000001', 'd9730000-0000-0000-0000-000000000002'],
    ['d9730000-0000-0000-0000-000000000002', 'd9730000-0000-0000-0000-000000000002'],
    ['d9730000-0000-0000-0000-000000000004', 'd9730000-0000-0000-0000-000000000002'],
    ['d9730000-0000-0000-0000-0000000000ff', 'd9730000-0000-0000-0000-000000000002']]::uuid[] loop
    begin
      update public.shipments set extra_pickup_ids = x where shipment_code = 'T973-S2';
      raise exception 'KHÔNG CHẶN %', x;
    exception when invalid_parameter_value then null; end;
  end loop;
end $$;
do $$ begin
  begin
    delete from public.locations where code = 'T973-2';
    raise exception 'KHÔNG CHẶN XÓA';
  exception when foreign_key_violation then null; end;
end $$;
select tests.assert((select bool_and(reloptions @> array['security_invoker=true']) from pg_class where oid in ('public.shipment_list'::regclass, 'public.report_loading_trips'::regclass, 'public.report_missing_fees'::regclass, 'public.billing_shipment_list'::regclass)), 'security_invoker giữ nguyên');
select tests.assert((select bool_and(reloptions @> array['security_barrier=true']) from pg_class where oid in ('public.statement_shipment_list'::regclass, 'public.customer_trip_list'::regclass)), 'security_barrier giữ nguyên');
select tests.assert(not has_function_privilege('anon', 'private.location_chain(uuid[])', 'execute'), 'Khách vãng lai không gọi được location_chain');
-- App tài xế: đúng xe mới thấy, đúng thứ tự điểm
insert into public.vehicles (id, plate_number) values ('a9730000-0000-0000-0000-000000000001', '61K97301'), ('a9730000-0000-0000-0000-000000000002', '61K97302');
insert into public.drivers (id, code, full_name) values ('b9730000-0000-0000-0000-000000000001', 'T973-TX', 'Tài xế 9073');
update public.shipments set vehicle_id = 'a9730000-0000-0000-0000-000000000001', driver_id = 'b9730000-0000-0000-0000-000000000001', status = 'assigned' where shipment_code = 'T973-S1';
create temp table t_973 as select 'a' as k, public.driver_link_login('61K97301') ->> 'token' as tok union all select 'b', public.driver_link_login('61K97302') ->> 'token';
select tests.assert((select string_agg(stop_no || ':' || name || ':' || address, ',' order by stop_no) from public.driver_link_extra_pickups((select tok from t_973 where k = 'a'))) = '2:Kho C mới:Q3,3:Kho B 9073:Q2', 'App tài xế: đủ điểm nhận 2, 3 kèm địa chỉ');
select tests.assert((select count(*) from public.driver_link_extra_pickups((select tok from t_973 where k = 'b'))) = 0, 'Xe khác không thấy');
\o
\echo 'TẤT CẢ KIỂM THỬ NHIỀU ĐIỂM NHẬN ĐỀU ĐẠT'
