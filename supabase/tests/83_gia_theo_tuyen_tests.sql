-- =============================================================================
-- Kiểm thử 9076: giá theo tuyến, tự nhập cước thu khách và cước trả 3PL
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null
reset role;
create temp table t_gt (k text primary key, v text);
grant all on t_gt to anon, authenticated;
create or replace function pg_temp.v(key text) returns text language sql as $$ select v from t_gt where k = key $$;
create or replace function pg_temp.id(key text) returns uuid language sql as $$ select v::uuid from t_gt where k = key $$;
select tests.assert((select count(*) from public.route_rates) = 0, 'Chưa có giá theo tuyến');

insert into public.locations (code, name, full_address) select c, n, n from (values ('GTA', 'Cảng GT (kiểm thử)'), ('GTB', 'Kho GT (kiểm thử)'), ('GTC', 'Kho GT 2 (kiểm thử)'), ('GTD1', 'Depot GT 1'), ('GTD2', 'Depot GT 2')) x(c, n);
insert into public.locations (code, name, full_address, parent_location_id, delivery_code) select 'GTBM', 'Mã GT', 'Mã GT', id, 'GT-MA1' from public.locations where code = 'GTB';
insert into t_gt select lower(code), id::text from public.locations where code like 'GT%';
insert into public.customers (code, name) values ('KHGT', 'Khách GT (kiểm thử)');
insert into t_gt select 'kh', id::text from public.customers where code = 'KHGT';
insert into public.suppliers (code, name, fuel_support_pct) values ('NXGT1', 'Nhà xe GT1', 10), ('NXGT2', 'Nhà xe GT2', null);
insert into t_gt select lower(code), id::text from public.suppliers where code like 'NXGT%';
insert into t_gt select 'truck', id::text from public.vehicle_types where code = 'XT5T';
insert into t_gt select 'tractor', id::text from public.vehicle_types where code = 'DK';
insert into public.transport_orders (customer_id, payer_customer_id, order_date) values (pg_temp.id('kh'), pg_temp.id('kh'), current_date);
insert into t_gt select 'o', id::text from public.transport_orders where customer_id = pg_temp.id('kh');

create or replace function pg_temp.trip(key text, pk text, dl text, em text, vt text, price numeric, days int, fuel numeric default null) returns void language plpgsql as $$
declare x uuid;
begin
  insert into public.shipments (order_id, sequence_in_order, pickup_at, pickup_location_id, delivery_location_id, empty_return_location_id, vehicle_type_id, unit_price, pricing_unit, quantity, fuel_support_rate, fuel_support_base)
  values (pg_temp.id('o'), (select coalesce(max(sequence_in_order), 0) + 1 from public.shipments where order_id = pg_temp.id('o')), now() - days * interval '1 day',
          pg_temp.id(pk), pg_temp.id(dl), pg_temp.id(em), pg_temp.id(vt), price, 'trip', 1, fuel, case when fuel is not null then 'freight_revenue' end) returning id into x;
  insert into t_gt values (key, x::text);
end $$;
create or replace function pg_temp.kg(key text, kg numeric) returns void language sql as $$
  insert into public.shipment_items (shipment_id, line_no, item_name, quantity, unit, weight_kg)
  select pg_temp.id(key), coalesce(max(line_no), 0) + 1, 'Hạt nhựa', kg, 'KG', kg from public.shipment_items where shipment_id = pg_temp.id(key) $$;
create or replace function pg_temp.price(key text) returns numeric language sql as $$ select unit_price from public.shipments where id = pg_temp.id(key) $$;

-- Chuyến đã chạy: cont 2 giá (2,000,000 rồi 2,200,000), hạ rỗng khác 2,500,000; xe tải 4 tấn 900,000, 7 tấn 1,400,000
select pg_temp.trip('h1', 'gta', 'gtb', 'gtd1', 'tractor', 2000000, 20, 12);
select pg_temp.trip('h2', 'gta', 'gtbm', 'gtd1', 'tractor', 2200000, 10, 20);
select pg_temp.trip('h3', 'gta', 'gtb', 'gtd2', 'tractor', 2500000, 9, 20);
select pg_temp.trip('h4', 'gta', 'gtc', null, 'truck', 900000, 8);
select pg_temp.trip('h5', 'gta', 'gtc', null, 'truck', 1400000, 7);
select pg_temp.kg('h4', 4000); select pg_temp.kg('h5', 7000);
select tests.assert(pg_temp.price('h4') = 900000, 'Giá gõ tay giữ nguyên khi nhập trọng tải');
select tests.login('00000000-0000-0000-0000-0000000000a1');
set role authenticated;
select public.set_shipment_carrier_costs(pg_temp.id('h1'), pg_temp.id('nxgt1'), '[{"kind":"freight","quantity":1,"unit_price":1700000,"fuel_pct":10}]');
select public.set_shipment_carrier_costs(pg_temp.id('h2'), pg_temp.id('nxgt1'), '[{"kind":"freight","quantity":1,"unit_price":1800000,"fuel_pct":10}]');
select public.set_shipment_carrier_costs(pg_temp.id('h5'), pg_temp.id('nxgt2'), '[{"kind":"freight","quantity":7,"unit_price":150000}]');
reset role;
alter table public.shipments disable trigger user;
update public.shipments set status = 'driver_completed' where order_id = pg_temp.id('o');
alter table public.shipments enable trigger user;

-- Lập bảng giá
set role authenticated;
select tests.assert((select last_price = 2200000 and common_price = 2000000 and price_count = 2 and trip_count = 2 and current_id is null
  from public.route_rates_from_trips(current_date - 30, current_date) where rate_kind = 'customer' and customer_id = pg_temp.id('kh') and empty_return_location_id = pg_temp.id('gtd1')),
  'Mã giao hàng gộp về Địa điểm; giá gần nhất 2,200,000, báo có 2 mức giá');
select tests.assert((select last_price = 150000 and pricing_unit = 'ton' and max_tons is null from public.route_rates_from_trips(current_date - 30, current_date) where supplier_id = pg_temp.id('nxgt2')),
  'Cước 3PL có SL = số tấn là giá theo tấn');
select public.save_route_rates((select jsonb_agg(to_jsonb(r) || jsonb_build_object('unit_price', r.last_price)) from public.route_rates_from_trips(current_date - 30, current_date) r
  where customer_id = pg_temp.id('kh') or supplier_id in (pg_temp.id('nxgt1'), pg_temp.id('nxgt2'))));
select tests.assert((select count(*) from public.route_rates) = 6, '4 tuyến thu khách + 2 tuyến 3PL');
select public.save_route_rates((select jsonb_agg(to_jsonb(r) || jsonb_build_object('unit_price', r.last_price)) from public.route_rates_from_trips(current_date - 30, current_date) r
  where customer_id = pg_temp.id('kh') or supplier_id in (pg_temp.id('nxgt1'), pg_temp.id('nxgt2'))));
select tests.assert((select count(*) from public.route_rates) = 6, 'Ghi lại không nhân đôi');
reset role;

-- Tự nhập cước thu khách
select pg_temp.trip('n1', 'gta', 'gtbm', 'gtd1', 'tractor', 0, 0);
select tests.assert((select unit_price = 2200000 and fuel_support_rate = 20 and fuel_support_amount = 440000 and auto_rate_price = 2200000 from public.shipments where id = pg_temp.id('n1')),
  'Chuyến mới tự có giá 2,200,000 và 20% dầu của chuyến gần nhất');
select pg_temp.trip('n2', 'gta', 'gtb', null, 'tractor', 0, 0);
select tests.assert(pg_temp.price('n2') = 0, 'Chưa có hạ rỗng mà tuyến có nhiều giá: để trống, không đoán');
update public.shipments set empty_return_location_id = pg_temp.id('gtd2') where id = pg_temp.id('n2');
select tests.assert(pg_temp.price('n2') = 2500000, 'Chọn hạ rỗng thì có giá đúng depot');
update public.shipments set empty_return_location_id = pg_temp.id('gtd1') where id = pg_temp.id('n2');
select tests.assert(pg_temp.price('n2') = 2200000, 'Đổi hạ rỗng thì giá tự lấy đổi theo');
update public.shipments set unit_price = 2300000 where id = pg_temp.id('n2');
update public.shipments set empty_return_location_id = pg_temp.id('gtd2') where id = pg_temp.id('n2');
select tests.assert(pg_temp.price('n2') = 2300000, 'Đã sửa tay thì không tự đổi nữa');
select pg_temp.trip('n3', 'gta', 'gtb', 'gtd1', 'tractor', 2100000, 0);
select tests.assert(pg_temp.price('n3') = 2100000, 'Giá gõ lúc tạo được giữ');
update public.shipments set unit_price = 0 where id = pg_temp.id('n1');
update public.shipments set notes = 'x' where id = pg_temp.id('n1');
select tests.assert(pg_temp.price('n1') = 0, 'Người dùng xóa giá thì không tự điền lại');
-- Đổi tuyến sang tuyến chưa có giá: giá tự lấy cũ bị bỏ
select pg_temp.trip('n4', 'gta', 'gtb', 'gtd1', 'tractor', 0, 0);
update public.shipments set pickup_location_id = pg_temp.id('gtc') where id = pg_temp.id('n4');
select tests.assert(pg_temp.price('n4') = 0, 'Đổi sang tuyến chưa có giá thì về Chưa có giá');

-- Xe tải theo trọng tải
select pg_temp.trip('x1', 'gta', 'gtc', null, 'truck', 0, 0);
select tests.assert(pg_temp.price('x1') = 0, 'Xe tải chưa có số tấn, nhiều giá: để trống');
select pg_temp.kg('x1', 4500);
select tests.assert(pg_temp.price('x1') = 900000, '4.5 tấn: giá bậc 3.5-5 tấn');
select pg_temp.kg('x1', 3000);
select tests.assert(pg_temp.price('x1') = 1400000, 'Thêm hàng thành 7.5 tấn: giá bậc 6-8 tấn');
select pg_temp.kg('x1', 4000);
select tests.assert(pg_temp.price('x1') = 0, '11.5 tấn chưa có giá: không giữ giá sai bậc');

-- Tự nhập cước 3PL
update public.shipments set carrier_supplier_id = pg_temp.id('nxgt1') where id = pg_temp.id('n3');
select tests.assert((select quantity = 1 and unit_price = 1800000 and fuel_pct = 10 and amount = 1980000 from public.shipment_carrier_costs where shipment_id = pg_temp.id('n3')), 'Chọn nhà xe thì có cước 3PL kèm % dầu');
select tests.assert((select amount from public.payables where shipment_id = pg_temp.id('n3') and kind = 'carrier' and status <> 'cancelled') = 1980000, 'Công nợ nhà xe cập nhật');
update public.shipments set carrier_supplier_id = pg_temp.id('nxgt2') where id = pg_temp.id('n3');
select tests.assert(not exists (select 1 from public.shipment_carrier_costs where shipment_id = pg_temp.id('n3'))
  and not exists (select 1 from public.payables where shipment_id = pg_temp.id('n3') and kind = 'carrier' and status <> 'cancelled'), 'Đổi sang nhà xe chưa có giá: bỏ cước tự điền của nhà xe cũ');
set role authenticated;
select public.set_shipment_carrier_costs(pg_temp.id('n3'), pg_temp.id('nxgt1'), '[{"kind":"freight","quantity":1,"unit_price":1650000}]');
reset role;
update public.shipments set empty_return_location_id = pg_temp.id('gtd2') where id = pg_temp.id('n3');
select tests.assert((select amount from public.shipment_carrier_costs where shipment_id = pg_temp.id('n3')) = 1650000, 'Cước 3PL gõ tay không bị đổi');
-- Giá 3PL theo tấn
select pg_temp.trip('x2', 'gta', 'gtc', null, 'truck', 0, 0);
update public.shipments set carrier_supplier_id = pg_temp.id('nxgt2') where id = pg_temp.id('x2');
select tests.assert(not exists (select 1 from public.shipment_carrier_costs where shipment_id = pg_temp.id('x2')), 'Giá theo tấn chờ có trọng tải');
select pg_temp.kg('x2', 4000);
select tests.assert((select quantity = 4 and amount = 600000 from public.shipment_carrier_costs where shipment_id = pg_temp.id('x2')), '4 tấn × 150,000');
-- Lưu lại chi phí 3PL cùng đơn giá thì vẫn là giá tự lấy; xóa dòng cước thì không điền lại
set role authenticated;
select public.set_shipment_carrier_costs(pg_temp.id('x2'), pg_temp.id('nxgt2'), '[]');
reset role;
select pg_temp.kg('x2', 500);
select tests.assert(not exists (select 1 from public.shipment_carrier_costs where shipment_id = pg_temp.id('x2')), 'Người dùng xóa cước 3PL thì không tự điền lại');

-- Ghép chung xe: cước 3PL tự điền chỉ còn ở chuyến đầu
select pg_temp.trip('g1', 'gta', 'gtb', 'gtd1', 'tractor', 0, 0);
select pg_temp.trip('g2', 'gta', 'gtb', 'gtd1', 'tractor', 0, 0);
update public.shipments set carrier_supplier_id = pg_temp.id('nxgt1') where id in (pg_temp.id('g1'), pg_temp.id('g2'));
select tests.assert((select count(*) from public.shipment_carrier_costs where shipment_id in (pg_temp.id('g1'), pg_temp.id('g2'))) = 2, 'Chưa ghép: mỗi chuyến một cước');
update public.shipments set load_group_id = pg_temp.id('g1') where id in (pg_temp.id('g1'), pg_temp.id('g2'));
select private.load_group_normalize(pg_temp.id('g1'));
select tests.assert((select count(*) from public.shipment_carrier_costs where shipment_id in (pg_temp.id('g1'), pg_temp.id('g2'))) = 1
  and (select sum(unit_price) from public.shipments where id in (pg_temp.id('g1'), pg_temp.id('g2'))) = 2200000, 'Ghép xe: một cước khách, một cước 3PL');

-- Chuyến còn trống: xem trước và điền
update public.route_rates set status = 'inactive';
select pg_temp.trip('p1', 'gta', 'gtb', 'gtd1', 'tractor', 0, 0);
update public.shipments set carrier_supplier_id = pg_temp.id('nxgt1') where id = pg_temp.id('p1');
select tests.assert(pg_temp.price('p1') = 0, 'Giá ngừng dùng thì không tự điền');
update public.route_rates set status = 'active';
set role authenticated;
select tests.assert((select need_customer and need_carrier and customer_price = 2200000 and carrier_price = 1800000 from public.route_rate_pending(current_date - 1, current_date + 1) where id = pg_temp.id('p1')), 'Xem trước giá sẽ điền');
insert into t_gt select 'ap', public.apply_route_rates(array[pg_temp.id('p1')])::text;
select tests.assert(pg_temp.v('ap')::jsonb = '{"customer":1,"carrier":1,"errors":[]}', 'Điền được cả hai bên');
select tests.assert((select (r -> 'customer' ->> 'unit_price')::numeric = 2200000 and (r -> 'carrier' ->> 'fuel_pct')::numeric = 10
  from (select public.suggest_route_rates(pg_temp.id('kh'), pg_temp.id('nxgt1'), pg_temp.id('gta'), pg_temp.id('gtb'), pg_temp.id('gtd1')) r) z), 'Gợi ý trên form tạo đơn');
reset role;

-- Quyền: tài xế và khách hàng không thấy; điều phối xem được, không sửa được
select tests.login('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
select tests.assert((select count(*) from public.route_rates) = 0, 'Tài xế không thấy bảng giá');
select tests.assert_fails($$select * from public.route_rates_from_trips(current_date, current_date)$$, 'Tài xế không lấy được giá');
select tests.assert_fails($$select * from public.shipment_auto_carrier_rates$$, 'Không đọc được bảng giá 3PL tự điền');
reset role;
insert into public.user_roles (user_id, role_id) select '00000000-0000-0000-0000-00000000c918', id from public.roles where code = 'dispatcher' on conflict do nothing;
select tests.login('00000000-0000-0000-0000-00000000c918');
set role authenticated;
select tests.assert((select count(*) from public.route_rates) = 0, 'Tài khoản khách hàng không thấy giá nội bộ');
select tests.assert(public.suggest_route_rates(pg_temp.id('kh'), pg_temp.id('nxgt1'), pg_temp.id('gta'), pg_temp.id('gtb')) = '{}', 'Khách hàng không nhận gợi ý giá');
select tests.assert_fails($$select * from public.route_rate_pending(current_date, current_date)$$, 'Khách hàng không xem được chuyến chờ giá');
reset role;
select tests.login('00000000-0000-0000-0000-0000000000a1');
delete from public.user_roles where user_id = '00000000-0000-0000-0000-00000000c918' and role_id = (select id from public.roles where code = 'dispatcher');
delete from public.route_rates;

\o
select 'TẤT CẢ KIỂM THỬ GIÁ THEO TUYẾN ĐỀU ĐẠT' as ket_qua;
