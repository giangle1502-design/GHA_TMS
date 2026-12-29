-- =============================================================================
-- GHA 9072: Mã giao hàng thuộc về một Địa điểm (LE 29/12/2026)
--   Một Địa điểm (VD TOPSAIL) có nhiều Mã giao hàng (TOPSAIL-BBHUNGTIN, TOPSAIL-TIMERLAND...),
--   mỗi mã có địa chỉ, thông tin xuất hóa đơn, map riêng. Chuyến chọn mã nào thì app tài xế, phiếu giao hàng
--   và bảng kê lấy theo mã đó; bảng giá, lương chuyến, tuyến đường vẫn tính theo Địa điểm.
--   Mã đã nhập trước đây giữ nguyên: gắn vào chính địa điểm đang mang mã, vào tab Điểm giao chọn lại Địa điểm nếu cần.
-- Không xóa dữ liệu. Cần chạy SQL 9070, 9071 trước. Chạy lại nhiều lần không sao.
-- =============================================================================
begin;

alter table public.locations add column if not exists parent_location_id uuid references public.locations(id);
-- true = dòng này là một mã giao hàng nằm dưới địa điểm khác (ô chọn Địa điểm không hiện các dòng này)
alter table public.locations add column if not exists is_sub_location boolean
  generated always as (parent_location_id is not null and parent_location_id <> id) stored;
comment on column public.locations.parent_location_id is
  'Địa điểm mà Mã giao hàng thuộc về (GHA 9072). Bằng chính id = mã đặt ngay trên địa điểm đó. Trống = địa điểm không có mã.';

create index if not exists locations_parent_idx on public.locations (parent_location_id) where parent_location_id is not null;
create unique index if not exists locations_parent_delivery_code_key
  on public.locations (parent_location_id, upper(delivery_code))
  where parent_location_id is not null and delivery_code is not null and status = 'active';

-- Địa điểm gốc của một điểm giao (không phải mã thì trả về chính nó)
create or replace function private.base_location(p_id uuid) returns uuid
language sql stable security definer set search_path to ''
as $$ select coalesce((select l.parent_location_id from public.locations l where l.id = p_id), p_id) $$;
revoke all on function private.base_location(uuid) from public;
grant execute on function private.base_location(uuid) to authenticated, service_role;

create or replace function private.locations_parent_fill() returns trigger
language plpgsql security definer set search_path to ''
as $$
declare
  p public.locations;
begin
  if new.parent_location_id is null and new.delivery_code is not null then
    new.parent_location_id := new.id;
  end if;
  if new.parent_location_id is null then
    return new;
  end if;
  if new.parent_location_id = new.id then
    if new.delivery_code is null then new.parent_location_id := null; end if;
    return new;
  end if;

  if new.delivery_code is null then
    raise exception 'Nhập Mã giao hàng cho điểm giao này.' using errcode = '22023';
  end if;
  select * into p from public.locations where id = new.parent_location_id;
  if p.parent_location_id is not null and p.parent_location_id <> p.id then
    if p.parent_location_id = new.id then
      raise exception 'Địa điểm vừa chọn đang là mã giao hàng của chính địa điểm này. Chọn Địa điểm khác.' using errcode = '22023';
    end if;
    select * into p from public.locations where id = p.parent_location_id;
    new.parent_location_id := p.id;
  end if;
  if tg_op = 'UPDATE' and exists (select 1 from public.locations c where c.parent_location_id = new.id and c.id <> new.id) then
    raise exception 'Địa điểm này đang có mã giao hàng khác nằm dưới nên không chuyển sang địa điểm khác được.' using errcode = '22023';
  end if;
  -- Tên, vùng lương đi theo Địa điểm; khách hàng để trống thì lấy của Địa điểm
  new.name := p.name;
  new.pay_zone_id := p.pay_zone_id;
  new.customer_id := coalesce(new.customer_id, p.customer_id);
  return new;
end $$;

drop trigger if exists trg_locations_parent on public.locations;
create trigger trg_locations_parent before insert or update on public.locations
  for each row execute function private.locations_parent_fill();

create or replace function private.locations_parent_sync() returns trigger
language plpgsql security definer set search_path to ''
as $$
begin
  update public.locations c set name = new.name, pay_zone_id = new.pay_zone_id
  where c.parent_location_id = new.id and c.id <> new.id;
  return null;
end $$;

drop trigger if exists trg_locations_parent_sync on public.locations;
create trigger trg_locations_parent_sync after update of name, pay_zone_id on public.locations
  for each row when (old.name is distinct from new.name or old.pay_zone_id is distinct from new.pay_zone_id)
  execute function private.locations_parent_sync();

revoke all on function private.locations_parent_fill() from public;
revoke all on function private.locations_parent_sync() from public;

-- Mã đã nhập trước đây
update public.locations set parent_location_id = id where delivery_code is not null and parent_location_id is null;

-- Bảng giá, tuyến đường, lương chuyến: chuyến chọn mã vẫn khớp với Địa điểm. App tài xế, phiếu giao hàng, cổng nhà xe: hiện kèm mã.
do $$
declare
  r record;
  d text;
  n text;
  dl constant text := '(dl.name || coalesce('' ('' || dl.delivery_code || '')'', ''''))';
begin
  for r in
    select * from (values
      ('public',  'find_price_lists',    'pl.delivery_location_id = p_delivery_location_id', 'pl.delivery_location_id in (p_delivery_location_id, private.base_location(p_delivery_location_id))'),
      ('private', 'price_candidates',    'pl.delivery_location_id = p_delivery)', 'pl.delivery_location_id in (p_delivery, private.base_location(p_delivery)))'),
      ('public',  'quote_shipment',      'r.delivery_location_id = p_delivery and', 'r.delivery_location_id = private.base_location(p_delivery) and'),
      ('public',  'create_transport_order', 'r.delivery_location_id = v_delivery and', 'r.delivery_location_id = private.base_location(v_delivery) and'),
      ('private', 'trip_pay_rate_for',   'r.location_a_id = p_pickup and r.location_b_id = p_delivery)', 'r.location_a_id = private.base_location(p_pickup) and r.location_b_id = private.base_location(p_delivery))'),
      ('private', 'trip_pay_rate_for',   'r.location_a_id = p_delivery and r.location_b_id = p_pickup)', 'r.location_a_id = private.base_location(p_delivery) and r.location_b_id = private.base_location(p_pickup))'),
      ('private', 'trip_pay_rate_for',   'r.location_a_id in (p_pickup, p_delivery)', 'r.location_a_id in (private.base_location(p_pickup), private.base_location(p_delivery))'),
      ('private', 'trip_pay_is_return',  'r.location_b_id = p_pickup and r.location_a_id = p_delivery', 'r.location_b_id = private.base_location(p_pickup) and r.location_a_id = private.base_location(p_delivery)'),
      ('private', 'trip_pay_is_return',  'r.location_a_id = p_pickup and r.location_a_id is distinct from p_delivery', 'r.location_a_id = private.base_location(p_pickup) and r.location_a_id is distinct from private.base_location(p_delivery)'),
      ('public',  'route_pay_gaps',      'least(s.pickup_location_id, s.delivery_location_id)', 'least(private.base_location(s.pickup_location_id), private.base_location(s.delivery_location_id))'),
      ('public',  'route_pay_gaps',      'greatest(s.pickup_location_id, s.delivery_location_id)', 'greatest(private.base_location(s.pickup_location_id), private.base_location(s.delivery_location_id))'),
      ('public',  'route_pay_gaps',      's.pickup_location_id <> s.delivery_location_id', 'private.base_location(s.pickup_location_id) <> private.base_location(s.delivery_location_id)'),
      ('public',  'container_prices_from_trips', 'o.customer_id, s.pickup_location_id, s.delivery_location_id, s.empty_return_location_id', 'o.customer_id, s.pickup_location_id, private.base_location(s.delivery_location_id) as delivery_location_id, s.empty_return_location_id'),
      ('public',  'driver_list_my_shipments', 'dl.name, dl.full_address', dl || ', dl.full_address'),
      ('public',  'driver_link_trips',   'dl.name, dl.full_address', dl || ', dl.full_address'),
      ('private', 'delivery_note_json',  '''delivery_name'', dl.name,', '''delivery_name'', ' || dl || ','),
      -- Mã không ghi Tên công ty thì phiếu giao hàng lấy tên công ty của Địa điểm
      ('private', 'delivery_note_json',  '''delivery_company'', dl.company_name,', '''delivery_company'', coalesce(nullif(btrim(dl.company_name), ''''), (select b.company_name from public.locations b where b.id = dl.parent_location_id)),'),
      ('public',  'carrier_portal_shipments', 'dl.name as delivery_name', dl || ' as delivery_name')
    ) as t(sch, fn, a, b)
  loop
    select pg_catalog.pg_get_functiondef(p.oid) into strict d
    from pg_catalog.pg_proc p where p.pronamespace = r.sch::regnamespace and p.proname = r.fn;
    continue when position(r.b in d) > 0;
    n := replace(d, r.a, r.b);
    if n = d then
      raise exception 'Hàm %.% khác bản Claude đang có. Chưa đổi gì, gửi lỗi này cho Claude.', r.sch, r.fn;
    end if;
    execute n;
  end loop;
end $$;

commit;

notify pgrst, 'reload schema';

-- Kết quả: danh sách mã giao hàng và Địa điểm đang gắn (chưa có mã nào thì bảng trống)
select b.name as "Địa điểm", l.delivery_code as "Mã giao hàng", l.full_address as "Địa chỉ"
from public.locations l join public.locations b on b.id = l.parent_location_id
order by b.name, l.delivery_code;
