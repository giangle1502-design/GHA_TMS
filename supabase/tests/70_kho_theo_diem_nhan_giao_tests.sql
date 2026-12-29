-- =============================================================================
-- Kiểm thử 9043: Kho GHA tự cộng / trừ tồn theo điểm nhận, điểm giao là bãi xe GHA (LE 30/11/2026)
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null
reset role;
create temp table t_old as select value from public.system_settings where key = 'inventory.auto_from';
update public.system_settings set value = to_jsonb(now() - interval '1 minute') where key = 'inventory.auto_from';

insert into public.customers (id, code, name) values ('c9430000-0000-0000-0000-000000000001', 'T43-VAP', 'Việt An Pha (thử 9043)');
insert into public.products (id, code, name, unit) values ('a9430000-0000-0000-0000-000000000001', 'T43-PP', 'PP (thử 9043)', 'KG');
insert into public.locations (id, code, name, full_address) values
  ('d9430000-0000-0000-0000-000000000001', 'T43-CANG', 'Cảng Cát Lái (thử 9043)', 'Cảng'),
  ('d9430000-0000-0000-0000-000000000002', 'T43-BAI', 'Bãi xe GHA (thử 9043)', 'KCN'),
  ('d9430000-0000-0000-0000-000000000003', 'T43-NGHIA', 'Kho Nghĩa Ghana (thử 9043)', 'KCN');
-- Đơn không chọn ô Kho GHA
insert into public.transport_orders (id, order_code, customer_id, payer_customer_id) values
  ('e9430000-0000-0000-0000-000000000001', 'T9043-1', 'c9430000-0000-0000-0000-000000000001', 'c9430000-0000-0000-0000-000000000001');
insert into public.shipments (id, shipment_code, order_id, pickup_at, pickup_location_id, delivery_location_id, status, sequence_in_order) values
  -- S1: cảng → bãi GHA (nhập), S2: bãi GHA → cảng (xuất), S3: cảng → kho không phải GHA, S4: hoàn thành trước mốc
  ('f9430000-0000-0000-0000-000000000001', 'T9043-S1', 'e9430000-0000-0000-0000-000000000001', now(), 'd9430000-0000-0000-0000-000000000001', 'd9430000-0000-0000-0000-000000000002', 'in_transit', 1),
  ('f9430000-0000-0000-0000-000000000002', 'T9043-S2', 'e9430000-0000-0000-0000-000000000001', now(), 'd9430000-0000-0000-0000-000000000002', 'd9430000-0000-0000-0000-000000000001', 'in_transit', 2),
  ('f9430000-0000-0000-0000-000000000003', 'T9043-S3', 'e9430000-0000-0000-0000-000000000001', now(), 'd9430000-0000-0000-0000-000000000001', 'd9430000-0000-0000-0000-000000000003', 'in_transit', 3),
  ('f9430000-0000-0000-0000-000000000004', 'T9043-S4', 'e9430000-0000-0000-0000-000000000001', now() - interval '3 days', 'd9430000-0000-0000-0000-000000000001', 'd9430000-0000-0000-0000-000000000002', 'in_transit', 4);
insert into public.shipment_items (shipment_id, line_no, product_id, item_code, quantity, unit)
select id, 1, 'a9430000-0000-0000-0000-000000000001', 'T43-PP', 24750, 'KG' from public.shipments where id::text like 'f9430000%';

-- Thủ kho (hàm nhắc chỉ trả về cho người có quyền kho)
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000e431', 'thukho9043@gha.test') on conflict do nothing;
update public.profiles set status = 'active' where id = '00000000-0000-0000-0000-00000000e431';
insert into public.user_roles (user_id, role_id) select '00000000-0000-0000-0000-00000000e431', id from public.roles where code = 'warehouse_keeper';
\set ASKHO 'select tests.login(''00000000-0000-0000-0000-00000000e431''); set role authenticated;'

select tests.assert(private.is_gha_location('d9430000-0000-0000-0000-000000000002'), '"Bãi xe GHA" là bãi GHA');
select tests.assert(not private.is_gha_location('d9430000-0000-0000-0000-000000000003'), '"Ghana" không phải bãi GHA');
select tests.assert((select kind from private.stock_target('f9430000-0000-0000-0000-000000000001')) = 'receipt', 'Điểm giao bãi GHA: nhập kho');
select tests.assert((select kind from private.stock_target('f9430000-0000-0000-0000-000000000002')) = 'issue', 'Điểm nhận bãi GHA: xuất kho');
select tests.assert((select kind from private.stock_target('f9430000-0000-0000-0000-000000000003')) is null, 'Không qua bãi GHA: không tính');

-- Chưa chọn GHA1 / GHA2: nằm trong danh sách nhắc, hoàn thành cũng chưa cộng tồn
:ASKHO
select tests.assert((select count(*) from public.stock_trips_needing_bin(500) where shipment_id::text like 'f9430000%') = 3, 'Nhắc chọn vị trí cho 3 chuyến qua bãi GHA (chưa hoàn thành)');
reset role;
update public.shipments set status = 'driver_completed', completed_at = now() where id = 'f9430000-0000-0000-0000-000000000001';
select tests.assert(not exists (select 1 from public.stock_entries where shipment_id = 'f9430000-0000-0000-0000-000000000001'), 'Chưa chọn vị trí: chưa lập phiếu');
:ASKHO
select tests.assert(exists (select 1 from public.stock_trips_needing_bin(500) where shipment_id = 'f9430000-0000-0000-0000-000000000001' and is_completed), 'Chuyến đã xong vẫn được nhắc');
reset role;
select tests.assert(exists (select 1 from public.stock_shipment_suggestions where shipment_id = 'f9430000-0000-0000-0000-000000000001' and needs_bin and kind = 'receipt'), 'Tab Chuyến qua kho: chưa chọn vị trí');

-- Chọn GHA1 trên chuyến: phiếu nhập tự lập, hết nhắc
update public.shipments set stock_bin_id = (select id from public.warehouse_bins where code = 'GHA1') where id = 'f9430000-0000-0000-0000-000000000001';
select tests.assert((select kind = 'receipt' and quantity = 24750 from public.stock_entries where shipment_id = 'f9430000-0000-0000-0000-000000000001'), 'Chọn GHA1: cộng tồn');
:ASKHO
select tests.assert(not exists (select 1 from public.stock_trips_needing_bin(500) where shipment_id = 'f9430000-0000-0000-0000-000000000001'), 'Đã lập phiếu: hết nhắc');
reset role;

-- Chuyến xuất từ bãi GHA, chọn GHA2 rồi hoàn thành: trừ tồn
update public.shipments set stock_bin_id = (select id from public.warehouse_bins where code = 'GHA2') where id = 'f9430000-0000-0000-0000-000000000002';
update public.shipments set status = 'driver_completed', completed_at = now() where id = 'f9430000-0000-0000-0000-000000000002';
select tests.assert((select kind = 'issue' and b.code = 'GHA2' from public.stock_entries e join public.warehouse_bins b on b.id = e.bin_id
  where e.shipment_id = 'f9430000-0000-0000-0000-000000000002'), 'Điểm nhận bãi GHA + GHA2: trừ tồn GHA2');

-- Chọn "Không qua kho GHA" trên đơn: không tính
update public.shipments set stock_kind = 'none' where id = 'f9430000-0000-0000-0000-000000000003';
update public.shipments set status = 'driver_completed', completed_at = now() where id = 'f9430000-0000-0000-0000-000000000003';
select tests.assert(not exists (select 1 from public.stock_entries where shipment_id = 'f9430000-0000-0000-0000-000000000003'), 'Không qua kho: không lập phiếu');

-- Hoàn thành trước mốc tồn kho: không tính ngược, không nhắc
update public.shipments set status = 'driver_completed', completed_at = now() - interval '2 days',
  stock_bin_id = (select id from public.warehouse_bins where code = 'GHA1') where id = 'f9430000-0000-0000-0000-000000000004';
select tests.assert(not exists (select 1 from public.stock_entries where shipment_id = 'f9430000-0000-0000-0000-000000000004'), 'Trước mốc tồn kho: không cập nhật ngược');
update public.shipments set stock_bin_id = null where id = 'f9430000-0000-0000-0000-000000000004';
:ASKHO
select tests.assert(not exists (select 1 from public.stock_trips_needing_bin(500) where shipment_id = 'f9430000-0000-0000-0000-000000000004'), 'Trước mốc tồn kho: không nhắc');
reset role;

-- Không có quyền kho: không thấy gì
select set_config('request.jwt.claim.sub', '', false);
select tests.assert((select count(*) from public.stock_trips_needing_bin(500)) = 0, 'Không đăng nhập / không có quyền kho: không trả về');
delete from public.stock_entries where product_id = 'a9430000-0000-0000-0000-000000000001';
update public.system_settings s set value = t.value from t_old t where s.key = 'inventory.auto_from';
