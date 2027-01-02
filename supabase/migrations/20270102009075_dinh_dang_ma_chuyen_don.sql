-- =============================================================================
-- GHA 9075: Định dạng mới của mã chuyến và số đơn hàng (LE 02/01/2027)
--   * Mã chuyến:  YYSMMM-XXXX   ví dụ 27SJAN-0001
--   * Số đơn:     YYOMMM-XXXX   ví dụ 27OJAN-0001
--   YY = 2 số cuối của năm, MMM = 3 chữ tiếng Anh của tháng (JAN..DEC), tính theo giờ Việt Nam lúc tạo.
--   XXXX tăng dần trong tháng, sang tháng mới về 0001. Mã có năm nên không trùng giữa các năm.
--   1. Chuyến, đơn tạo mới tự nhận mã theo định dạng này. Gặp mã đã có thì tự bỏ qua, lấy số kế tiếp.
--   2. Chuyến, đơn đã tạo từ 01/01/2027 còn mang mã cũ (SJAN-0001, OJAN-0001) được đổi sang mã mới theo thứ tự tạo,
--      kể cả mã ghi trong Lập kế hoạch, thông báo, công nợ nhà xe và phiếu duyệt.
--   3. Chuyến, đơn tạo trước 01/01/2027 giữ nguyên mã (đã in trên bảng kê, phiếu giao hàng gửi khách).
-- Không xóa dữ liệu. Chạy lại nhiều lần không sao.
-- =============================================================================
begin;

-- p_scope: 'SHP' (chuyến) hoặc 'ORD' (đơn) trong bảng đếm; p_letter: S hoặc O
create or replace function private.next_year_month_code(p_scope text, p_letter text, at_time timestamptz default now())
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  t timestamp := at_time at time zone 'Asia/Ho_Chi_Minh';
  yy text := to_char(t, 'YY');
  m text := to_char(t, 'MON');  -- luôn tiếng Anh: JAN..DEC
  v integer;
  c text;
begin
  loop
    insert into public.code_sequences as cs (scope, period, last_value)
    values (p_scope, 'YM-' || yy || '-' || m, 1)
    on conflict (scope, period) do update set last_value = cs.last_value + 1
    returning last_value into v;
    c := yy || p_letter || m || '-' || lpad(v::text, greatest(4, length(v::text)), '0');
    exit when not exists (select 1 from public.shipments where shipment_code = c)
          and not exists (select 1 from public.transport_orders where order_code = c);
  end loop;
  return c;
end;
$$;
revoke all on function private.next_year_month_code(text, text, timestamptz) from public;
grant execute on function private.next_year_month_code(text, text, timestamptz) to authenticated, service_role;

create or replace function private.shipments_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.shipment_code is null or new.shipment_code = '' then
    new.shipment_code := private.next_year_month_code('SHP', 'S', now());
  end if;
  new.status := coalesce(new.status, 'draft');
  return new;
end;
$$;

create or replace function private.orders_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.order_code is null or new.order_code = '' then
    new.order_code := private.next_year_month_code('ORD', 'O', now());
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Đổi mã chuyến, đơn đã tạo từ 01/01/2027. Tắt tạm trigger để chỉ đổi mã: không tính lại giá, không ghi nhật ký.
-- Lệnh tắt trigger cũng khóa bảng, không ai tạo chen vào giữa chừng.
-- ---------------------------------------------------------------------------
alter table public.transport_orders disable trigger user;
alter table public.shipments disable trigger user;

drop table if exists pg_temp.tmp_ma_moi;
create temporary table tmp_ma_moi (old_code text primary key, new_code text not null unique);

do $$
declare r record;
begin
  for r in
    select order_code as code, created_at from public.transport_orders
    where order_code ~ '^O[A-Z]{3}-\d{4,}$' and created_at >= '2027-01-01 00:00+07'
    order by created_at, order_code
  loop
    insert into tmp_ma_moi values (r.code, private.next_year_month_code('ORD', 'O', r.created_at));
  end loop;
  for r in
    select shipment_code as code, created_at from public.shipments
    where shipment_code ~ '^S[A-Z]{3}-\d{4,}$' and created_at >= '2027-01-01 00:00+07'
    order by created_at, shipment_code
  loop
    insert into tmp_ma_moi values (r.code, private.next_year_month_code('SHP', 'S', r.created_at));
  end loop;
end $$;

update public.transport_orders o set order_code = m.new_code from tmp_ma_moi m where o.order_code = m.old_code;
update public.shipments s set shipment_code = m.new_code from tmp_ma_moi m where s.shipment_code = m.old_code;

alter table public.transport_orders enable trigger user;
alter table public.shipments enable trigger user;

-- Mã ghi sẵn trong nội dung chữ ở các bảng khác
do $$
declare
  x record;
  r record;
begin
  for x in select * from (values
    ('transport_plans', 'order_codes'),
    ('notifications', 'title'), ('notifications', 'body'),
    ('payables', 'content'), ('approval_requests', 'content')
  ) v (tbl, col)
  loop
    execute format('alter table public.%I disable trigger user', x.tbl);
    for r in select old_code, new_code from tmp_ma_moi loop
      -- \m \M: chỉ khớp trọn mã, không đụng vào mã mới 27SJAN-0001
      execute format('update public.%1$I set %2$I = regexp_replace(%2$I, $1, $2, ''g'') where %2$I ~ $1', x.tbl, x.col)
        using '\m' || r.old_code || '\M', r.new_code;
    end loop;
    execute format('alter table public.%I enable trigger user', x.tbl);
  end loop;
end $$;

commit;

-- Kết quả: danh sách mã đã đổi (trống nếu không có chuyến, đơn nào tạo từ 01/01/2027 mang mã cũ)
select old_code as "Mã cũ", new_code as "Mã mới" from tmp_ma_moi order by left(old_code, 1), new_code;
