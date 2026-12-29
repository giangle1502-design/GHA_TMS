-- =============================================================================
-- Kiểm thử 9070: Mã giao hàng của điểm giao, không trùng trong cùng một khách
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null
reset role;
insert into public.customers (id, code, name) values ('c9700000-0000-0000-0000-000000000001', 'T970-A', 'Khách A 9070'), ('c9700000-0000-0000-0000-000000000002', 'T970-B', 'Khách B 9070');
insert into public.locations (id, code, name, full_address, customer_id, delivery_code) values
  ('d9700000-0000-0000-0000-000000000001', 'T970-1', 'Kho 1', 'Q1', 'c9700000-0000-0000-0000-000000000001', 'VAP-01'),
  ('d9700000-0000-0000-0000-000000000002', 'T970-2', 'Kho 2', 'Q2', 'c9700000-0000-0000-0000-000000000001', null),
  ('d9700000-0000-0000-0000-000000000003', 'T970-3', 'Kho 3', 'Q3', 'c9700000-0000-0000-0000-000000000001', null),
  ('d9700000-0000-0000-0000-000000000004', 'T970-4', 'Kho 4', 'Q4', 'c9700000-0000-0000-0000-000000000002', 'VAP-01');
select tests.assert((select count(*) from public.locations where delivery_code = 'VAP-01') = 2, 'Hai khách khác nhau dùng chung một mã được');
do $$ begin
  begin
    update public.locations set delivery_code = 'vap-01' where id = 'd9700000-0000-0000-0000-000000000002';
    raise exception 'FAIL: trùng mã trong cùng một khách phải bị chặn';
  exception when unique_violation then null; end;
  begin
    update public.locations set delivery_code = '  ' where id = 'd9700000-0000-0000-0000-000000000002';
    raise exception 'FAIL: mã chỉ có khoảng trắng phải bị chặn';
  exception when check_violation then null; end;
end $$;
update public.locations set status = 'inactive' where id = 'd9700000-0000-0000-0000-000000000001';
update public.locations set delivery_code = 'VAP-01' where id = 'd9700000-0000-0000-0000-000000000002';
select tests.assert((select delivery_code from public.locations where id = 'd9700000-0000-0000-0000-000000000002') = 'VAP-01', 'Điểm cũ ngừng sử dụng thì mã dùng lại được');
reset role;
\o
\echo 'TẤT CẢ KIỂM THỬ MÃ GIAO HÀNG ĐỀU ĐẠT'
