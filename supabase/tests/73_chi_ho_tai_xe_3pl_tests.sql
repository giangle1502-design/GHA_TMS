-- =============================================================================
-- Kiểm thử 9066: tài xế xe 3PL thấy số cont và nhập phí chi hộ
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null
reset role;
update public.system_settings set value = 'false' where key = 'dispatch.require_director_approval';
insert into public.suppliers (id, code, name) values ('60000000-0000-0000-0000-0000000000fc', 'NCCFC', 'Nhà xe FC');
insert into public.vehicles (id, code, plate_number, vehicle_type_id, ownership_type, supplier_id) values
  ('50000000-0000-0000-0000-0000000000fc', 'XEFC', '50E99502', '30000000-0000-0000-0000-000000000001', 'outsourced', '60000000-0000-0000-0000-0000000000fc');
insert into public.drivers (id, code, full_name) values ('40000000-0000-0000-0000-0000000000fc', 'TXFC', 'Tài xế FC');
create temp table t_c3 (k text primary key, v text);
grant all on t_c3 to anon, authenticated;
create or replace function pg_temp.c(key text) returns text language sql as $$ select v from t_c3 where k = key $$;

select tests.login('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
insert into public.transport_plans (customer_id, container_qty, pickup_location_id, delivery_location_id, delivery_date)
values ('10000000-0000-0000-0000-000000000001', 2, '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002', current_date + 2);
insert into t_c3 select 'P', id::text from public.transport_plans where delivery_date = current_date + 2 order by created_at desc limit 1;
select public.plan_create_orders(pg_temp.c('P')::uuid);
insert into t_c3 select 'a', id::text from public.shipments where plan_id = pg_temp.c('P')::uuid order by shipment_code limit 1;
insert into t_c3 select 'b', id::text from public.shipments where plan_id = pg_temp.c('P')::uuid order by shipment_code offset 1 limit 1;
reset role;
update public.shipments set driver_id = '40000000-0000-0000-0000-0000000000fc', vehicle_id = '50000000-0000-0000-0000-0000000000fc',
       dispatch_approval = 'not_required', status = 'assigned'
 where id in (pg_temp.c('a')::uuid, pg_temp.c('b')::uuid);
update public.shipments set status = 'accepted' where id in (pg_temp.c('a')::uuid, pg_temp.c('b')::uuid);
update public.shipments set status = 'in_transit' where id in (pg_temp.c('a')::uuid, pg_temp.c('b')::uuid);
update public.shipments set status = 'driver_completed', completed_at = now() where id in (pg_temp.c('a')::uuid, pg_temp.c('b')::uuid);
update public.shipments set requires_pass_through = true, container_no = 'NSSU7129998' where id = pg_temp.c('a')::uuid;

set role anon;
insert into t_c3 select 't', public.driver_link_login('50E99502') ->> 'token';
select tests.assert((select count(*) = 1 and bool_and(e ->> 'container_no' = 'NSSU7129998' and (e ->> 'outsourced')::boolean and (e ->> 'office_amount')::numeric = 0)
                     from jsonb_array_elements(public.driver_link_pass_through_list(pg_temp.c('t'))) e),
  'Xe 3PL: chỉ chuyến có tick chi hộ vào danh sách, kèm số cont');
select tests.assert(not (public.driver_link_set_lift_fee(pg_temp.c('t'), pg_temp.c('b')::uuid, 500000) ->> 'ok')::boolean, 'Chuyến không tick chi hộ: chặn');
select tests.assert(not (public.driver_link_set_lift_fee('sai', pg_temp.c('a')::uuid, 500000) ->> 'ok')::boolean, 'Sai phiên: chặn');
select tests.assert(not (public.driver_link_set_lift_fee(pg_temp.c('t'), pg_temp.c('a')::uuid, 500) ->> 'ok')::boolean, 'Số tiền quá nhỏ: chặn');
select tests.assert((public.driver_link_set_lift_fee(pg_temp.c('t'), pg_temp.c('a')::uuid, 1200000, 'HD9066') ->> 'ok')::boolean, 'Nhập phí nâng');
select tests.assert((public.driver_link_set_lift_fee(pg_temp.c('t'), pg_temp.c('a')::uuid, 1300000, 'HD9066') ->> 'ok')::boolean, 'Sửa phí nâng');
select tests.assert((select (e ->> 'lift_amount')::numeric = 1300000 and e ->> 'lift_ref' = 'HD9066' and (e ->> 'office_amount')::numeric = 1300000
                     from jsonb_array_elements(public.driver_link_pass_through_list(pg_temp.c('t'))) e), 'Danh sách ghi phí nâng đã nhập');
select tests.assert(not (public.driver_link_add_expense(pg_temp.c('t'), pg_temp.c('a')::uuid, gen_random_uuid(), 100000) ->> 'ok')::boolean, 'Vẫn không nhập chi phí tài xế cho xe 3PL');
select tests.assert(public.driver_link_add_sheet(pg_temp.c('t'), pg_temp.c('b')::uuid, gen_random_uuid()) ->> 'error' = 'Chuyến này không khai chi phí trên điện thoại.', 'Chuyến 3PL không tick chi hộ: không gửi phiếu');
select tests.assert(public.driver_link_add_sheet(pg_temp.c('t'), pg_temp.c('a')::uuid, gen_random_uuid()) ->> 'error' is distinct from 'Chuyến này không khai chi phí trên điện thoại.', 'Chuyến 3PL có chi hộ: được gửi phiếu');
reset role;
select tests.assert((select count(*) = 1 from public.shipment_fees where shipment_id = pg_temp.c('a')::uuid and fee_kind = 'pass_through'), 'Một dòng phí nâng, không trùng');
select tests.assert(not exists (select 1 from public.shipment_expenses where shipment_id = pg_temp.c('a')::uuid), 'Không sinh chi phí tài xế');

\o
\echo '73_chi_ho_tai_xe_3pl_tests: OK'
