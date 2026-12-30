-- =============================================================================
-- GHA 9073: Một chuyến lấy hàng ở nhiều điểm nhận (LE 30/12/2026)
--   Tuyến đường hiện "Điểm nhận 1 → Điểm nhận 2 → ... → Điểm giao (Mã giao hàng) → Điểm hạ rỗng" ở Điều phối,
--   Quản lý chuyến, bảng kê, báo cáo, app tài xế, cổng nhà xe 3PL và trang Theo dõi chuyến hàng của khách.
--   Bảng giá, lương chuyến, kho GHA vẫn tính theo Điểm nhận 1. Chuyến một điểm nhận giữ nguyên như cũ.
-- Không xóa dữ liệu. Cần chạy SQL 9071 trước. Chạy lại nhiều lần không sao.
-- =============================================================================
begin;

alter table public.shipments add column if not exists extra_pickup_ids uuid[] not null default '{}';
comment on column public.shipments.extra_pickup_ids is
  'Các điểm nhận tiếp theo (Điểm nhận 2, 3...) theo thứ tự chạy, sau pickup_location_id (GHA 9073).';

-- "Điểm nhận 2 → Điểm nhận 3": đọc tên hiện tại nên đổi tên địa điểm thì tuyến đường đổi theo
create or replace function private.location_chain(p_ids uuid[]) returns text
language sql stable security definer set search_path to ''
as $$
  select string_agg(l.name, ' → ' order by x.ord)
  from unnest(p_ids) with ordinality x(id, ord) join public.locations l on l.id = x.id
$$;
revoke all on function private.location_chain(uuid[]) from public;
grant execute on function private.location_chain(uuid[]) to authenticated, service_role;

create or replace function private.shipments_extra_pickups_check() returns trigger
language plpgsql security definer set search_path to ''
as $$
begin
  new.extra_pickup_ids := array_remove(coalesce(new.extra_pickup_ids, '{}'), null);
  if new.extra_pickup_ids = '{}' then
    return new;
  end if;
  if cardinality(new.extra_pickup_ids) > 9 then
    raise exception 'Mỗi chuyến tối đa 10 điểm nhận.' using errcode = '22023';
  end if;
  if new.pickup_location_id = any (new.extra_pickup_ids)
     or (select count(distinct x) from unnest(new.extra_pickup_ids) x) < cardinality(new.extra_pickup_ids) then
    raise exception 'Các điểm nhận của chuyến bị trùng nhau. Chọn điểm khác hoặc bỏ bớt.' using errcode = '22023';
  end if;
  if new.delivery_location_id = any (new.extra_pickup_ids) then
    raise exception 'Điểm nhận và điểm giao phải khác nhau.' using errcode = '22023';
  end if;
  if (select count(*) from public.locations l where l.id = any (new.extra_pickup_ids)) < cardinality(new.extra_pickup_ids) then
    raise exception 'Điểm nhận thêm không còn trong danh mục địa điểm.' using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function private.shipments_extra_pickups_check() from public;

drop trigger if exists trg_shipments_extra_pickups on public.shipments;
create trigger trg_shipments_extra_pickups
  before insert or update of extra_pickup_ids, pickup_location_id, delivery_location_id on public.shipments
  for each row execute function private.shipments_extra_pickups_check();

-- Địa điểm đang là điểm nhận thêm của một chuyến thì không xóa được (như điểm nhận, điểm giao)
create or replace function private.locations_extra_pickup_guard() returns trigger
language plpgsql security definer set search_path to ''
as $$
begin
  if exists (select 1 from public.shipments s where s.extra_pickup_ids @> array[old.id]) then
    raise exception 'Địa điểm này đang là điểm nhận của chuyến, không xóa được.' using errcode = '23503';
  end if;
  return old;
end $$;
revoke all on function private.locations_extra_pickup_guard() from public;

drop trigger if exists trg_locations_extra_pickup_guard on public.locations;
create trigger trg_locations_extra_pickup_guard before delete on public.locations
  for each row execute function private.locations_extra_pickup_guard();

-- App tài xế: địa chỉ, liên hệ, bản đồ của từng điểm nhận thêm (chỉ chuyến của xe đang đăng nhập).
-- Phải là volatile: driver_link_session ghi giờ truy cập, hàm stable bị Supabase chạy ở chế độ chỉ đọc nên lỗi.
create or replace function public.driver_link_extra_pickups(p_token text)
returns table (shipment_id uuid, stop_no integer, name text, address text, contact text, phone text, maps_url text, gate_instructions text)
language sql volatile security definer set search_path to ''
as $$
  select s.id, x.ord::integer + 1, l.name, l.full_address, l.contact_name, l.phone,
         coalesce(l.google_maps_url, case when l.latitude is not null then
           'https://www.google.com/maps/search/?api=1&query=' || l.latitude || ',' || l.longitude end),
         l.gate_instructions
  from private.driver_link_session(p_token) me
  join public.shipments s on private.driver_link_visible(me.vehicle_id, s)
  cross join lateral unnest(s.extra_pickup_ids) with ordinality x(id, ord)
  join public.locations l on l.id = x.id
  where s.status in ('assigned', 'accepted', 'in_transit')
     or (s.status in ('driver_completed', 'closed') and s.pickup_at > now() - interval '3 days')
  order by s.id, x.ord;
$$;
revoke all on function public.driver_link_extra_pickups(text) from public;
grant execute on function public.driver_link_extra_pickups(text) to anon, authenticated, service_role;

do $$
declare
  v record;
  r record;
  d text;
  n text;
  opts text;
  -- Điểm nhận 1 → Điểm nhận 2...; chuyến một điểm nhận không gọi hàm nên không chậm đi
  pk constant text := '(case when s.extra_pickup_ids = ''{}''::uuid[] then pl.name else pl.name || '' → '' || private.location_chain(s.extra_pickup_ids) end)';
begin
  perform set_config('search_path', '', true);

  for v in
    select c.oid, c.relname, c.reloptions
    from pg_catalog.pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'
      and c.relname in ('shipment_list', 'statement_shipment_list', 'customer_trip_list', 'billing_shipment_list', 'report_shipment_profit',
                        'report_carrier_trips', 'report_loading_trips', 'report_loading_3pl', 'report_missing_fees')
    order by c.relname
  loop
    d := pg_catalog.pg_get_viewdef(v.oid);
    continue when d like '%extra_pickup_ids%';
    n := d;
    n := replace(n, 'private.route_label(pl.name, ', 'private.route_label(' || pk || ', ');
    n := replace(n, '((pl.name || '' → ''::text) || ', '((' || pk || ' || '' → ''::text) || ');
    n := replace(n, '((COALESCE(pl.name, ''-''::text) || '' → ''::text)', '((COALESCE(' || pk || ', ''-''::text) || '' → ''::text)');
    if v.relname in ('customer_trip_list', 'billing_shipment_list') then
      n := replace(n, 'pl.name AS pickup_name', pk || ' AS pickup_name');
    end if;
    if n = d then
      raise exception 'Không tìm thấy cột Tuyến đường trong view %. Chưa đổi gì, gửi lỗi này cho Claude.', v.relname;
    end if;
    if v.relname = 'shipment_list' then
      n := overlay(n placing E',\n    s.extra_pickup_ids,\n    case when s.extra_pickup_ids = ''{}''::uuid[] then null else private.location_chain(s.extra_pickup_ids) end as extra_pickup_names'
                   from position(E'\n   FROM ' in n) for 0);
    end if;
    opts := pg_catalog.array_to_string(v.reloptions, ', ');
    execute pg_catalog.format('create or replace view public.%I %s as %s', v.relname,
      case when opts <> '' then 'with (' || opts || ')' else '' end, n);
  end loop;

  for r in
    select * from (values
      ('pass_carrier_queue',            'private.route_label(pl.name, ', 'private.route_label(' || pk || ', '),
      ('driver_link_pass_through_list', '''pickup_name'', pl.name,', '''pickup_name'', ' || pk || ','),
      ('driver_me_finance',             ''' · '' || pl.name || '' → ''', ''' · '' || ' || pk || ' || '' → '''),
      ('driver_list_my_shipments',      'pl.name, pl.full_address', pk || ', pl.full_address'),
      ('carrier_portal_shipments',      'pl.name as pickup_name', pk || ' as pickup_name'),
      -- 3PL chia đơn lớn nhiều xe: xe thêm đi đủ các điểm nhận như chuyến gốc
      ('carrier_register_vehicles',     'delivery_method, split_from_id,', 'delivery_method, split_from_id, extra_pickup_ids,'),
      ('carrier_register_vehicles',     's.delivery_method, s.id,', 's.delivery_method, s.id, s.extra_pickup_ids,')
    ) as t(fn, a, b)
  loop
    select pg_catalog.pg_get_functiondef(p.oid) into strict d
    from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = r.fn;
    continue when position(r.b in d) > 0;
    n := replace(d, r.a, r.b);
    if n = d then
      raise exception 'Hàm % khác bản Claude đang có. Chưa đổi gì, gửi lỗi này cho Claude.', r.fn;
    end if;
    execute n;
  end loop;
end $$;

commit;

notify pgrst, 'reload schema';

-- Kết quả: phải hiện 1 dòng (shipment_list)
select table_name as "Bảng đã có nhiều điểm nhận" from information_schema.columns
where table_schema = 'public' and column_name = 'extra_pickup_names';
