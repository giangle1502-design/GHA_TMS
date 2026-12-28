-- =============================================================================
-- Kiểm thử 9069: Lệnh lấy cont trên chuyến, dùng chung cho các chuyến ghép một xe
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null
reset role;
insert into public.customers (id, code, name) values ('c9690000-0000-0000-0000-000000000001', 'T969-KH', 'Khách thử 9069');
insert into public.locations (id, code, name, full_address) values ('d9690000-0000-0000-0000-000000000001', 'T969-A', 'Cảng 9069', 'Q2'), ('d9690000-0000-0000-0000-000000000002', 'T969-B', 'Kho 9069', 'Q9');
insert into public.vehicles (id, code, plate_number) values ('a9690000-0000-0000-0000-000000000001', 'T969-X1', '61H96901');
insert into public.transport_orders (id, order_code, customer_id, payer_customer_id) values ('e9690000-0000-0000-0000-000000000001', 'T969-1', 'c9690000-0000-0000-0000-000000000001', 'c9690000-0000-0000-0000-000000000001');
insert into public.shipments (id, shipment_code, sequence_in_order, order_id, pickup_at, pickup_location_id, delivery_location_id, unit_price, pricing_unit, quantity, vehicle_id, container_no)
select ('f9690000-0000-0000-0000-00000000000' || i)::uuid, 'T969-S' || i, i, 'e9690000-0000-0000-0000-000000000001', '2027-06-01 08:00+07', 'd9690000-0000-0000-0000-000000000001', 'd9690000-0000-0000-0000-000000000002', 1000000, 'trip', 1, 'a9690000-0000-0000-0000-000000000001', 'CXDU2283489'
from generate_series(1, 3) i;

select tests.login('00000000-0000-0000-0000-0000000000d1'); -- điều phối
set role authenticated;
update public.shipments set container_order_no = '7D9A21', container_no = 'CXDU2283488' where id = 'f9690000-0000-0000-0000-000000000002';
select tests.assert((select container_order_no || container_no from public.shipments where id = 'f9690000-0000-0000-0000-000000000002') = '7D9A21CXDU2283488', 'Điều phối lưu lệnh và sửa số cont cùng lúc');
select tests.assert((select container_order_no from public.shipments where id = 'f9690000-0000-0000-0000-000000000001') is null, 'Chuyến không ghép xe thì không bị chép lệnh');
select public.set_shipment_load_group(array['f9690000-0000-0000-0000-000000000001', 'f9690000-0000-0000-0000-000000000002']::uuid[]);
select tests.assert((select container_order_no from public.shipments where id = 'f9690000-0000-0000-0000-000000000001') = '7D9A21', 'Ghép chung xe: chuyến chưa có lệnh lấy lệnh của nhóm');
update public.shipments set container_order_no = 'ITC26121896380-002', container_no = 'SEKU5498688' where id = 'f9690000-0000-0000-0000-000000000001';
select tests.assert((select container_order_no || container_no from public.shipments where id = 'f9690000-0000-0000-0000-000000000002') = 'ITC26121896380-002SEKU5498688', 'Sửa lệnh, số cont ở một chuyến: chuyến ghép cùng xe đổi theo');
update public.shipments set container_order_no = null where id = 'f9690000-0000-0000-0000-000000000002';
select tests.assert((select count(*) from public.shipments where order_id = 'e9690000-0000-0000-0000-000000000001' and container_order_no is not null) = 0, 'Xóa lệnh thì cả nhóm trống');
reset role;
\o
\echo 'TẤT CẢ KIỂM THỬ LỆNH LẤY CONT ĐỀU ĐẠT'
