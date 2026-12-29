-- =============================================================================
-- Kiểm thử 9072: nhiều Mã giao hàng dưới một Địa điểm; giá, lương, tuyến theo Địa điểm; địa chỉ theo mã
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null
reset role;
insert into public.customers (id, code, name) values ('c9720000-0000-0000-0000-000000000001', 'T972-A', 'Khách 9072');
insert into public.locations (id, code, name, full_address, customer_id) values
  ('d9720000-0000-0000-0000-000000000001', 'T972-1', 'Cảng 9072', 'Q1', null),
  ('d9720000-0000-0000-0000-000000000002', 'T972-2', 'TOPSAIL 9072', 'VP', 'c9720000-0000-0000-0000-000000000001');
insert into public.locations (id, code, full_address, delivery_code, parent_location_id) values
  ('d9720000-0000-0000-0000-000000000003', 'T972-3', 'Địa chỉ BB', 'TS-BB', 'd9720000-0000-0000-0000-000000000002'),
  ('d9720000-0000-0000-0000-000000000004', 'T972-4', 'Địa chỉ TL', 'TS-TL', 'd9720000-0000-0000-0000-000000000002');
insert into public.locations (id, code, name, full_address, delivery_code) values
  ('d9720000-0000-0000-0000-000000000005', 'T972-5', 'Kho cũ 9072', 'Q5', 'CU-01');
select tests.assert((select bool_and(name = 'TOPSAIL 9072' and customer_id = 'c9720000-0000-0000-0000-000000000001' and is_sub_location) from public.locations where code in ('T972-3', 'T972-4')), 'Mã lấy tên + khách của Địa điểm');
select tests.assert((select parent_location_id = id and not is_sub_location from public.locations where code = 'T972-5'), 'Mã đặt ngay trên địa điểm');
update public.locations set name = 'TOPSAIL MỚI' where code = 'T972-2';
select tests.assert((select count(*) from public.locations where name = 'TOPSAIL MỚI') = 3, 'Đổi tên Địa điểm thì các mã đổi theo');
-- Chọn mã làm Địa điểm: tự lấy Địa điểm gốc
update public.locations set parent_location_id = 'd9720000-0000-0000-0000-000000000003' where code = 'T972-5';
select tests.assert((select parent_location_id = 'd9720000-0000-0000-0000-000000000002' and name = 'TOPSAIL MỚI' from public.locations where code = 'T972-5'), 'Mã cũ chuyển vào Địa điểm');
do $$ begin
  begin
    insert into public.locations (code, full_address, delivery_code, parent_location_id) values ('T972-6', 'x', 'ts-bb', 'd9720000-0000-0000-0000-000000000002');
    raise exception 'KHÔNG CHẶN TRÙNG';
  exception when unique_violation then null; end;
  begin
    update public.locations set delivery_code = 'X', parent_location_id = 'd9720000-0000-0000-0000-000000000001' where code = 'T972-2';
    raise exception 'KHÔNG CHẶN CHUYỂN';
  exception when invalid_parameter_value then null; end;
end $$;
-- Bảng giá, tuyến đường theo Địa điểm
insert into public.routes (code, name, pickup_location_id, delivery_location_id) values ('T972-R', 'Tuyến 9072', 'd9720000-0000-0000-0000-000000000001', 'd9720000-0000-0000-0000-000000000002');
insert into public.transport_price_lists (code, customer_id, pickup_location_id, delivery_location_id, unit_price, pricing_unit, effective_from)
  values ('T972-P', 'c9720000-0000-0000-0000-000000000001', 'd9720000-0000-0000-0000-000000000001', 'd9720000-0000-0000-0000-000000000002', 1234000, 'trip', '2020-01-01');
insert into public.trip_pay_rates (name, location_a_id, location_b_id, amount, effective_from) values ('T972', 'd9720000-0000-0000-0000-000000000001', 'd9720000-0000-0000-0000-000000000002', 555000, '2020-01-01');
select tests.assert((select unit_price from private.price_candidates('c9720000-0000-0000-0000-000000000001', 'd9720000-0000-0000-0000-000000000001', 'd9720000-0000-0000-0000-000000000003', null, '2027-01-01') limit 1) = 1234000, 'Giá của Địa điểm áp cho mã');
select tests.assert((select amount from private.trip_pay_rate_for(null, 'd9720000-0000-0000-0000-000000000001', 'd9720000-0000-0000-0000-000000000003', null, '2027-01-01')) = 555000, 'Lương chuyến theo Địa điểm');
insert into public.transport_orders (id, order_code, customer_id, payer_customer_id) values ('e9720000-0000-0000-0000-000000000001', 'T972-O', 'c9720000-0000-0000-0000-000000000001', 'c9720000-0000-0000-0000-000000000001');
insert into public.shipments (id, shipment_code, sequence_in_order, order_id, pickup_at, pickup_location_id, delivery_location_id, unit_price, pricing_unit, quantity)
  values ('f9720000-0000-0000-0000-000000000001', 'T972-S1', 1, 'e9720000-0000-0000-0000-000000000001', '2027-06-01 08:00+07', 'd9720000-0000-0000-0000-000000000001', 'd9720000-0000-0000-0000-000000000003', 1000000, 'trip', 1);
select tests.assert((select route_label from public.shipment_list where shipment_code = 'T972-S1') = 'Cảng 9072 → TOPSAIL MỚI (TS-BB)', 'Tuyến đường: Địa điểm (mã)');
update public.locations set company_name = 'Công ty Topsail' where code = 'T972-2';
select tests.assert((select n ->> 'delivery_name' = 'TOPSAIL MỚI (TS-BB)' and n ->> 'delivery_address' = 'Địa chỉ BB' and n ->> 'delivery_company' = 'Công ty Topsail' from (select private.delivery_note_json('f9720000-0000-0000-0000-000000000001') n) x), 'Phiếu giao hàng lấy địa chỉ của mã');
select tests.login('00000000-0000-0000-0000-0000000000a1');
select tests.assert((select x #>> '{route,name}' = 'Tuyến 9072' and x #>> '{candidates,0,code}' = 'T972-P'
  from (select public.quote_shipment('c9720000-0000-0000-0000-000000000001', 'd9720000-0000-0000-0000-000000000001', 'd9720000-0000-0000-0000-000000000004', null, '2027-01-01') x) q), 'Tạo đơn chọn mã: ra tuyến + bảng giá của Địa điểm');
select tests.assert((select count(*) from public.find_price_lists('c9720000-0000-0000-0000-000000000001', 'd9720000-0000-0000-0000-000000000001', 'd9720000-0000-0000-0000-000000000004', null, '2027-01-01') where code = 'T972-P') = 1, 'Tra giá theo mã');
select count(*) from public.route_pay_gaps(365);
select count(*) from public.container_prices_from_trips('2026-01-01', '2028-01-01', null);
reset role;
\o
\echo 'TẤT CẢ KIỂM THỬ MÃ GIAO HÀNG THEO ĐỊA ĐIỂM ĐỀU ĐẠT'
