-- =============================================================================
-- GHA 9076: Giá theo tuyến, tự nhập cước thu khách và cước trả nhà xe 3PL (LE 02/01/2027)
--   1. route_rates: bảng giá theo tuyến lấy từ các chuyến đã chạy.
--        - Giá thu khách: Khách hàng + Điểm nhận + Điểm giao + Điểm hạ rỗng + loại xe (cont / xe tải theo trọng tải)
--        - Giá trả 3PL:   Nhà xe    + Điểm nhận + Điểm giao + Điểm hạ rỗng + loại xe
--      Đơn giá CHƯA hỗ trợ dầu. Thay cho Bảng giá xe cont (9022): giá sửa tay ở bảng đó được chép sang.
--   2. Tự nhập: chuyến CHƯA có cước, hoặc nhà xe 3PL chưa có dòng cước, thì tự lấy giá theo tuyến khi tạo chuyến,
--      đổi tuyến, chọn xe / nhà xe, nhập số cont, nhập trọng tải. Cước đã gõ tay thì KHÔNG bao giờ bị đổi.
--      Tuyến đang có nhiều giá mà chưa phân biệt được (chưa rõ tấn, cỡ cont...) thì để trống, không đoán.
--      % dầu thu khách = % của chuyến có giá gần nhất của khách (cùng loại xe); % dầu 3PL = % đã khai ở nhà xe.
--   3. Chạy xong: bảng giá được lập sẵn từ chuyến 180 ngày gần nhất (giá của chuyến gần nhất mỗi tuyến).
--      KHÔNG đổi cước của chuyến đang có; muốn điền chuyến cũ còn trống thì bấm ở trang Giá theo tuyến.
-- Không xóa dữ liệu. Chạy lại nhiều lần không sao.
-- =============================================================================
begin;

-- 1. Bảng giá -------------------------------------------------------------------
create table if not exists public.route_rates (
  id uuid primary key default gen_random_uuid(),
  rate_kind text not null check (rate_kind in ('customer', 'carrier')),
  customer_id uuid references public.customers (id) on delete cascade,
  supplier_id uuid references public.suppliers (id) on delete cascade,
  pickup_location_id uuid not null references public.locations (id) on delete cascade,
  delivery_location_id uuid not null references public.locations (id) on delete cascade,
  empty_return_location_id uuid references public.locations (id) on delete cascade,
  vehicle_class text not null check (vehicle_class in ('cont', 'truck')),
  container_size text check (container_size is null or container_size in ('20', '40', '45')),
  max_tons numeric(6, 2) check (max_tons is null or max_tons >= 0),
  pricing_unit text not null default 'trip' check (pricing_unit in ('trip', 'ton')),
  unit_price numeric(18, 2) not null check (unit_price > 0),
  fuel_pct numeric(6, 2) check (fuel_pct is null or fuel_pct between 0 and 100),
  source text not null default 'manual' check (source in ('trips', 'manual')),
  trip_count integer not null default 0,
  price_min numeric(18, 2),
  price_max numeric(18, 2),
  last_trip_date date,
  last_shipment_code text,
  status text not null default 'active' check (status in ('active', 'inactive')),
  notes text check (notes is null or length(notes) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  check ((rate_kind = 'customer') = (customer_id is not null) and (rate_kind = 'carrier') = (supplier_id is not null)),
  check (vehicle_class = 'truck' or max_tons is null),
  check (vehicle_class = 'cont' or container_size is null)
);
comment on table public.route_rates is 'Giá theo tuyến: cước thu khách (customer) và cước trả nhà xe 3PL (carrier), đơn giá CHƯA hỗ trợ dầu';
comment on column public.route_rates.max_tons is 'Xe tải tính theo chuyến: bậc trọng tải (đến ... tấn; 999 = trên 20 tấn); 0 = chuyến chưa có số tấn; trống = mọi trọng tải';
comment on column public.route_rates.fuel_pct is '% dầu riêng của tuyến; trống = theo chuyến gần nhất của khách / % dầu của nhà xe';
create unique index if not exists route_rates_key_uq on public.route_rates (
  rate_kind, coalesce(customer_id, supplier_id), pickup_location_id, delivery_location_id,
  coalesce(empty_return_location_id, '00000000-0000-0000-0000-000000000000'::uuid),
  vehicle_class, coalesce(container_size, ''), coalesce(max_tons, -1)
);

-- Nhớ cước 3PL nào do hệ thống tự điền (bảng riêng vì tài khoản khách đọc được shipments)
create table if not exists public.shipment_auto_carrier_rates (
  shipment_id uuid primary key references public.shipments (id) on delete cascade,
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  pickup_location_id uuid not null,
  delivery_location_id uuid not null,
  unit_price numeric(18, 2) not null,
  created_at timestamptz not null default now()
);
comment on table public.shipment_auto_carrier_rates is 'Cước 3PL tự lấy theo tuyến; dòng cước khác đơn giá này = đã sửa tay, không tự đổi nữa';
alter table public.shipments add column if not exists auto_rate_price numeric(18, 2);
comment on column public.shipments.auto_rate_price is 'Đơn giá tự lấy theo tuyến; khác unit_price = đã sửa tay, không tự đổi nữa';

do $$
begin
  if not exists (select 1 from pg_catalog.pg_trigger where tgname = 'trg_route_rates_audit') then
    perform private.attach_standard_triggers('public.route_rates');
    create trigger trg_route_rates_audit after insert or update or delete on public.route_rates
      for each row execute function private.audit_row_change('id');
  end if;
end $$;

alter table public.route_rates enable row level security;
alter table public.shipment_auto_carrier_rates enable row level security;
revoke all on public.route_rates, public.shipment_auto_carrier_rates from anon, authenticated;
grant select, insert, update, delete on public.route_rates to authenticated;
drop policy if exists route_rates_select on public.route_rates;
drop policy if exists route_rates_insert on public.route_rates;
drop policy if exists route_rates_update on public.route_rates;
drop policy if exists route_rates_delete on public.route_rates;
drop policy if exists route_rates_scope on public.route_rates;
create policy route_rates_select on public.route_rates for select to authenticated using ((select private.has_perm('price_lists.view')));
create policy route_rates_insert on public.route_rates for insert to authenticated with check ((select private.has_perm('price_lists.create')));
create policy route_rates_update on public.route_rates for update to authenticated
  using ((select private.has_perm('price_lists.update'))) with check ((select private.has_perm('price_lists.update')));
create policy route_rates_delete on public.route_rates for delete to authenticated using ((select private.has_perm('price_lists.delete')));
-- Khách hàng không xem được bảng giá; giá trả 3PL chỉ người được xem 3PL
create policy route_rates_scope on public.route_rates as restrictive for all to authenticated
  using (not (select private.is_customer_scoped()) and (rate_kind = 'customer' or (select private.can_view_3pl())))
  with check (not (select private.is_customer_scoped()) and (rate_kind = 'customer' or (select private.can_view_3pl())));

-- Điểm giao là Mã giao hàng thì lưu theo Địa điểm chứa mã
create or replace function private.route_rates_base() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.delivery_location_id := private.base_location(new.delivery_location_id);
  return new;
end;
$$;
drop trigger if exists trg_route_rates_base on public.route_rates;
create trigger trg_route_rates_base before insert or update of delivery_location_id on public.route_rates
  for each row execute function private.route_rates_base();

-- 2. Tìm giá ----------------------------------------------------------------------
-- Bậc trọng tải xe tải (theo bảng giá xe tải nội bộ)
create or replace function private.ton_band(p_tons numeric) returns numeric
language sql immutable set search_path = '' as $$
  select case when coalesce(p_tons, 0) <= 0 then 0
              else coalesce((select min(b) from unnest(array[2.5, 3.5, 5, 6, 8, 10, 15, 20]) b where b >= p_tons), 999) end
$$;

create or replace function private.shipment_tons(p_id uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select nullif(round(coalesce(sum(weight_kg), 0) / 1000, 3), 0) from public.shipment_items where shipment_id = p_id
$$;

-- cont / truck / null (chưa đủ thông tin)
create or replace function private.rate_vehicle_class(p_container_no text, p_empty uuid, p_vehicle uuid, p_vehicle_type uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when nullif(btrim(coalesce(p_container_no, '')), '') is not null or p_empty is not null then 'cont'
    else (select case when k = 'truck' then 'truck' when k is not null then 'cont' end
          from (select coalesce((select vehicle_kind from public.vehicles where id = p_vehicle),
                                (select vehicle_kind from public.vehicle_types where id = p_vehicle_type)) as k) x)
  end
$$;

create or replace function private.rate_trailer_size(p_trailer uuid) returns text
language sql stable security definer set search_path = '' as $$
  select trailer_size from public.vehicles where id = p_trailer and trailer_size in ('20', '40', '45')
$$;

-- Dòng giá áp dụng: ưu tiên đúng điểm hạ rỗng, đúng bậc tấn, đúng cỡ cont.
-- Nhóm khớp nhất mà có nhiều giá khác nhau thì KHÔNG trả về gì (không đoán).
create or replace function private.find_route_rate(
  p_kind text, p_party uuid, p_pickup uuid, p_delivery uuid, p_empty uuid, p_class text, p_size text, p_tons numeric
) returns setof public.route_rates
language sql stable security definer set search_path = '' as $$
  with c as (
    select r.id, r.unit_price, r.pricing_unit, r.fuel_pct, r.last_trip_date,
           array[case when r.empty_return_location_id is not distinct from p_empty then 0
                      when r.empty_return_location_id is null or p_empty is null then 1 else 2 end,
                 case when r.vehicle_class = 'cont' or r.max_tons = private.ton_band(p_tons) then 0 else 1 end,
                 case when r.container_size is not distinct from p_size then 0 else 1 end] as score
    from public.route_rates r
    where r.rate_kind = p_kind and coalesce(r.customer_id, r.supplier_id) = p_party and r.status = 'active'
      and r.pickup_location_id = p_pickup and r.delivery_location_id = private.base_location(p_delivery)
      and (p_class is null or r.vehicle_class = p_class)
      and (r.container_size is null or p_size is null or r.container_size = p_size)
      and (r.max_tons is null or coalesce(p_tons, 0) <= 0 or r.max_tons = private.ton_band(p_tons))
  ), b as (select * from c where score = (select min(score) from c))
  select r.* from public.route_rates r
  where r.id = (select id from b order by last_trip_date desc nulls last, id limit 1)
    and (select count(distinct (unit_price, pricing_unit, coalesce(fuel_pct, -1))) from b) = 1
$$;

-- % dầu đang áp cho khách: theo chuyến có giá gần nhất, cùng loại xe
create or replace function private.customer_last_fuel(p_customer uuid, p_class text, p_skip uuid default null) returns numeric
language sql stable security definer set search_path = '' as $$
  select s.fuel_support_rate
  from public.shipments s join public.transport_orders o on o.id = s.order_id
  where o.customer_id = p_customer and s.unit_price > 0 and s.status <> 'cancelled' and s.id is distinct from p_skip
    and (p_class is null or private.rate_vehicle_class(s.container_no, s.empty_return_location_id, s.vehicle_id, s.vehicle_type_id) = p_class)
  order by s.pickup_at desc, s.shipment_code desc limit 1
$$;

create or replace function private.in_shared_truck(p_id uuid, p_group uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_group is not null and exists (select 1 from public.shipments where load_group_id = p_group and id <> p_id and status <> 'cancelled')
$$;
revoke all on function private.find_route_rate(text, uuid, uuid, uuid, uuid, text, text, numeric), private.shipment_tons(uuid), private.customer_last_fuel(uuid, text, uuid),
  private.rate_vehicle_class(text, uuid, uuid, uuid), private.rate_trailer_size(uuid), private.in_shared_truck(uuid, uuid) from public, anon, authenticated;

-- 3. Tự nhập cước thu khách --------------------------------------------------------
-- Nhận dòng chuyến, trả lại dòng chuyến đã điền giá (không tự ghi). p_reset = tuyến vừa đổi: giá tự lấy cũ không còn đúng
create or replace function private.calc_customer_rate(s public.shipments, p_reset boolean) returns public.shipments
language plpgsql stable security definer set search_path = '' as $$
declare
  r public.route_rates;
  v_customer uuid;
  v_class text;
  v_tons numeric;
begin
  if s.status in ('closed', 'cancelled') or s.receivable_id is not null or s.price_list_id is not null or coalesce(s.no_charge, false) then
    return s;
  end if;
  if coalesce(s.unit_price, 0) > 0 and s.auto_rate_price is distinct from s.unit_price then
    s.auto_rate_price := null; -- cước gõ tay
    return s;
  end if;
  if private.in_shared_truck(s.id, s.load_group_id) then
    return s; -- xe ghép: cước theo mã chuyến, người dùng tự nhập
  end if;
  select customer_id into v_customer from public.transport_orders where id = s.order_id;
  v_class := private.rate_vehicle_class(s.container_no, s.empty_return_location_id, s.vehicle_id, s.vehicle_type_id);
  v_tons := private.shipment_tons(s.id);
  if cardinality(coalesce(s.extra_pickup_ids, '{}')) = 0 then
    select * into r from private.find_route_rate('customer', v_customer, s.pickup_location_id, s.delivery_location_id,
      s.empty_return_location_id, v_class, private.rate_trailer_size(s.trailer_id), v_tons);
  end if;
  if r.id is not null and (r.pricing_unit = 'trip' or v_tons is not null) then
    if r.pricing_unit = 'ton' then
      s.quantity := v_tons;
    elsif s.pricing_unit = 'ton' then
      s.quantity := 1;
    end if;
    s.pricing_unit := r.pricing_unit;
    s.unit_price := r.unit_price;
    s.auto_rate_price := r.unit_price;
    if s.fuel_support_rate is null then
      s.fuel_support_rate := coalesce(r.fuel_pct, private.customer_last_fuel(v_customer, r.vehicle_class, s.id));
      if s.fuel_support_rate is not null then
        s.fuel_support_base := 'freight_revenue';
      end if;
    end if;
  elsif coalesce(s.unit_price, 0) > 0
        and (p_reset or cardinality(coalesce(s.extra_pickup_ids, '{}')) > 0 or (v_class = 'truck' and v_tons is not null)) then
    s.unit_price := 0;
    s.auto_rate_price := null;
  end if;
  return s;
end;
$$;
revoke all on function private.calc_customer_rate(public.shipments, boolean) from public, anon, authenticated;

create or replace function private.shipments_auto_rate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  s public.shipments;
  v_route boolean := false;
begin
  if tg_op = 'UPDATE' then
    if (new.pickup_location_id, new.delivery_location_id, new.empty_return_location_id, new.extra_pickup_ids, new.container_no,
        new.vehicle_id, new.trailer_id, new.vehicle_type_id, new.load_group_id)
       is not distinct from
       (old.pickup_location_id, old.delivery_location_id, old.empty_return_location_id, old.extra_pickup_ids, old.container_no,
        old.vehicle_id, old.trailer_id, old.vehicle_type_id, old.load_group_id) then
      return new;
    end if;
    v_route := (new.pickup_location_id, private.base_location(new.delivery_location_id))
               is distinct from (old.pickup_location_id, private.base_location(old.delivery_location_id));
  end if;
  s := private.calc_customer_rate(new, v_route);
  new.unit_price := s.unit_price;
  new.auto_rate_price := s.auto_rate_price;
  new.pricing_unit := s.pricing_unit;
  new.quantity := s.quantity;
  new.fuel_support_rate := s.fuel_support_rate;
  new.fuel_support_base := s.fuel_support_base;
  return new;
end;
$$;
-- Tên đứng trước trg_shipments_pricing để tiền dầu tính theo giá vừa điền
drop trigger if exists trg_shipments_auto_rate on public.shipments;
create trigger trg_shipments_auto_rate
  before insert or update of pickup_location_id, delivery_location_id, empty_return_location_id, extra_pickup_ids, container_no,
    vehicle_id, trailer_id, vehicle_type_id, load_group_id on public.shipments
  for each row execute function private.shipments_auto_rate();

-- 4. Tự nhập cước trả 3PL ------------------------------------------------------------
create or replace function private.fill_carrier_rate(p_id uuid, p_force boolean default false) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  s public.shipments;
  r public.route_rates;
  a public.shipment_auto_carrier_rates;
  c public.shipment_carrier_costs;
  n int;
  v_class text;
  v_tons numeric;
  v_qty numeric;
  v_fuel numeric;
  v_amount numeric;
  v_moved boolean;
  v_head boolean;
begin
  select * into s from public.shipments where id = p_id;
  if s.id is null or s.status in ('closed', 'cancelled') then
    return false;
  end if;
  select * into a from public.shipment_auto_carrier_rates where shipment_id = p_id;
  select count(*) into n from public.shipment_carrier_costs
   where shipment_id = p_id and cost_kind = 'freight' and (supplier_id is null or supplier_id = s.carrier_supplier_id);
  if n = 1 then
    select * into c from public.shipment_carrier_costs
     where shipment_id = p_id and cost_kind = 'freight' and (supplier_id is null or supplier_id = s.carrier_supplier_id);
  end if;
  if n > 1 or (n = 1 and (a.shipment_id is null or c.unit_price is distinct from a.unit_price)) then
    return false; -- cước gõ tay
  end if;
  if exists (select 1 from public.payables where shipment_id = p_id and kind = 'carrier' and status <> 'cancelled' and paid_amount > 0) then
    return false;
  end if;
  v_moved := a.shipment_id is not null and (a.supplier_id, a.pickup_location_id, a.delivery_location_id)
             is distinct from (s.carrier_supplier_id, s.pickup_location_id, private.base_location(s.delivery_location_id));
  if n = 0 and a.shipment_id is not null and not v_moved and not p_force then
    return false; -- người dùng đã xóa dòng cước tự điền
  end if;

  if private.in_shared_truck(s.id, s.load_group_id) then
    -- Xe ghép: một giá cho cả xe, chỉ chuyến đầu giữ cước tự điền theo chuyến
    select s.id = (select id from public.shipments where load_group_id = s.load_group_id and status <> 'cancelled' order by shipment_code limit 1) into v_head;
    if n = 1 and not v_head and coalesce(c.quantity, 1) = 1 then
      delete from public.shipment_carrier_costs where id = c.id;
      delete from public.shipment_auto_carrier_rates where shipment_id = p_id;
      perform private.sync_carrier_payable(p_id);
    end if;
    return false;
  end if;

  v_class := private.rate_vehicle_class(s.container_no, s.empty_return_location_id, s.vehicle_id, s.vehicle_type_id);
  v_tons := private.shipment_tons(s.id);
  if s.carrier_supplier_id is not null and cardinality(coalesce(s.extra_pickup_ids, '{}')) = 0 then
    select * into r from private.find_route_rate('carrier', s.carrier_supplier_id, s.pickup_location_id, s.delivery_location_id,
      s.empty_return_location_id, v_class, private.rate_trailer_size(s.trailer_id), v_tons);
  end if;

  if r.id is null or (r.pricing_unit = 'ton' and v_tons is null) then
    if n = 1 and (v_moved or cardinality(coalesce(s.extra_pickup_ids, '{}')) > 0 or (v_class = 'truck' and v_tons is not null)) then
      delete from public.shipment_carrier_costs where id = c.id;
      delete from public.shipment_auto_carrier_rates where shipment_id = p_id;
      perform private.sync_carrier_payable(p_id);
    end if;
    return false;
  end if;

  v_qty := case when r.pricing_unit = 'ton' then v_tons else 1 end;
  v_fuel := nullif(coalesce(r.fuel_pct, (select fuel_support_pct from public.suppliers where id = s.carrier_supplier_id)), 0);
  v_amount := round(v_qty * r.unit_price * (1 + coalesce(v_fuel, 0) / 100), 0);
  if n = 1 and not v_moved and (c.quantity, c.unit_price) is not distinct from (v_qty, r.unit_price) then
    return false;
  end if;
  if n = 1 then
    update public.shipment_carrier_costs set quantity = v_qty, unit_price = r.unit_price, fuel_pct = v_fuel, amount = v_amount where id = c.id;
  else
    insert into public.shipment_carrier_costs (shipment_id, line_no, cost_kind, description, quantity, unit_price, fuel_pct, amount)
    select p_id, coalesce(max(line_no), 0) + 1, 'freight', 'Cước 3PL', v_qty, r.unit_price, v_fuel, v_amount
    from public.shipment_carrier_costs where shipment_id = p_id;
  end if;
  insert into public.shipment_auto_carrier_rates (shipment_id, supplier_id, pickup_location_id, delivery_location_id, unit_price)
  values (p_id, s.carrier_supplier_id, s.pickup_location_id, private.base_location(s.delivery_location_id), r.unit_price)
  on conflict (shipment_id) do update set supplier_id = excluded.supplier_id, pickup_location_id = excluded.pickup_location_id,
    delivery_location_id = excluded.delivery_location_id, unit_price = excluded.unit_price;
  perform private.sync_carrier_payable(p_id);
  return true;
end;
$$;
revoke all on function private.fill_carrier_rate(uuid, boolean) from public, anon, authenticated;

-- Tự điền giá không bao giờ được làm hỏng thao tác chính (tạo chuyến, phân xe, tài xế nhập hạ rỗng)
create or replace function private.shipments_auto_carrier_rate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.fill_carrier_rate(new.id);
  return null;
exception when others then
  raise warning 'Giá theo tuyến (3PL) chuyến %: %', new.shipment_code, sqlerrm;
  return null;
end;
$$;
drop trigger if exists trg_shipments_auto_carrier_rate_ins on public.shipments;
create trigger trg_shipments_auto_carrier_rate_ins after insert on public.shipments
  for each row when (new.carrier_supplier_id is not null) execute function private.shipments_auto_carrier_rate();
drop trigger if exists trg_shipments_auto_carrier_rate_upd on public.shipments;
create trigger trg_shipments_auto_carrier_rate_upd
  after update of carrier_supplier_id, pickup_location_id, delivery_location_id, empty_return_location_id, extra_pickup_ids, container_no,
    vehicle_id, trailer_id, vehicle_type_id, load_group_id on public.shipments
  for each row when (
    (new.carrier_supplier_id is not null or old.carrier_supplier_id is not null)
    and (new.carrier_supplier_id, new.pickup_location_id, new.delivery_location_id, new.empty_return_location_id, new.extra_pickup_ids,
         new.container_no, new.vehicle_id, new.trailer_id, new.vehicle_type_id, new.load_group_id)
        is distinct from
        (old.carrier_supplier_id, old.pickup_location_id, old.delivery_location_id, old.empty_return_location_id, old.extra_pickup_ids,
         old.container_no, old.vehicle_id, old.trailer_id, old.vehicle_type_id, old.load_group_id))
  execute function private.shipments_auto_carrier_rate();

-- Điền lại một chuyến đã lưu (sau khi có trọng tải, hoặc bấm nút ở trang Giá theo tuyến)
create or replace function private.fill_customer_rate(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  s public.shipments;
  x public.shipments;
begin
  select * into s from public.shipments where id = p_id;
  if s.id is null then
    return false;
  end if;
  x := private.calc_customer_rate(s, false);
  if (x.unit_price, x.quantity, x.pricing_unit) is not distinct from (s.unit_price, s.quantity, s.pricing_unit) then
    return false;
  end if;
  update public.shipments set unit_price = x.unit_price, auto_rate_price = x.auto_rate_price, pricing_unit = x.pricing_unit,
    quantity = x.quantity, fuel_support_rate = x.fuel_support_rate, fuel_support_base = x.fuel_support_base where id = p_id;
  return x.unit_price > 0;
end;
$$;
revoke all on function private.fill_customer_rate(uuid) from public, anon, authenticated;

create or replace function private.items_auto_rate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.route_rates) then
    return null;
  end if;
  perform private.fill_customer_rate(new.shipment_id);
  perform private.fill_carrier_rate(new.shipment_id);
  return null;
exception when others then
  raise warning 'Giá theo tuyến khi nhập trọng tải: %', sqlerrm;
  return null;
end;
$$;
drop trigger if exists trg_shipment_items_auto_rate on public.shipment_items;
create trigger trg_shipment_items_auto_rate after insert or update of weight_kg on public.shipment_items
  for each row execute function private.items_auto_rate();

-- 5. Lập bảng giá từ chuyến đã chạy ----------------------------------------------------
-- Mỗi tuyến một dòng, giá = chuyến gần nhất. Bỏ: xe ghép nhiều chuyến, chuyến nhiều điểm nhận, chuyến không tính tiền.
create or replace function private.route_rate_stats(p_from date, p_to date)
returns table (
  rate_kind text, customer_id uuid, supplier_id uuid, pickup_location_id uuid, delivery_location_id uuid, empty_return_location_id uuid,
  vehicle_class text, container_size text, max_tons numeric, pricing_unit text,
  last_price numeric, common_price numeric, price_min numeric, price_max numeric, price_count integer, trip_count integer,
  last_trip_date date, last_shipment_code text
)
language sql stable security definer set search_path = '' as $$
  with t as (
    select s.*, o.customer_id, (s.pickup_at at time zone 'Asia/Ho_Chi_Minh')::date as d, private.base_location(s.delivery_location_id) as delivery,
           coalesce(private.rate_vehicle_class(s.container_no, s.empty_return_location_id, s.vehicle_id, s.vehicle_type_id), 'truck') as cls,
           private.rate_trailer_size(s.trailer_id) as size, private.shipment_tons(s.id) as tons
    from public.shipments s join public.transport_orders o on o.id = s.order_id
    where s.status in ('in_transit', 'driver_completed', 'closed')
      and s.pickup_at >= (p_from::timestamp at time zone 'Asia/Ho_Chi_Minh') and s.pickup_at < ((p_to + 1)::timestamp at time zone 'Asia/Ho_Chi_Minh')
      and cardinality(coalesce(s.extra_pickup_ids, '{}')) = 0
      and not private.in_shared_truck(s.id, s.load_group_id)
  ), cost as (
    -- Chuyến có đúng một dòng cước 3PL; không có đơn giá thì suy từ số tiền đã gồm dầu
    select c.shipment_id, min(coalesce(nullif(c.quantity, 0), 1)) as q,
           min(coalesce(nullif(c.unit_price, 0), round(c.amount / coalesce(nullif(c.quantity, 0), 1) / (1 + coalesce(c.fuel_pct, 0) / 100), 0))) as p
    from public.shipment_carrier_costs c join public.shipments s on s.id = c.shipment_id
    where c.cost_kind = 'freight' and (c.supplier_id is null or c.supplier_id = s.carrier_supplier_id)
    group by c.shipment_id having count(*) = 1
  ), x as (
    select 'customer'::text as kind, t.customer_id as cus, null::uuid as sup, t.pickup_location_id as pk, t.delivery, t.empty_return_location_id as em,
           t.cls, t.size, t.tons, t.pricing_unit as pu, t.unit_price as price, t.d, t.pickup_at, t.shipment_code
    from t where t.unit_price > 0 and t.pricing_unit in ('trip', 'ton') and not coalesce(t.no_charge, false)
    union all
    select 'carrier', null, t.carrier_supplier_id, t.pickup_location_id, t.delivery, t.empty_return_location_id, t.cls, t.size, t.tons,
           case when k.q <> 1 and abs(k.q - t.tons) < 0.01 then 'ton' else 'trip' end,
           case when k.q <> 1 and abs(k.q - t.tons) < 0.01 then k.p else round(k.p * k.q, 0) end, t.d, t.pickup_at, t.shipment_code
    from t join cost k on k.shipment_id = t.id where t.carrier_supplier_id is not null and k.p > 0
  ), y as (
    select x.*, case when x.cls = 'cont' then x.size end as csize,
           case when x.cls = 'truck' and x.pu = 'trip' then private.ton_band(x.tons) end as band
    from x
  )
  select kind, cus, sup, pk, delivery, em, cls, csize, band,
         (array_agg(pu order by pickup_at desc, shipment_code desc))[1],
         (array_agg(price order by pickup_at desc, shipment_code desc))[1],
         mode() within group (order by price), min(price), max(price), count(distinct price)::int, count(*)::int,
         max(d), (array_agg(shipment_code order by pickup_at desc, shipment_code desc))[1]
  from y group by kind, cus, sup, pk, delivery, em, cls, csize, band
$$;
revoke all on function private.route_rate_stats(date, date) from public, anon, authenticated;

create or replace function private.require_route_rates(p_perm text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_perm(p_perm) or private.is_customer_scoped() then
    raise exception 'Bạn không có quyền dùng bảng giá theo tuyến' using errcode = '42501';
  end if;
end;
$$;
revoke all on function private.require_route_rates(text) from public, anon, authenticated;

create or replace function public.route_rates_from_trips(p_from date, p_to date)
returns table (
  rate_kind text, customer_id uuid, supplier_id uuid, party_name text, pickup_location_id uuid, pickup_name text,
  delivery_location_id uuid, delivery_name text, empty_return_location_id uuid, empty_return_name text,
  vehicle_class text, container_size text, max_tons numeric, pricing_unit text,
  last_price numeric, common_price numeric, price_min numeric, price_max numeric, price_count integer, trip_count integer,
  last_trip_date date, last_shipment_code text, current_id uuid, current_price numeric, current_unit text, current_source text
)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_route_rates('price_lists.view');
  return query
  select t.rate_kind, t.customer_id, t.supplier_id, coalesce(c.name, sp.name)::text, t.pickup_location_id, lp.name::text,
         t.delivery_location_id, ld.name::text, t.empty_return_location_id, le.name::text, t.vehicle_class, t.container_size, t.max_tons, t.pricing_unit,
         t.last_price, t.common_price, t.price_min, t.price_max, t.price_count, t.trip_count, t.last_trip_date, t.last_shipment_code,
         r.id, r.unit_price, r.pricing_unit, r.source
  from private.route_rate_stats(p_from, p_to) t
  join public.locations lp on lp.id = t.pickup_location_id
  join public.locations ld on ld.id = t.delivery_location_id
  left join public.locations le on le.id = t.empty_return_location_id
  left join public.customers c on c.id = t.customer_id
  left join public.suppliers sp on sp.id = t.supplier_id
  left join public.route_rates r on r.rate_kind = t.rate_kind and coalesce(r.customer_id, r.supplier_id) = coalesce(t.customer_id, t.supplier_id)
    and r.pickup_location_id = t.pickup_location_id and r.delivery_location_id = t.delivery_location_id
    and r.empty_return_location_id is not distinct from t.empty_return_location_id and r.vehicle_class = t.vehicle_class
    and r.container_size is not distinct from t.container_size and r.max_tons is not distinct from t.max_tons
  where t.rate_kind = 'customer' or private.can_view_3pl()
  order by t.rate_kind desc, 4, 6, 8, 10 nulls first, t.max_tons nulls first;
end;
$$;

-- Ghi các dòng đã chọn vào bảng giá (trùng tuyến thì cập nhật giá)
create or replace function public.save_route_rates(p_rows jsonb) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  n int;
begin
  if not private.has_perm('price_lists.create') or not private.has_perm('price_lists.update') then
    raise exception 'Bạn không có quyền cập nhật bảng giá' using errcode = '42501';
  end if;
  insert into public.route_rates as r (rate_kind, customer_id, supplier_id, pickup_location_id, delivery_location_id, empty_return_location_id,
    vehicle_class, container_size, max_tons, pricing_unit, unit_price, source, trip_count, price_min, price_max, last_trip_date, last_shipment_code)
  select x.rate_kind, x.customer_id, x.supplier_id, x.pickup_location_id, x.delivery_location_id, x.empty_return_location_id,
    x.vehicle_class, x.container_size, x.max_tons, x.pricing_unit, x.unit_price, 'trips', coalesce(x.trip_count, 0), x.price_min, x.price_max, x.last_trip_date, x.last_shipment_code
  from jsonb_populate_recordset(null::public.route_rates, p_rows) x
  on conflict (rate_kind, coalesce(customer_id, supplier_id), pickup_location_id, delivery_location_id,
    coalesce(empty_return_location_id, '00000000-0000-0000-0000-000000000000'::uuid), vehicle_class, coalesce(container_size, ''), coalesce(max_tons, -1))
  do update set pricing_unit = excluded.pricing_unit, unit_price = excluded.unit_price, source = 'trips', trip_count = excluded.trip_count,
    price_min = excluded.price_min, price_max = excluded.price_max, last_trip_date = excluded.last_trip_date,
    last_shipment_code = excluded.last_shipment_code, status = 'active';
  get diagnostics n = row_count;
  return n;
end;
$$;

-- 6. Gợi ý giá trên form tạo đơn ---------------------------------------------------------
create or replace function public.suggest_route_rates(
  p_customer uuid, p_supplier uuid, p_pickup uuid, p_delivery uuid, p_empty uuid default null,
  p_container_no text default null, p_vehicle uuid default null, p_vehicle_type uuid default null, p_tons numeric default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_class text := private.rate_vehicle_class(p_container_no, p_empty, p_vehicle, p_vehicle_type);
  c public.route_rates;
  k public.route_rates;
  v_out jsonb := '{}';
begin
  if private.is_customer_scoped() or not (private.has_perm('dispatch.create') or private.has_perm('dispatch.update') or private.has_perm('shipments.update')) then
    return v_out;
  end if;
  select * into c from private.find_route_rate('customer', p_customer, p_pickup, p_delivery, p_empty, v_class, null, p_tons);
  if c.id is not null then
    v_out := v_out || jsonb_build_object('customer', jsonb_build_object('unit_price', c.unit_price, 'pricing_unit', c.pricing_unit,
      'fuel_pct', coalesce(c.fuel_pct, private.customer_last_fuel(p_customer, c.vehicle_class)), 'trip_count', c.trip_count, 'last_trip_date', c.last_trip_date));
  end if;
  v_out := v_out || jsonb_build_object('customer_prices', (select count(distinct unit_price) from public.route_rates
    where rate_kind = 'customer' and customer_id = p_customer and pickup_location_id = p_pickup and delivery_location_id = private.base_location(p_delivery) and status = 'active'));
  if p_supplier is not null and private.can_view_3pl() then
    select * into k from private.find_route_rate('carrier', p_supplier, p_pickup, p_delivery, p_empty, v_class, null, p_tons);
    if k.id is not null then
      v_out := v_out || jsonb_build_object('carrier', jsonb_build_object('unit_price', k.unit_price, 'pricing_unit', k.pricing_unit,
        'fuel_pct', coalesce(k.fuel_pct, (select fuel_support_pct from public.suppliers where id = p_supplier)), 'trip_count', k.trip_count, 'last_trip_date', k.last_trip_date));
    end if;
    v_out := v_out || jsonb_build_object('carrier_prices', (select count(distinct unit_price) from public.route_rates
      where rate_kind = 'carrier' and supplier_id = p_supplier and pickup_location_id = p_pickup and delivery_location_id = private.base_location(p_delivery) and status = 'active'));
  end if;
  return v_out;
end;
$$;

-- 7. Chuyến đang có mà còn trống giá -------------------------------------------------------
create or replace function public.route_rate_pending(p_from date, p_to date)
returns table (
  id uuid, shipment_code text, trip_date date, customer_name text, carrier_name text, pickup_name text, delivery_name text, empty_return_name text,
  container_no text, plate_number text, tons numeric, vehicle_class text, need_customer boolean, need_carrier boolean,
  customer_price numeric, customer_unit text, carrier_price numeric, carrier_unit text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_3pl boolean := private.can_view_3pl();
begin
  perform private.require_route_rates('price_lists.view');
  return query
  with t as (
    select s.*, o.customer_id as cus, private.shipment_tons(s.id) as w,
           private.rate_vehicle_class(s.container_no, s.empty_return_location_id, s.vehicle_id, s.vehicle_type_id) as cls,
           private.rate_trailer_size(s.trailer_id) as size,
           coalesce(s.unit_price, 0) = 0 and s.receivable_id is null and s.price_list_id is null and not coalesce(s.no_charge, false) as nc,
           v_3pl and s.carrier_supplier_id is not null and not exists (select 1 from public.shipment_carrier_costs c where c.shipment_id = s.id and c.cost_kind = 'freight') as nk
    from public.shipments s join public.transport_orders o on o.id = s.order_id
    where s.status not in ('closed', 'cancelled')
      and s.pickup_at >= (p_from::timestamp at time zone 'Asia/Ho_Chi_Minh') and s.pickup_at < ((p_to + 1)::timestamp at time zone 'Asia/Ho_Chi_Minh')
      and not private.in_shared_truck(s.id, s.load_group_id)
  )
  select t.id, t.shipment_code::text, (t.pickup_at at time zone 'Asia/Ho_Chi_Minh')::date, c.name::text, case when v_3pl then sp.name::text end,
         lp.name::text, ld.name::text, le.name::text, t.container_no::text, v.plate_number::text, t.w, t.cls, t.nc, t.nk,
         rc.unit_price, rc.pricing_unit, rk.unit_price, rk.pricing_unit
  from t
  left join public.customers c on c.id = t.cus
  left join public.suppliers sp on sp.id = t.carrier_supplier_id
  left join public.locations lp on lp.id = t.pickup_location_id
  left join public.locations ld on ld.id = t.delivery_location_id
  left join public.locations le on le.id = t.empty_return_location_id
  left join public.vehicles v on v.id = t.vehicle_id
  left join lateral (select f.unit_price, f.pricing_unit from private.find_route_rate('customer', t.cus, t.pickup_location_id, t.delivery_location_id, t.empty_return_location_id, t.cls, t.size, t.w) f
                     where t.nc and cardinality(coalesce(t.extra_pickup_ids, '{}')) = 0 and (f.pricing_unit = 'trip' or t.w is not null)) rc on true
  left join lateral (select f.unit_price, f.pricing_unit from private.find_route_rate('carrier', t.carrier_supplier_id, t.pickup_location_id, t.delivery_location_id, t.empty_return_location_id, t.cls, t.size, t.w) f
                     where t.nk and cardinality(coalesce(t.extra_pickup_ids, '{}')) = 0 and (f.pricing_unit = 'trip' or t.w is not null)) rk on true
  where t.nc or t.nk
  order by t.pickup_at desc, t.shipment_code desc
  limit 2000;
end;
$$;

create or replace function public.apply_route_rates(p_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_code text;
  a int := 0;
  b int := 0;
  v_err text[] := '{}';
begin
  perform private.require_route_rates('price_lists.view');
  if not (private.has_perm('dispatch.update') or private.has_perm('shipments.update')) then
    raise exception 'Bạn không có quyền nhập cước chuyến' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_ids), 0) > 2000 then
    raise exception 'Mỗi lần tối đa 2,000 chuyến' using errcode = '22023';
  end if;
  for v_id, v_code in select id, shipment_code from public.shipments where id = any (p_ids) order by shipment_code loop
    begin
      if private.fill_customer_rate(v_id) then a := a + 1; end if;
      if private.can_view_3pl() and private.fill_carrier_rate(v_id, true) then b := b + 1; end if;
    exception when others then
      v_err := v_err || (v_code || ': ' || sqlerrm);
    end;
  end loop;
  return jsonb_build_object('customer', a, 'carrier', b, 'errors', to_jsonb(v_err));
end;
$$;

revoke all on function public.route_rates_from_trips(date, date), public.save_route_rates(jsonb), public.route_rate_pending(date, date), public.apply_route_rates(uuid[]),
  public.suggest_route_rates(uuid, uuid, uuid, uuid, uuid, text, uuid, uuid, numeric) from public, anon;
grant execute on function public.route_rates_from_trips(date, date), public.save_route_rates(jsonb), public.route_rate_pending(date, date), public.apply_route_rates(uuid[]),
  public.suggest_route_rates(uuid, uuid, uuid, uuid, uuid, text, uuid, uuid, numeric) to authenticated;

-- 8. Lập sẵn bảng giá (chỉ khi bảng còn trống) ------------------------------------------------
do $$
begin
  if not exists (select 1 from public.route_rates) then
    -- Giá xe cont LE đã sửa tay ở Bảng giá xe cont được giữ nguyên
    insert into public.route_rates (rate_kind, customer_id, pickup_location_id, delivery_location_id, empty_return_location_id, vehicle_class, container_size,
      unit_price, source, trip_count, price_min, price_max, last_trip_date, last_shipment_code, status, notes)
    select 'customer', customer_id, pickup_location_id, delivery_location_id, empty_return_location_id, 'cont', container_size,
      unit_price, 'manual', trip_count, price_min, price_max, last_trip_date, last_shipment_code, status, left(notes, 500)
    from public.container_price_lists where source = 'manual' and unit_price > 0
    on conflict do nothing;
    insert into public.route_rates (rate_kind, customer_id, supplier_id, pickup_location_id, delivery_location_id, empty_return_location_id, vehicle_class, container_size,
      max_tons, pricing_unit, unit_price, source, trip_count, price_min, price_max, last_trip_date, last_shipment_code)
    select t.rate_kind, t.customer_id, t.supplier_id, t.pickup_location_id, t.delivery_location_id, t.empty_return_location_id, t.vehicle_class, t.container_size,
      t.max_tons, t.pricing_unit, t.last_price, 'trips', t.trip_count, t.price_min, t.price_max, t.last_trip_date, t.last_shipment_code
    from private.route_rate_stats((now() at time zone 'Asia/Ho_Chi_Minh')::date - 180, (now() at time zone 'Asia/Ho_Chi_Minh')::date) t
    on conflict do nothing;
  end if;
end $$;

commit;

notify pgrst, 'reload schema';

-- Kết quả: số tuyến đã lập giá, và số tuyến có nhiều mức giá cần LE xem lại
select case rate_kind when 'customer' then 'Giá thu khách' else 'Giá trả 3PL' end as "Loại giá",
       count(*) as "Số tuyến", count(*) filter (where price_min <> price_max) as "Tuyến từng có nhiều giá"
from public.route_rates group by rate_kind order by 1;
