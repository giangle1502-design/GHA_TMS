-- =============================================================================
-- GHA 9043: Kho GHA tự cộng / trừ tồn theo điểm nhận, điểm giao (LE 30/11/2026)
--   * Chuyến KHÔNG chọn ô "Kho GHA" trên đơn / chuyến:
--       - Điểm giao là bãi GHA (tên / mã địa điểm có chữ GHA đứng riêng, VD "Bãi xe GHA", "Kho GHA", "GHA1";
--         hoặc địa điểm đã gắn với kho / vị trí GHA)            → NHẬP kho (cộng tồn) vào GHA1 / GHA2
--       - Điểm nhận là bãi GHA                                    → XUẤT kho (trừ tồn) từ GHA1 / GHA2
--       - Cả hai đều là bãi GHA                                   → theo vị trí gắn với địa điểm (chuyển GHA1 ↔ GHA2)
--     Trước đây chỉ tính khi địa điểm đã gắn với kho trong tab Kho / Vị trí, nên chuyến tới "Bãi xe GHA" bị bỏ sót.
--   * Chưa chọn GHA1 / GHA2: chưa cộng / trừ, chuyến hiện trong danh sách "chưa chọn vị trí" (Điều phối, Quản lý
--     chuyến, Kho → Chuyến qua kho) để chọn; chọn xong thì phiếu tự lập.
--   * Vẫn KHÔNG tính ngược: chỉ chuyến hoàn thành từ mốc đặt lại tồn kho (system_settings 'inventory.auto_from',
--     đặt khi chạy dat-lai-ton-kho-21-11-2026.sql), phiếu ghi theo ngày hoàn thành.
--   * Chọn tay trên đơn / chuyến (kể cả "Không qua kho GHA") vẫn được ưu tiên.
-- Không xóa, không sửa dữ liệu nghiệp vụ có sẵn. Chạy lại nhiều lần không sao.
-- =============================================================================

-- 1. Địa điểm là bãi / kho GHA
create or replace function private.is_gha_location(p_location_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_location_id is not null and exists (
    select 1 from public.locations l
    where l.id = p_location_id
      and (coalesce(l.name, '') ~* '(^|[^[:alnum:]])gha([^[:alpha:]]|$)'
           or coalesce(l.code, '') ~* '(^|[^[:alnum:]])gha([^[:alpha:]]|$)'
           or exists (select 1 from public.warehouse_bins b where b.is_active and b.location_id = l.id)
           or exists (select 1 from public.warehouses w where w.is_active and w.location_id = l.id))
  )
$$;
revoke all on function private.is_gha_location(uuid) from public, anon;
grant execute on function private.is_gha_location(uuid) to authenticated;

-- 2. Kho GHA của một chuyến: chọn trên chuyến > chọn trên đơn > theo điểm nhận / giao là bãi GHA
create or replace function private.stock_target(p_shipment_id uuid, out kind text, out bin_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  with x as (
    select s.stock_kind as sk, s.stock_bin_id as sb, o.stock_kind as ok, o.stock_bin_id as ob,
           private.is_gha_location(s.pickup_location_id) as from_gha,
           private.is_gha_location(s.delivery_location_id) as to_gha
    from public.shipments s
    join public.transport_orders o on o.id = s.order_id
    where s.id = p_shipment_id
  )
  select case when sk is not null then sk
              when ok is not null then ok
              when to_gha and not from_gha then 'receipt'
              when from_gha and not to_gha then 'issue' end,
         case when sk is not null then coalesce(sb, case when sk = ok then ob end)
              else coalesce(sb, ob) end
  from x
$$;
revoke all on function private.stock_target(uuid) from public, anon;
grant execute on function private.stock_target(uuid) to authenticated;

-- 3. Chuyến qua bãi GHA chưa chọn vị trí GHA1 / GHA2 (để nhắc): chuyến chưa hoàn thành, hoặc hoàn thành từ mốc tồn kho
create or replace function public.stock_trips_needing_bin(p_limit int default 200)
returns table (shipment_id uuid, shipment_code text, kind text, place_name text, trip_at timestamptz, is_completed boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with since as (
    select (value #>> '{}')::timestamptz as t from public.system_settings where key = 'inventory.auto_from'
  )
  select s.id, s.shipment_code, t.kind,
         case when t.kind = 'receipt' then dl.name else pl.name end,
         coalesce(s.completed_at, s.pickup_at),
         s.status in ('driver_completed', 'closed')
  from public.shipments s
  cross join lateral private.stock_target(s.id) t
  left join public.locations pl on pl.id = s.pickup_location_id
  left join public.locations dl on dl.id = s.delivery_location_id
  where private.has_perm('inventory.view')
    and s.status not in ('cancelled', 'rejected')
    and t.kind in ('receipt', 'issue')
    and t.bin_id is null
    -- vị trí gắn trực tiếp với địa điểm thì không cần chọn
    and not exists (select 1 from public.warehouse_bins b where b.is_active
                    and b.location_id = case when t.kind = 'receipt' then s.delivery_location_id else s.pickup_location_id end)
    and not exists (select 1 from public.stock_entries e where e.shipment_id = s.id)
    and exists (select 1 from public.shipment_items i where i.shipment_id = s.id and coalesce(i.quantity, 0) > 0)
    and (s.status not in ('driver_completed', 'closed')
         or coalesce(s.completed_at, s.pickup_at) >= coalesce((select t from since), '-infinity'::timestamptz))
    -- chuyến chưa hoàn thành quá cũ (nhận hàng trước mốc tồn kho hơn 30 ngày) thì bỏ qua
    and (s.status in ('driver_completed', 'closed')
         or s.pickup_at is null
         or s.pickup_at >= coalesce((select t from since), '-infinity'::timestamptz) - interval '30 days')
  order by s.status in ('driver_completed', 'closed') desc, coalesce(s.completed_at, s.pickup_at) desc nulls last
  limit greatest(1, least(coalesce(p_limit, 200), 500))
$$;
revoke all on function public.stock_trips_needing_bin(int) from public, anon;
grant execute on function public.stock_trips_needing_bin(int) to authenticated;

-- 4. Lập phiếu cho các chuyến đã hoàn thành TỪ MỐC tồn kho mà trước đây bị bỏ sót (chỉ chuyến đã có vị trí;
--    chuyến chưa chọn GHA1 / GHA2 thì chờ chọn). Chuyến hoàn thành trước mốc: không đụng tới.
do $$
declare
  v_since timestamptz;
  r record;
  n_before int;
  n_after int;
begin
  select (value #>> '{}')::timestamptz into v_since from public.system_settings where key = 'inventory.auto_from';
  if v_since is null then
    raise notice 'Chưa có mốc tồn kho (inventory.auto_from): không lập phiếu bù.';
    return;
  end if;
  select count(distinct shipment_id) into n_before from public.stock_entries where source = 'auto';
  for r in
    select s.id from public.shipments s
    where s.status in ('driver_completed', 'closed')
      and coalesce(s.completed_at, s.pickup_at) >= v_since
      and not exists (select 1 from public.stock_entries e where e.shipment_id = s.id)
  loop
    perform private.stock_sync_shipment(r.id);
  end loop;
  select count(distinct shipment_id) into n_after from public.stock_entries where source = 'auto';
  raise notice 'Mốc tồn kho: % (giờ VN). Đã lập phiếu bù cho % chuyến hoàn thành sau mốc.',
    to_char(v_since at time zone 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY HH24:MI'), n_after - n_before;
end $$;

notify pgrst, 'reload schema';
