-- =============================================================================
-- Kiểm thử 9071: Tuyến đường kèm Mã giao hàng, điểm không có mã hiện như cũ, quyền xem giữ nguyên
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null
reset role;
insert into public.customers (id, code, name) values ('c9710000-0000-0000-0000-000000000001', 'T971-A', 'Khách 9071');
insert into public.locations (id, code, name, full_address, customer_id, delivery_code) values
  ('d9710000-0000-0000-0000-000000000001', 'T971-1', 'Cảng 9071', 'Q1', null, null),
  ('d9710000-0000-0000-0000-000000000002', 'T971-2', 'Kho có mã', 'Q2', 'c9710000-0000-0000-0000-000000000001', 'VAP-01'),
  ('d9710000-0000-0000-0000-000000000003', 'T971-3', 'Kho không mã', 'Q3', 'c9710000-0000-0000-0000-000000000001', null),
  ('d9710000-0000-0000-0000-000000000004', 'T971-4', 'Depot 9071', 'Q4', null, null);
insert into public.transport_orders (id, order_code, customer_id, payer_customer_id) values ('e9710000-0000-0000-0000-000000000001', 'T971-O', 'c9710000-0000-0000-0000-000000000001', 'c9710000-0000-0000-0000-000000000001');
insert into public.shipments (id, shipment_code, sequence_in_order, order_id, pickup_at, pickup_location_id, delivery_location_id, empty_return_location_id, unit_price, pricing_unit, quantity, requires_loading)
select ('f9710000-0000-0000-0000-00000000000' || i)::uuid, 'T971-S' || i, i, 'e9710000-0000-0000-0000-000000000001', '2027-06-01 08:00+07', 'd9710000-0000-0000-0000-000000000001',
       ('d9710000-0000-0000-0000-00000000000' || (i + 1))::uuid, 'd9710000-0000-0000-0000-000000000004', 1000000, 'trip', 1, true
from generate_series(1, 2) i;

select tests.assert((select route_label || '|' || delivery_name || '|' || delivery_code from public.shipment_list where shipment_code = 'T971-S1') = 'Cảng 9071 → Kho có mã (VAP-01)|Kho có mã|VAP-01', 'shipment_list: tuyến kèm mã, tên điểm giao giữ nguyên');
select tests.assert((select route_label from public.shipment_list where shipment_code = 'T971-S2') = 'Cảng 9071 → Kho không mã', 'Điểm không có mã hiện như cũ');
select tests.login('00000000-0000-0000-0000-0000000000a1');
select tests.assert((select route_label from public.report_missing_fees where shipment_code = 'T971-S1') = 'Cảng 9071 → Kho có mã (VAP-01) → Depot 9071', 'Phí chưa nhập: đủ 3 điểm kèm mã');
select tests.assert((select route_label from public.report_loading_trips where shipment_code = 'T971-S1') = 'Cảng 9071 → Kho có mã (VAP-01) → Depot 9071', 'Bốc xếp: đủ 3 điểm kèm mã');
select tests.assert((select route_label from public.report_loading_trips where shipment_code = 'T971-S2') = 'Cảng 9071 → Kho không mã → Depot 9071', 'Bốc xếp: không mã hiện như cũ');
reset role;
-- Thay view không được làm mất tùy chọn bảo mật
select tests.assert((select bool_and(reloptions @> array['security_invoker=true']) from pg_class where oid in ('public.shipment_list'::regclass, 'public.report_loading_trips'::regclass, 'public.report_missing_fees'::regclass)), 'security_invoker giữ nguyên');
select tests.assert((select bool_and(reloptions @> array['security_barrier=true']) from pg_class where oid in ('public.statement_shipment_list'::regclass, 'public.customer_trip_list'::regclass)), 'security_barrier giữ nguyên');
select tests.assert((select count(*) from pg_proc where prosrc like '%route_label(pl.name, dl.name, el.name)%') = 0, 'Hàm báo cáo đều kèm mã');
\o
\echo 'TẤT CẢ KIỂM THỬ TUYẾN ĐƯỜNG KÈM MÃ GIAO HÀNG ĐỀU ĐẠT'
