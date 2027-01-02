-- =============================================================================
-- Kiểm thử 9075: mã chuyến 27SJAN-0001, số đơn 27OJAN-0001.
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null
reset role;
select tests.assert(private.next_year_month_code('T75', 'S', '2091-01-02 10:00+07') = '91SJAN-0001', 'Mã có năm + S + tháng');
select tests.assert(private.next_year_month_code('T75', 'S', '2091-01-20 10:00+07') = '91SJAN-0002', 'Cùng tháng đếm tiếp');
select tests.assert(private.next_year_month_code('T75', 'S', '2091-01-31 17:30+00') = '91SFEB-0001', 'Sang tháng mới về 0001, theo giờ Việt Nam');
select tests.assert(private.next_year_month_code('T75', 'S', '2092-01-05 10:00+07') = '92SJAN-0001', 'Năm sau khác mã năm trước');
select tests.assert(private.next_year_month_code('T75O', 'O', '2091-01-02 10:00+07') = '91OJAN-0001', 'Số đơn dùng chữ O');
update public.code_sequences set last_value = 9999 where scope = 'T75' and period = 'YM-91-JAN';
select tests.assert(private.next_year_month_code('T75', 'S', '2091-01-02 10:00+07') = '91SJAN-10000', 'Quá 9999 vẫn đếm tiếp');
select tests.assert(not has_function_privilege('anon', 'private.next_year_month_code(text, text, timestamptz)', 'execute'), 'Khách chưa đăng nhập không gọi được hàm sinh mã');

-- Mã đã có thì bỏ qua, lấy số kế tiếp
begin;
alter table public.shipments disable trigger user;
update public.shipments set shipment_code = '93SJAN-0001' where id = (select id from public.shipments order by created_at, id limit 1);
select tests.assert(private.next_year_month_code('T75', 'S', '2093-01-02 10:00+07') = '93SJAN-0002', 'Gặp mã đã có thì lấy số kế tiếp');
rollback;
delete from public.code_sequences where scope in ('T75', 'T75O');
\o
\echo '82_dinh_dang_ma_chuyen_don_tests: OK'
