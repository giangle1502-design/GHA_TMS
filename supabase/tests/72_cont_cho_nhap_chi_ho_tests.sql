-- =============================================================================
-- Kiểm thử 9064: tab "Cont chờ nhập phí chi hộ" trên app tài xế
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null
reset role;
update public.system_settings set value = 'false' where key = 'dispatch.require_director_approval';
update public.system_settings set value = 'false' where key = 'driver.expense_sheet_photo';
insert into public.vehicles (id, code, plate_number, vehicle_type_id) values
  ('50000000-0000-0000-0000-0000000000fa', 'XEFA', '61K99020', '30000000-0000-0000-0000-000000000001'),
  ('50000000-0000-0000-0000-0000000000fb', 'XEFB', '61K99021', '30000000-0000-0000-0000-000000000001');
insert into public.drivers (id, code, full_name) values
  ('40000000-0000-0000-0000-0000000000fa', 'TXFA', 'Tài xế FA'),
  ('40000000-0000-0000-0000-0000000000fb', 'TXFB', 'Tài xế FB');
create temp table t_ch (k text primary key, v text);
grant all on t_ch to anon, authenticated;
create or replace function pg_temp.v(key text) returns text language sql as $$ select v from t_ch where k = key $$;

select tests.login('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
insert into public.transport_plans (customer_id, container_qty, pickup_location_id, delivery_location_id, delivery_date)
values ('10000000-0000-0000-0000-000000000001', 2, '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', current_date + 1);
insert into t_ch select 'P', id::text from public.transport_plans where delivery_date = current_date + 1 and container_qty = 2 order by created_at desc limit 1;
select public.plan_create_orders(pg_temp.v('P')::uuid);
insert into t_ch select 'a', id::text from public.shipments where plan_id = pg_temp.v('P')::uuid order by shipment_code limit 1;
insert into t_ch select 'b', id::text from public.shipments where plan_id = pg_temp.v('P')::uuid order by shipment_code offset 1 limit 1;
select public.assign_shipment(pg_temp.v('a')::uuid, '40000000-0000-0000-0000-0000000000fa', '50000000-0000-0000-0000-0000000000fa');
select public.assign_shipment(pg_temp.v('b')::uuid, '40000000-0000-0000-0000-0000000000fb', '50000000-0000-0000-0000-0000000000fb');
reset role;
update public.shipments set pod_photo_required = false, requires_pass_through = true, container_no = 'CSQU3054383'
 where id = pg_temp.v('a')::uuid;
update public.shipments set pod_photo_required = false, requires_pass_through = true where id = pg_temp.v('b')::uuid;
insert into t_ch select 'cat', id::text from public.expense_categories where is_pass_through and is_active and 'driver' = any (allowed_role_codes) limit 1;

set role anon;
insert into t_ch select 'ta', public.driver_link_login('61K99020') ->> 'token';
insert into t_ch select 'tb', public.driver_link_login('61K99021') ->> 'token';
select public.driver_link_accept(pg_temp.v('ta'), pg_temp.v('a')::uuid);
select public.driver_link_start(pg_temp.v('ta'), pg_temp.v('a')::uuid);
select tests.assert(jsonb_array_length(public.driver_link_pass_through_list(pg_temp.v('ta'))) = 0, 'Chuyến chưa hoàn thành: chưa vào danh sách');
select tests.assert((public.driver_link_complete(pg_temp.v('ta'), pg_temp.v('a')::uuid, null, 'full', null, true) ->> 'ok')::boolean, 'Hoàn thành chuyến A');
select tests.assert((select count(*) = 1 and bool_and(e ->> 'shipment_id' = pg_temp.v('a') and e ->> 'container_no' = 'CSQU3054383'
                            and (e ->> 'driver_amount')::numeric = 0 and e -> 'container' is not null)
                     from jsonb_array_elements(public.driver_link_pass_through_list(pg_temp.v('ta'))) e),
  'Chuyến có chi hộ đã hoàn thành: vào danh sách, kèm số cont, chưa nhập');
select tests.assert(jsonb_array_length(public.driver_link_pass_through_list(pg_temp.v('tb'))) = 0, 'Xe khác không thấy chuyến của xe A');
select tests.assert(jsonb_array_length(public.driver_link_pass_through_list('sai-token')) = 0, 'Sai phiên: danh sách rỗng');
select tests.assert((public.driver_link_add_expense(pg_temp.v('ta'), pg_temp.v('a')::uuid,
  pg_temp.v('cat')::uuid, 450000) ->> 'ok')::boolean,
  'Nhập phí chi hộ từ danh sách');
select tests.assert((select (e ->> 'driver_amount')::numeric = 450000 from jsonb_array_elements(public.driver_link_pass_through_list(pg_temp.v('ta'))) e),
  'Đã nhập: danh sách ghi số chi hộ tài xế nhập');
reset role;
-- Chuyến cũ hơn 90 ngày hoặc văn phòng đã đóng: không hiện
update public.shipments set pickup_at = now() - interval '91 days' where id = pg_temp.v('a')::uuid;
set role anon;
select tests.assert(jsonb_array_length(public.driver_link_pass_through_list(pg_temp.v('ta'))) = 0, 'Chuyến quá 90 ngày: không hiện');
reset role;

\o
\echo '72_cont_cho_nhap_chi_ho_tests: OK'
