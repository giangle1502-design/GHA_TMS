-- =============================================================================
-- GHA 9060: Chuyển pháp nhân theo SỐ LƯỢNG (LE 11/12/2026)
--   Một phiếu có thể lấy một phần hàng của pháp nhân này, một phần của pháp nhân khác → ô "Số lượng chuyển".
--   * Phiếu lập tay / tồn đầu kỳ: chuyển hết thì đổi chủ hàng; chuyển một phần thì tách dòng (dòng cũ giảm số lượng,
--     thêm dòng cùng số phiếu cho pháp nhân mới).
--   * Phiếu tự động của chuyến: ghi phần tách vào bảng shipment_stock_owner_splits (chuyến, mã hàng, pháp nhân, số lượng)
--     rồi lập lại phiếu → chuyến lập lại phiếu vẫn giữ đúng phần tách; phần còn lại theo pháp nhân mặc định.
--   Chạy SAU 9059. Không xóa dữ liệu. Chạy lại nhiều lần không sao.
-- =============================================================================

create table if not exists public.shipment_stock_owner_splits (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  owner_customer_id uuid not null references public.customers(id) on delete cascade,
  quantity numeric not null check (quantity > 0),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (shipment_id, product_id, owner_customer_id)
);
comment on table public.shipment_stock_owner_splits is 'Kho GHA: phần hàng của chuyến thuộc pháp nhân khác (khác khách trên đơn), theo mã hàng + số lượng';
alter table public.shipment_stock_owner_splits enable row level security;
drop policy if exists shipment_stock_owner_splits_select on public.shipment_stock_owner_splits;
create policy shipment_stock_owner_splits_select on public.shipment_stock_owner_splits for select to authenticated
  using ((select private.has_perm('inventory.view')));
revoke all on public.shipment_stock_owner_splits from anon;
grant select on public.shipment_stock_owner_splits to authenticated;

-- 1. Phiếu tự động: chia số lượng theo phần tách pháp nhân
create or replace function private.stock_sync_shipment(p_shipment_id uuid, p_completed_now boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.shipments;
  t record;
  v_owner uuid;
  v_from uuid;
  v_to uuid;
  v_kind text;
  v_bin uuid;
  v_to_bin uuid;
  v_done timestamptz;
  v_since timestamptz;
  v_opening date;
  v_no text;
  v_date date;
begin
  select voucher_no into v_no from public.stock_entries where shipment_id = p_shipment_id and source = 'auto' limit 1;
  delete from public.stock_entries where shipment_id = p_shipment_id and source = 'auto';
  select * into s from public.shipments where id = p_shipment_id;
  if not found or s.status not in ('driver_completed', 'closed') then return; end if;
  if exists (select 1 from public.stock_entries where shipment_id = p_shipment_id and source = 'manual') then return; end if;
  -- 9058: theo NGÀY CHUYẾN CHẠY (ngày nhận hàng), không theo lúc bấm hoàn thành; chuyến không ghi ngày nhận hàng thì lấy giờ hoàn thành
  v_done := coalesce(s.pickup_at, s.completed_at, case when p_completed_now then now() end);
  v_date := (v_done at time zone 'Asia/Ho_Chi_Minh')::date;
  select * into t from private.stock_target(p_shipment_id);
  -- Chỉ chuyến chạy từ mốc tồn kho (inventory.auto_from = 01/11/2026 từ 9058) mới cộng / trừ tồn
  select (value #>> '{}')::timestamptz into v_since from public.system_settings where key = 'inventory.auto_from';
  if v_since is not null and v_done < v_since then return; end if;

  if t.kind = 'none' then
    return;
  elsif t.kind in ('receipt', 'issue') then
    -- Đã chọn trên đơn / chuyến: vị trí đã chọn, nếu chưa chọn thì vị trí gắn trực tiếp với điểm giao (nhập) / điểm nhận (xuất)
    v_kind := t.kind;
    v_bin := coalesce(t.bin_id, (select b.id from public.warehouse_bins b
                                 where b.is_active and b.location_id = case when t.kind = 'receipt' then s.delivery_location_id else s.pickup_location_id end
                                 order by b.sort_order, b.code limit 1));
    if v_bin is null then return; end if;  -- chờ chọn vị trí
    -- Chuyến hoàn thành trước ngày nhập tồn đầu kỳ của vị trí đã nằm trong số tồn đầu kỳ
    select min(e.entry_date) into v_opening from public.stock_entries e where e.kind = 'opening' and e.bin_id = v_bin;
    if v_opening is not null and v_date < v_opening then return; end if;
  else
    -- Không chọn: theo địa điểm gắn với kho, chỉ chuyến hoàn thành từ lúc chạy 9025
    v_from := private.stock_bin_for_location(s.pickup_location_id);
    v_to := private.stock_bin_for_location(s.delivery_location_id);
    if v_from is null and v_to is null then return; end if;
    if v_from is not null and v_to is not null then
      if v_from = v_to then return; end if;
      v_kind := 'transfer'; v_bin := v_from; v_to_bin := v_to;
    elsif v_to is not null then
      v_kind := 'receipt'; v_bin := v_to;
    else
      v_kind := 'issue'; v_bin := v_from;
    end if;
  end if;

  if not exists (select 1 from public.shipment_items i where i.shipment_id = p_shipment_id and i.product_id is not null and coalesce(i.quantity, 0) > 0) then
    return;
  end if;
  -- Số phiếu theo loại + tháng của ngày chuyến chạy (đổi tháng thì cấp số mới)
  if v_no is null or v_no !~ ('^' || case v_kind when 'receipt' then 'PN' when 'issue' then 'PX' else 'CK' end || '-' || to_char(v_date, 'YYMM') || '-') then
    v_no := private.stock_voucher_no(v_kind, v_date);
  end if;
  select o.customer_id into v_owner from public.transport_orders o where o.id = s.order_id;
  -- 9060: tách pháp nhân theo số lượng (shipment_stock_owner_splits); phần còn lại thuộc pháp nhân mặc định
  insert into public.stock_entries (voucher_no, entry_date, kind, bin_id, to_bin_id, product_id, quantity, unit,
                                    owner_customer_id, shipment_id, ref_no, partner, notes, source)
  with it as (
    select i.product_id, sum(i.quantity) as q, min(i.line_no) as ln
    from public.shipment_items i
    where i.shipment_id = p_shipment_id and i.product_id is not null and coalesce(i.quantity, 0) > 0
    group by i.product_id
  ), sp as (
    select x.product_id, x.owner_customer_id, x.quantity,
           coalesce(sum(x.quantity) over (partition by x.product_id order by x.created_at, x.id
                                          rows between unbounded preceding and 1 preceding), 0) as before
    from public.shipment_stock_owner_splits x
    where x.shipment_id = p_shipment_id
  ), alloc as (
    select it.product_id, sp.owner_customer_id as owner, least(sp.quantity, greatest(it.q - sp.before, 0)) as q, it.ln
    from it join sp on sp.product_id = it.product_id
  ), allx as (
    select product_id, owner, q, ln from alloc
    union all
    select it.product_id, null::uuid, it.q - coalesce((select sum(a.q) from alloc a where a.product_id = it.product_id), 0), it.ln
    from it
  )
  select v_no, v_date, v_kind, v_bin, v_to_bin, a.product_id, sum(a.q), null,
         coalesce(a.owner, s.stock_owner_customer_id, v_owner, p.owner_customer_id), s.id, s.shipment_code,
         nullif(concat_ws(' · ', v.plate_number, s.container_no), ''),
         'Tự lập khi chuyến hoàn thành', 'auto'
  from allx a
  join public.products p on p.id = a.product_id
  left join public.vehicles v on v.id = s.vehicle_id
  where a.q > 0
  group by a.product_id, coalesce(a.owner, s.stock_owner_customer_id, v_owner, p.owner_customer_id), a.ln, v.plate_number
  order by a.ln;
end;
$$;
revoke all on function private.stock_sync_shipment(uuid, boolean) from public, anon, authenticated;

-- 2. Đổi pháp nhân: p_quantity trống = chuyển hết từng dòng đã chọn; có số = chỉ một dòng, chuyển đúng số lượng đó
drop function if exists public.stock_change_owner(uuid[], uuid);
create or replace function public.stock_change_owner(p_entry_ids uuid[], p_owner uuid, p_quantity numeric default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  e public.stock_entries;
  q numeric;
  n int := 0;
  v_ship uuid[] := '{}';
begin
  if not private.has_perm('inventory.update') then
    raise exception 'Bạn không có quyền sửa phiếu kho' using errcode = '42501';
  end if;
  if p_owner is null or not exists (select 1 from public.customers c where c.id = p_owner) then
    raise exception 'Chọn pháp nhân (công ty) nhận hàng' using errcode = '23514';
  end if;
  if coalesce(array_length(p_entry_ids, 1), 0) = 0 then
    raise exception 'Chưa chọn phiếu nào' using errcode = '23514';
  end if;
  if p_quantity is not null and (array_length(p_entry_ids, 1) <> 1 or p_quantity <= 0) then
    raise exception 'Chuyển theo số lượng: chọn đúng một dòng phiếu và nhập số lượng lớn hơn 0' using errcode = '23514';
  end if;

  for e in select * from public.stock_entries x where x.id = any (p_entry_ids) order by x.entry_date, x.voucher_no loop
    continue when e.owner_customer_id is not distinct from p_owner;
    q := coalesce(p_quantity, e.quantity);
    if q > e.quantity then
      raise exception 'Số lượng chuyển (%) lớn hơn số lượng trên phiếu % (%)', q, e.voucher_no, e.quantity using errcode = '23514';
    end if;
    if e.source = 'auto' and e.shipment_id is not null then
      -- Bớt ở phần tách của pháp nhân cũ (nếu có), cộng vào phần tách của pháp nhân mới
      update public.shipment_stock_owner_splits set quantity = quantity - q
      where shipment_id = e.shipment_id and product_id = e.product_id and owner_customer_id = e.owner_customer_id;
      delete from public.shipment_stock_owner_splits
      where shipment_id = e.shipment_id and product_id = e.product_id and owner_customer_id = e.owner_customer_id and quantity <= 0;
      insert into public.shipment_stock_owner_splits (shipment_id, product_id, owner_customer_id, quantity)
      values (e.shipment_id, e.product_id, p_owner, q)
      on conflict (shipment_id, product_id, owner_customer_id) do update set quantity = public.shipment_stock_owner_splits.quantity + excluded.quantity;
      if not e.shipment_id = any (v_ship) then v_ship := v_ship || e.shipment_id; end if;
    elsif q = e.quantity then
      update public.stock_entries set owner_customer_id = p_owner where id = e.id;
    else
      update public.stock_entries set quantity = quantity - q where id = e.id;
      insert into public.stock_entries (voucher_no, entry_date, kind, bin_id, to_bin_id, product_id, quantity, unit,
                                        owner_customer_id, shipment_id, ref_no, partner, notes, source)
      values (e.voucher_no, e.entry_date, e.kind, e.bin_id, e.to_bin_id, e.product_id, q, e.unit,
              p_owner, e.shipment_id, e.ref_no, e.partner, e.notes, e.source);
    end if;
    n := n + 1;
  end loop;
  for i in 1 .. coalesce(array_length(v_ship, 1), 0) loop
    perform private.stock_sync_shipment(v_ship[i]);
  end loop;
  return n;
end;
$$;
revoke all on function public.stock_change_owner(uuid[], uuid, numeric) from public, anon;
grant execute on function public.stock_change_owner(uuid[], uuid, numeric) to authenticated;

notify pgrst, 'reload schema';
