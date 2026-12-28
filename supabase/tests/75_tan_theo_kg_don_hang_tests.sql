-- =============================================================================
-- Kiểm thử 9068: số KG quy đổi lấy theo ĐVT khi mã hàng chưa khai Quy đổi (kg / 1 đơn vị)
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null
reset role;
create temp table t_tan as select id from public.shipments where status not in ('closed', 'cancelled') order by created_at limit 1;
grant select on t_tan to authenticated;
insert into public.products (code, name, unit, kg_per_unit) values
  ('T68KG', 'Hạt nhựa chưa khai quy đổi', 'KG', null), ('T68BAO', 'Bao 25 kg', 'Bao', 25), ('T68CAI', 'Không quy đổi được', 'Cái', null);
update public.shipments set requires_pass_through = true, pass_through_amount = 0 where id = (select id from t_tan);

select tests.login('00000000-0000-0000-0000-0000000000d1'); -- điều phối
set role authenticated;
select public.set_shipment_items((select id from t_tan),
  '[{"item_code":"T68KG","quantity":26000},{"item_code":"T68BAO","quantity":10},{"item_code":"T68CAI","quantity":3},{"item_code":"T68NGOAI","quantity":2,"unit":"tấn"},{"item_code":"T68NGOAI","quantity":500,"unit":"kg"}]');
select tests.assert((select string_agg(coalesce(round(weight_kg)::text, '-'), ',' order by line_no) from public.shipment_items where shipment_id = (select id from t_tan)) = '26000,250,-,2000,500',
  'KG quy đổi theo ĐVT: KG = số lượng, Bao theo mã hàng, Tấn = 1000, không biết thì để trống');
select tests.assert((select tons from public.report_missing_fees where id = (select id from t_tan)) = 28.75, 'Trang Phí chưa nhập hiện đúng số tấn');
reset role;
\o
\echo 'TẤT CẢ KIỂM THỬ TẤN THEO KG ĐƠN HÀNG ĐỀU ĐẠT'
