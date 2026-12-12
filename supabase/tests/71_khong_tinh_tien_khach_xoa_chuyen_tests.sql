-- =============================================================================
-- Kiểm thử 9062: Không tính tiền khách (chuyến lỗi) + Xóa hẳn chuyến tạo nhầm / trùng
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null
reset role;

insert into public.suppliers (id, code, name) values ('b9620000-0000-0000-0000-000000000001', 'T962-NX', 'Nhà xe 9062');
insert into public.customers (id, code, name) values ('c9620000-0000-0000-0000-000000000001', 'T962-KH', 'Khách thử 9062');
insert into public.locations (id, code, name, full_address) values
  ('d9620000-0000-0000-0000-000000000001', 'T962-NHAN', 'Kho nhận 9062', 'KCN'),
  ('d9620000-0000-0000-0000-000000000002', 'T962-GIAO', 'Kho giao 9062', 'Q1');
insert into public.transport_orders (id, order_code, customer_id, payer_customer_id) values
  ('e9620000-0000-0000-0000-000000000001', 'T962-1', 'c9620000-0000-0000-0000-000000000001', 'c9620000-0000-0000-0000-000000000001'),
  ('e9620000-0000-0000-0000-000000000002', 'T962-2', 'c9620000-0000-0000-0000-000000000001', 'c9620000-0000-0000-0000-000000000001');
insert into public.shipments (id, shipment_code, order_id, pickup_at, pickup_location_id, delivery_location_id, unit_price, pricing_unit, quantity, surcharge_amount) values
  ('f9620000-0000-0000-0000-000000000001', 'T962-S1', 'e9620000-0000-0000-0000-000000000001', '2027-06-01 08:00+07', 'd9620000-0000-0000-0000-000000000001', 'd9620000-0000-0000-0000-000000000002', 3000000, 'trip', 1, 100000),
  ('f9620000-0000-0000-0000-000000000002', 'T962-S2', 'e9620000-0000-0000-0000-000000000002', '2027-06-01 08:00+07', 'd9620000-0000-0000-0000-000000000001', 'd9620000-0000-0000-0000-000000000002', 2000000, 'trip', 1, 0);
insert into public.fee_types (id, name, fee_kind) values
  ('a9620000-0000-0000-0000-000000000001', 'Phí thu khách 9062', 'revenue'),
  ('a9620000-0000-0000-0000-000000000002', 'Phí nâng 9062', 'pass_through');

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000d962', 'dp.9062@gha.test', '{"full_name":"Điều phối 9062"}')
on conflict do nothing;
update public.profiles set status = 'active' where id = '00000000-0000-0000-0000-00000000d962';
insert into public.user_roles (user_id, role_id) select '00000000-0000-0000-0000-00000000d962', id from public.roles where code in ('dispatcher', 'super_admin') on conflict do nothing;

-- Chuyến 1: 3PL, đã hoàn thành, có phí thu khách, chi hộ, chi phí 3PL
select tests.login('00000000-0000-0000-0000-00000000d962');
set role authenticated;
select public.assign_shipment_3pl('f9620000-0000-0000-0000-000000000001', 'b9620000-0000-0000-0000-000000000001', '51C96201', 'Tài xế 9062', '0909962001', null, null);
select public.dispatch_act_for_driver('f9620000-0000-0000-0000-000000000001', 'accept');
select public.dispatch_act_for_driver('f9620000-0000-0000-0000-000000000001', 'start');
select public.set_shipment_fees('f9620000-0000-0000-0000-000000000001',
  '[{"fee_type_id":"a9620000-0000-0000-0000-000000000001","amount":500000},{"fee_type_id":"a9620000-0000-0000-0000-000000000002","amount":700000}]'::jsonb);
select public.set_shipment_carrier_costs('f9620000-0000-0000-0000-000000000001', 'b9620000-0000-0000-0000-000000000001',
  '[{"cost_kind":"freight","description":"Cước 3PL","quantity":1,"unit_price":2500000,"amount":2500000}]'::jsonb);
reset role;
update public.shipments set status = 'driver_completed' where id = 'f9620000-0000-0000-0000-000000000001';

select tests.assert((select freight_amount = 3000000 and extra_fee_amount = 500000 and pass_through_amount = 700000 from public.shipments where id = 'f9620000-0000-0000-0000-000000000001'),
  'Chuẩn bị: có cước + phí');
select tests.assert(exists (select 1 from public.payables where shipment_id = 'f9620000-0000-0000-0000-000000000001' and kind = 'carrier' and amount = 2500000 and status <> 'cancelled'),
  'Chuẩn bị: có công nợ trả 3PL');

-- 1. Tick Không tính tiền khách
select tests.login('00000000-0000-0000-0000-00000000d962');
set role authenticated;
select tests.assert_fails($$select public.set_shipment_no_charge('f9620000-0000-0000-0000-000000000001', true, '')$$, 'Bắt buộc lý do');
select public.set_shipment_no_charge('f9620000-0000-0000-0000-000000000001', true, 'Lỗi GHA giao trễ');
reset role;
select tests.assert((select no_charge and no_charge_reason = 'Lỗi GHA giao trễ' and freight_amount = 0 and surcharge_amount = 0 and fuel_support_amount = 0
                       and extra_fee_amount = 0 and pass_through_amount = 700000
                     from public.shipments where id = 'f9620000-0000-0000-0000-000000000001'), 'Tick: cước + phí thu khách = 0, chi hộ giữ');
select tests.assert((select total_revenue = 0 and no_charge from public.shipment_list where id = 'f9620000-0000-0000-0000-000000000001'), 'Danh sách chuyến: doanh thu 0, có cờ');
select tests.assert(exists (select 1 from public.payables where shipment_id = 'f9620000-0000-0000-0000-000000000001' and kind = 'carrier' and amount = 2500000 and status <> 'cancelled'),
  'Tick: công nợ trả 3PL giữ nguyên');
select tests.assert((select sum(amount) from public.shipment_carrier_costs where shipment_id = 'f9620000-0000-0000-0000-000000000001') = 2500000,
  'Tick: chi phí 3PL giữ nguyên');

select tests.login('00000000-0000-0000-0000-00000000d962');
set role authenticated;
select tests.assert_fails($$update public.shipments set unit_price = 100 where id = 'f9620000-0000-0000-0000-000000000001'$$, 'Đang tick: không nhập lại cước');
select tests.assert_fails($$select public.set_shipment_fees('f9620000-0000-0000-0000-000000000001',
  '[{"fee_type_id":"a9620000-0000-0000-0000-000000000001","amount":500000}]'::jsonb)$$, 'Đang tick: không nhập phí thu khách');
-- Bỏ tick: trả lại số cũ
select public.set_shipment_no_charge('f9620000-0000-0000-0000-000000000001', false, null);
reset role;
select tests.assert((select not no_charge and freight_amount = 3000000 and surcharge_amount = 100000 and extra_fee_amount = 500000 and pass_through_amount = 700000
                     from public.shipments where id = 'f9620000-0000-0000-0000-000000000001'), 'Bỏ tick: cước và phí trở lại như cũ');

-- 2. Xóa hẳn: chuyến đã hoàn thành có 3PL xóa được (kèm công nợ chưa trả); đơn hàng trống xóa luôn
select tests.login('00000000-0000-0000-0000-00000000d962');
set role authenticated;
select tests.assert_fails($$select public.purge_shipments(array['f9620000-0000-0000-0000-000000000001']::uuid[], 'tạo nhầm', 'xx')$$, 'Bắt buộc gõ XOA');
select tests.assert_fails($$select public.purge_shipments(array['f9620000-0000-0000-0000-000000000001']::uuid[], '', 'XOA')$$, 'Bắt buộc lý do xóa');
select tests.assert((select (public.purge_shipments_preview(array['f9620000-0000-0000-0000-000000000001']::uuid[]) -> 0 ->> 'reason') is null), 'Xem trước: xóa được');
select tests.assert((select (r ->> 'deleted')::int = 1 and (r ->> 'orders_deleted')::int = 1
                     from (select public.purge_shipments(array['f9620000-0000-0000-0000-000000000001']::uuid[], 'Tạo trùng', 'XOA') r) x), 'Xóa 1 chuyến + 1 đơn');
reset role;
select tests.assert(not exists (select 1 from public.shipments where id = 'f9620000-0000-0000-0000-000000000001'), 'Chuyến đã xóa');
select tests.assert(not exists (select 1 from public.payables where shipment_id = 'f9620000-0000-0000-0000-000000000001'), 'Công nợ 3PL chưa trả xóa theo');
select tests.assert(not exists (select 1 from public.transport_orders where id = 'e9620000-0000-0000-0000-000000000001'), 'Đơn hàng trống xóa theo');
select tests.assert(exists (select 1 from public.audit_logs where action = 'shipments.purge' and reason like '%Tạo trùng%'), 'Ghi nhật ký xóa');

-- 3. Chuyến đã trả tiền nhà xe: giữ lại, báo lý do
select tests.login('00000000-0000-0000-0000-00000000d962');
set role authenticated;
select public.assign_shipment_3pl('f9620000-0000-0000-0000-000000000002', 'b9620000-0000-0000-0000-000000000001', '51C96202', 'Tài xế 9062b', '0909962002', null, null);
select public.set_shipment_carrier_costs('f9620000-0000-0000-0000-000000000002', 'b9620000-0000-0000-0000-000000000001',
  '[{"cost_kind":"freight","description":"Cước 3PL","quantity":1,"unit_price":1500000,"amount":1500000}]'::jsonb);
reset role;
update public.payables set paid_amount = 1000000, status = 'partial' where shipment_id = 'f9620000-0000-0000-0000-000000000002' and kind = 'carrier';
select tests.login('00000000-0000-0000-0000-00000000d962');
set role authenticated;
select tests.assert((select (r ->> 'deleted')::int = 0 and r -> 'skipped' -> 0 ->> 'reason' like 'đã có phiếu thu / chi%'
                     from (select public.purge_shipments(array['f9620000-0000-0000-0000-000000000002']::uuid[], 'Tạo trùng', 'XOA') r) x), 'Đã trả nhà xe: giữ lại');
reset role;
select tests.assert(exists (select 1 from public.shipments where id = 'f9620000-0000-0000-0000-000000000002'), 'Chuyến đã trả tiền vẫn còn');

\o
\echo 'TẤT CẢ KIỂM THỬ KHÔNG TÍNH TIỀN KHÁCH / XÓA CHUYẾN ĐỀU ĐẠT'
