-- =============================================================================
-- Kiểm thử 9074: phí dịch vụ GHA thu nhà xe 3PL, công nợ và lời/lỗ theo số thực trả
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null
reset role;
create temp table t_sv (k text primary key, v text);
grant all on t_sv to anon, authenticated;
create or replace function pg_temp.v(key text) returns text language sql as $$ select v from t_sv where k = key $$;
insert into public.suppliers (code, name) values ('NXSV1', 'Nhà xe phí DV (kiểm thử)'), ('NXSV2', 'Nhà xe không phí (kiểm thử)');
insert into t_sv select 'sp1', id::text from public.suppliers where code = 'NXSV1';
insert into t_sv select 'sp2', id::text from public.suppliers where code = 'NXSV2';
insert into t_sv select 'tk', t.id::text from public.fee_types t join public.fee_groups g on g.id = t.fee_group_id
  where g.report_role = 'freight' and t.is_active limit 1;
select tests.assert(pg_temp.v('tk') is not null, 'Có loại phí nhóm Phí vận chuyển');
insert into t_sv select 's' || row_number() over (order by s.id), s.id::text from (
  select id from public.shipments s where status in ('in_transit', 'driver_completed', 'closed') and carrier_supplier_id is null
    and not exists (select 1 from public.shipment_carrier_costs c where c.shipment_id = s.id) and pickup_at is not null limit 3) s;
select tests.assert(pg_temp.v('s3') is not null, 'Có ba chuyến để kiểm thử');
insert into t_sv select 'd', to_char((min(pickup_at) at time zone 'Asia/Ho_Chi_Minh')::date, 'YYYY-MM-DD') from public.shipments where id in (pg_temp.v('s1')::uuid, pg_temp.v('s2')::uuid, pg_temp.v('s3')::uuid);
insert into t_sv select 'p0', profit::text from (select 0 as profit) z;

select tests.login('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
-- Cước 3,000,000 + 10% dầu = 3,300,000; phụ thu 260,000; chi hộ 1,782,000; neo khác 100,000 (không tính phí)
insert into t_sv select 'lines', jsonb_build_array(
  jsonb_build_object('kind', 'freight', 'quantity', 1, 'unit_price', 3000000, 'fuel_pct', 10),
  jsonb_build_object('kind', 'other', 'fee_type_id', pg_temp.v('tk'), 'amount', 260000),
  jsonb_build_object('kind', 'pass_through', 'description', 'Phí hạ', 'amount', 1782000),
  jsonb_build_object('kind', 'other', 'description', 'Bồi dưỡng', 'amount', 100000))::text;
select public.set_shipment_carrier_costs(pg_temp.v('s1')::uuid, pg_temp.v('sp1')::uuid, pg_temp.v('lines')::jsonb);
select public.set_shipment_carrier_costs(pg_temp.v('s2')::uuid, pg_temp.v('sp1')::uuid, pg_temp.v('lines')::jsonb);
select public.set_shipment_carrier_costs(pg_temp.v('s3')::uuid, pg_temp.v('sp2')::uuid, pg_temp.v('lines')::jsonb);
reset role;
select tests.assert((select count(*) from public.shipment_carrier_service_fees) = 0
  and (select amount from public.payables where shipment_id = pg_temp.v('s1')::uuid and kind = 'carrier') = 5442000, 'Chưa khai % thì công nợ như cũ');
insert into t_sv select 'cost0', private.shipment_carrier_profit_cost(pg_temp.v('s1')::uuid)::text;
-- Chuyến 2 đã trả đủ theo số cũ
select tests.login('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
select public.record_debt_payment('payable', (select id from public.payables where shipment_id = pg_temp.v('s2')::uuid and kind = 'carrier'), 5442000, null, null, 'SV1');
reset role;

select tests.login('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
insert into t_sv select 'r1', public.save_carrier_service_fee_rate(pg_temp.v('sp1')::uuid, pg_temp.v('d')::date, 8)::text;
select tests.assert((pg_temp.v('r1')::jsonb ->> 'updated')::int = 1 and jsonb_array_length(pg_temp.v('r1')::jsonb -> 'kept') = 1, 'Chuyến đã trả đủ được giữ nguyên và báo lại');
select tests.assert((select pct = 8 and base_amount = 3560000 and amount = 284800 and not is_manual from public.shipment_carrier_service_fees where shipment_id = pg_temp.v('s1')::uuid),
  '8% trên cước gồm dầu + phụ thu, không tính chi hộ và chi phí khác');
select tests.assert_fails($$select public.save_carrier_service_fee_rate(pg_temp.v('sp1')::uuid, pg_temp.v('d')::date, 9)$$, 'Trùng ngày áp dụng bị chặn');
select tests.assert_fails($$insert into public.carrier_service_fee_rates (supplier_id, from_date, pct) values (pg_temp.v('sp1')::uuid, '2020-01-01', 1)$$, 'Không ghi thẳng vào bảng');
reset role;
select tests.assert((select amount from public.payables where shipment_id = pg_temp.v('s1')::uuid and kind = 'carrier' and status <> 'cancelled') = 5157200, 'Công nợ = số thực trả');
select tests.assert((select amount = 5442000 and status = 'paid' from public.payables where shipment_id = pg_temp.v('s2')::uuid and kind = 'carrier'), 'Chuyến đã trả đủ không đổi');
select tests.assert((select amount from public.payables where shipment_id = pg_temp.v('s3')::uuid and kind = 'carrier') = 5442000, 'Nhà xe khác không bị trừ');
select tests.assert(private.shipment_carrier_profit_cost(pg_temp.v('s1')::uuid) = pg_temp.v('cost0')::numeric - 284800, 'Lời/lỗ tính theo chi phí thực trả');

select tests.login('00000000-0000-0000-0000-0000000000c1');
set role authenticated;
select tests.assert((select carrier_total = 5157200 and remaining_amount = 5157200 and margin = revenue - (3300000 + 260000 + 100000 - 284800)
  from public.report_carrier_trips where id = pg_temp.v('s1')::uuid), 'Báo cáo 3PL theo số thực trả');
select tests.assert((select sum(amount) from public.report_spending_lines where source = 'carrier' and not is_pass_through
  and shipment_code = (select shipment_code from public.shipments where id = pg_temp.v('s1')::uuid)) = 3375200, 'Tổng chi trừ phí dịch vụ');
reset role;

select tests.login('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
-- Sửa cước thì phí tự tính lại; sửa chuyến đã trả đủ không bị kẹt
select public.set_shipment_carrier_costs(pg_temp.v('s1')::uuid, pg_temp.v('sp1')::uuid, '[{"kind":"freight","amount":1000000}]');
select tests.assert((select amount from public.shipment_carrier_service_fees where shipment_id = pg_temp.v('s1')::uuid) = 80000, 'Đổi cước thì phí đổi theo');
select public.set_shipment_carrier_costs(pg_temp.v('s2')::uuid, pg_temp.v('sp1')::uuid, pg_temp.v('lines')::jsonb);
-- Riêng chuyến: 5%, không thu, trở lại mức chung
select public.set_shipment_service_fee(array[pg_temp.v('s1')::uuid], 5);
select tests.assert((select amount = 50000 and is_manual from public.shipment_carrier_service_fees where shipment_id = pg_temp.v('s1')::uuid), 'Mức riêng 5%');
select public.set_shipment_service_fee(array[pg_temp.v('s1')::uuid], 0);
select public.set_shipment_carrier_costs(pg_temp.v('s1')::uuid, pg_temp.v('sp1')::uuid, '[{"kind":"freight","amount":2000000}]');
select tests.assert((select amount = 0 and is_manual from public.shipment_carrier_service_fees where shipment_id = pg_temp.v('s1')::uuid), 'Không thu: giữ khi sửa cước');
insert into t_sv select 'r2', public.set_shipment_service_fee(array[pg_temp.v('s2')::uuid], 8)::text;
select tests.assert((pg_temp.v('r2')::jsonb ->> 'updated')::int = 0 and jsonb_array_length(pg_temp.v('r2')::jsonb -> 'errors') = 1
  and not exists (select 1 from public.shipment_carrier_service_fees where shipment_id = pg_temp.v('s2')::uuid), 'Trừ phí chuyến đã trả đủ: báo lỗi, không ghi');
select public.set_shipment_service_fee(array[pg_temp.v('s1')::uuid], null);
select tests.assert((select amount = 160000 and not is_manual from public.shipment_carrier_service_fees where shipment_id = pg_temp.v('s1')::uuid), 'Trở lại mức chung 8%');
-- Đổi mức từ ngày sau: chuyến cũ giữ mức cũ; đổi nhà xe: hết phí; xóa mức: hết phí
select public.save_carrier_service_fee_rate(pg_temp.v('sp1')::uuid, (select (max(pickup_at) at time zone 'Asia/Ho_Chi_Minh')::date + 1 from public.shipments), 10);
select tests.assert((select amount from public.shipment_carrier_service_fees where shipment_id = pg_temp.v('s1')::uuid) = 160000, 'Mức mới không đổi chuyến trước ngày áp dụng');
select public.set_shipment_carrier_costs(pg_temp.v('s1')::uuid, pg_temp.v('sp2')::uuid, '[{"kind":"freight","amount":2000000}]');
select tests.assert(not exists (select 1 from public.shipment_carrier_service_fees where shipment_id = pg_temp.v('s1')::uuid), 'Đổi sang nhà xe không thu phí');
select public.set_shipment_carrier_costs(pg_temp.v('s1')::uuid, pg_temp.v('sp1')::uuid, '[{"kind":"freight","amount":2000000}]');
select public.delete_carrier_service_fee_rate((select id from public.carrier_service_fee_rates where supplier_id = pg_temp.v('sp1')::uuid and pct = 8));
select tests.assert(not exists (select 1 from public.shipment_carrier_service_fees), 'Xóa mức thì hết phí');
reset role;
select tests.assert((select amount from public.payables where shipment_id = pg_temp.v('s1')::uuid and kind = 'carrier' and status <> 'cancelled') = 2000000, 'Công nợ trở lại đủ cước');

-- Tài xế không thấy, không sửa được
select tests.login('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
select tests.assert((select count(*) from public.carrier_service_fee_rates) = 0, 'Tài xế không thấy mức phí');
select tests.assert_fails($$select public.save_carrier_service_fee_rate(pg_temp.v('sp1')::uuid, '2026-01-01', 8)$$, 'Tài xế không khai được phí');
reset role;
delete from public.carrier_service_fee_rates;
