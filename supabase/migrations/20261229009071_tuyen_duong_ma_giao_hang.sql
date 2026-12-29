-- =============================================================================
-- GHA 9071: Tuyến đường hiện kèm Mã giao hàng (LE 29/12/2026)
--   "Điểm nhận → Điểm giao (Mã giao hàng) → Điểm hạ rỗng" ở Điều phối, Quản lý chuyến, báo cáo, bảng kê,
--   kể cả bảng kê và Theo dõi chuyến hàng của tài khoản khách. Điểm giao không có mã thì hiện như cũ.
--   Chỉ sửa chữ của cột Tuyến đường trong các view báo cáo, thêm cột delivery_code vào shipment_list và
--   customer_trip_list. Quyền xem, công thức, tên Điểm giao và dữ liệu giữ nguyên.
-- Cần chạy SQL 9070 trước. Chạy lại nhiều lần không sao.
-- =============================================================================
begin;

do $$
declare
  v record;
  f record;
  d text;
  n text;
  opts text;
  -- Tên điểm giao kèm mã, VD "Kho VAP (VAP-01)"
  dl constant text := '(dl.name || coalesce('' ('' || dl.delivery_code || '')'', ''''))';
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'locations' and column_name = 'delivery_code') then
    raise exception 'Chưa có cột Mã giao hàng: chạy tệp 9070_ma_giao_hang.sql trước.';
  end if;

  -- Tên bảng, hàm trong định nghĩa view luôn ghi đủ schema
  perform set_config('search_path', '', true);

  for v in
    select c.oid, c.relname, c.reloptions
    from pg_catalog.pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'
      and c.relname in ('shipment_list', 'statement_shipment_list', 'customer_trip_list', 'report_shipment_profit',
                        'report_carrier_trips', 'report_loading_trips', 'report_loading_3pl', 'report_missing_fees')
    order by c.relname
  loop
    d := pg_catalog.pg_get_viewdef(v.oid);
    continue when d like '%dl.delivery_code%';
    n := d;
    n := replace(n, 'private.route_label(pl.name, dl.name, el.name)', 'private.route_label(pl.name, ' || dl || ', el.name)');
    n := replace(n, '((pl.name || '' → ''::text) || dl.name) AS route_label', '((pl.name || '' → ''::text) || ' || dl || ') AS route_label');
    n := replace(n, '|| COALESCE(dl.name, ''-''::text)) AS route_label', '|| COALESCE(' || dl || ', ''-''::text)) AS route_label');
    if v.relname <> 'customer_trip_list' and n = d then
      raise exception 'Không tìm thấy cột Tuyến đường trong view %. Chưa đổi gì, gửi lỗi này cho Claude.', v.relname;
    end if;
    if v.relname in ('shipment_list', 'customer_trip_list') then
      -- FROM của câu ngoài cùng thụt đúng 3 dấu cách; câu con thụt sâu hơn
      n := overlay(n placing E',\n    dl.delivery_code' from position(E'\n   FROM ' in n) for 0);
    end if;
    -- create or replace view đặt lại tùy chọn của view: phải ghi lại security_invoker / security_barrier
    opts := pg_catalog.array_to_string(v.reloptions, ', ');
    execute pg_catalog.format('create or replace view public.%I %s as %s', v.relname,
      case when opts <> '' then 'with (' || opts || ')' else '' end, n);
  end loop;

  -- Hàm có cột Tuyến đường (Phí chi hộ chờ chuyển 3PL)
  for f in
    select p.oid from pg_catalog.pg_proc p
    where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prokind = 'f'
      and p.prosrc like '%private.route_label(pl.name, dl.name, el.name)%'
  loop
    execute replace(pg_catalog.pg_get_functiondef(f.oid), 'private.route_label(pl.name, dl.name, el.name)',
                    'private.route_label(pl.name, ' || dl || ', el.name)');
  end loop;
end $$;

commit;

notify pgrst, 'reload schema';

-- Kết quả: phải hiện 2 dòng (customer_trip_list, shipment_list)
select table_name as "Bảng đã có Mã giao hàng" from information_schema.columns
where table_schema = 'public' and column_name = 'delivery_code' and table_name <> 'locations' order by 1;
