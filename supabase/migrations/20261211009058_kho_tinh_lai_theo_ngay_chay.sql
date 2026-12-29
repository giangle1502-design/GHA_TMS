-- =============================================================================
-- GHA 9058: Kho GHA tính lại từ 01/11/2026 theo NGÀY CHUYẾN CHẠY (LE 11/12/2026)
--   LE đã sửa mã hàng trên các đơn; chọn "Lập lại từ 01/11 theo ngày chạy":
--   * Phiếu nhập / xuất tự động ghi theo ngày nhận hàng của chuyến (trước đây theo lúc bấm hoàn thành, nên chuyến
--     13/11 bấm hoàn thành 02/12 bị tính vào tháng 12). Vẫn chỉ lập khi chuyến đã hoàn thành.
--   * Mốc tồn kho (system_settings 'inventory.auto_from') dời về 01/11/2026 00:00 giờ VN.
--   * Tồn đầu kỳ cũ ngày 21/11 (phiếu DK-261121) bị XÓA vì đã gồm hàng của các chuyến 01–21/11 (tính lại sẽ trùng).
--     LE nhập lại tồn đầu ngày 01/11 sau khi chạy file này (Kho GHA → Báo cáo xuất nhập tồn → Tồn đầu kỳ).
--   * Chuyến từ 01/11 qua Bãi xe GHA chưa chọn GHA1 / GHA2: gán GHA1, riêng mã HDPEFJ00952 gán GHA2
--     (theo LE 18/11 + tồn đầu kỳ 21/11). Chuyến có mã MAUTEST (thử), chuyến không qua bãi GHA mà đơn bị gán
--     "Xuất kho GHA" (cảng / KNQ → khách) → "Không qua kho GHA".
--   * Phiếu LE lập tay giữ nguyên (phiếu tay của chuyến vẫn thay phiếu tự động).
--   Sao lưu toàn bộ phiếu kho trước khi đổi: private.backup_9058_stock_entries. Chạy lại nhiều lần không sao.
-- =============================================================================

-- 0. Sao lưu (chỉ lần chạy đầu)
do $$
begin
  if to_regclass('private.backup_9058_stock_entries') is null then
    create table private.backup_9058_stock_entries as select * from public.stock_entries;
  end if;
end $$;

-- 1. Phiếu tự động theo ngày chuyến chạy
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
  insert into public.stock_entries (voucher_no, entry_date, kind, bin_id, to_bin_id, product_id, quantity, unit,
                                    owner_customer_id, shipment_id, ref_no, partner, notes, source)
  select v_no, v_date, v_kind, v_bin, v_to_bin, i.product_id, i.quantity, null,
         coalesce(v_owner, p.owner_customer_id), s.id, s.shipment_code,
         nullif(concat_ws(' · ', v.plate_number, s.container_no), ''),
         'Tự lập khi chuyến hoàn thành', 'auto'
  from public.shipment_items i
  join public.products p on p.id = i.product_id
  left join public.vehicles v on v.id = s.vehicle_id
  where i.shipment_id = p_shipment_id and coalesce(i.quantity, 0) > 0
  order by i.line_no;
end;
$$;
revoke all on function private.stock_sync_shipment(uuid, boolean) from public, anon, authenticated;


-- 2. Nhắc chọn GHA1 / GHA2: mốc theo ngày chuyến chạy
create or replace function public.stock_trips_needing_bin(p_limit int default 200)
returns table (shipment_id uuid, shipment_code text, kind text, place_name text, trip_at timestamptz, is_completed boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with since as (
    select (value #>> '{}')::timestamptz as t from public.system_settings where key = 'inventory.auto_from'
  ),
  c0 as materialized (
    select s.id, s.shipment_code, s.status, s.completed_at, s.pickup_at, s.pickup_location_id, s.delivery_location_id,
           s.stock_kind as sk, o.stock_kind as ok
    from public.shipments s
    join public.transport_orders o on o.id = s.order_id
    where s.status not in ('cancelled', 'rejected')
      and not exists (select 1 from public.stock_entries e where e.shipment_id = s.id)
      and exists (select 1 from public.shipment_items i where i.shipment_id = s.id and coalesce(i.quantity, 0) > 0)
      and (s.status not in ('driver_completed', 'closed')
           or coalesce(s.pickup_at, s.completed_at) >= coalesce((select t from since), '-infinity'::timestamptz))
      -- chuyến chưa hoàn thành quá cũ (nhận hàng trước mốc tồn kho hơn 30 ngày) thì bỏ qua
      and (s.status in ('driver_completed', 'closed')
           or s.pickup_at is null
           or s.pickup_at >= coalesce((select t from since), '-infinity'::timestamptz) - interval '30 days')
  ),
  gha as materialized (
    select x.id from (select pickup_location_id as id from c0 union select delivery_location_id from c0) x
    where private.is_gha_location(x.id)
  ),
  c as materialized (
    select * from c0
    where sk is not null or ok is not null
       or pickup_location_id in (select id from gha) or delivery_location_id in (select id from gha)
  )
  select s.id, s.shipment_code, t.kind,
         case when t.kind = 'receipt' then dl.name else pl.name end,
         coalesce(s.pickup_at, s.completed_at),
         s.status in ('driver_completed', 'closed')
  from c s
  cross join lateral private.stock_target(s.id) t
  left join public.locations pl on pl.id = s.pickup_location_id
  left join public.locations dl on dl.id = s.delivery_location_id
  where private.has_perm('inventory.view')
    and t.kind in ('receipt', 'issue')
    and t.bin_id is null
    and not exists (select 1 from public.warehouse_bins b where b.is_active
                    and b.location_id = case when t.kind = 'receipt' then s.delivery_location_id else s.pickup_location_id end)
  order by s.status in ('driver_completed', 'closed') desc, coalesce(s.pickup_at, s.completed_at) desc nulls last
  limit greatest(1, least(coalesce(p_limit, 200), 500))
$$;
revoke all on function public.stock_trips_needing_bin(int) from public, anon;
grant execute on function public.stock_trips_needing_bin(int) to authenticated;

-- 3. Dữ liệu: mốc 01/11, bỏ tồn đầu kỳ 21/11, gán vị trí còn thiếu, lập lại phiếu tự động
do $$
declare
  v_since constant timestamptz := '2026-11-01 00:00:00+07';
  v_gha1 uuid;
  v_gha2 uuid;
  r record;
  n_open int;
  n_bin int;
  n_test int;
  n_route int;
  n_sync int := 0;
  n_auto int;
  n_wait int;
begin
  insert into public.system_settings (key, value)
  values ('inventory.auto_from', to_jsonb(v_since))
  on conflict (key) do update set value = excluded.value;

  -- Tồn đầu kỳ cũ 21/11 (đã sao lưu ở bước 0)
  delete from public.stock_entries where kind = 'opening' and voucher_no = 'DK-261121';
  get diagnostics n_open = row_count;

  select id into v_gha1 from public.warehouse_bins where code = 'GHA1' and is_active limit 1;
  select id into v_gha2 from public.warehouse_bins where code = 'GHA2' and is_active limit 1;

  -- Chuyến hàng thử (mã MAUTEST): không qua kho
  update public.shipments s set stock_kind = 'none'
  where s.stock_kind is null and s.pickup_at >= v_since
    and exists (select 1 from public.shipment_items i join public.products p on p.id = i.product_id
                where i.shipment_id = s.id and p.code = 'MAUTEST');
  get diagnostics n_test = row_count;

  -- Chuyến từ 01/11 KHÔNG qua bãi GHA nhưng đơn bị gán "Xuất kho GHA" (lỗi tệp gan-gha1 18/11, VD SNOV-0030, 0035–0039,
  -- 0046: cảng / KNQ → khách): đặt "Không qua kho GHA" trên chuyến để không trừ tồn
  update public.shipments s set stock_kind = 'none'
  where s.pickup_at >= v_since
    and s.status not in ('cancelled', 'rejected')
    and coalesce(s.stock_kind, '') <> 'none'
    and not private.is_gha_location(s.pickup_location_id)
    and not private.is_gha_location(s.delivery_location_id)
    and (select t.kind from private.stock_target(s.id) t) in ('receipt', 'issue')
    and not exists (select 1 from public.stock_entries e where e.shipment_id = s.id and e.source = 'manual');
  get diagnostics n_route = row_count;

  -- Chuyến từ 01/11 qua Bãi xe GHA chưa có vị trí: GHA1, mã HDPEFJ00952 → GHA2
  update public.shipments s
  set stock_bin_id = case when exists (select 1 from public.shipment_items i join public.products p on p.id = i.product_id
                                       where i.shipment_id = s.id and p.code = 'HDPEFJ00952') then coalesce(v_gha2, v_gha1) else v_gha1 end
  from public.transport_orders o
  where o.id = s.order_id
    and s.status not in ('cancelled', 'rejected')
    and s.pickup_at >= v_since
    and s.stock_bin_id is null and o.stock_bin_id is null
    and coalesce(s.stock_kind, '') <> 'none'
    and (select t.kind from private.stock_target(s.id) t) in ('receipt', 'issue')
    and not exists (select 1 from public.stock_entries e where e.shipment_id = s.id and e.source = 'manual');
  get diagnostics n_bin = row_count;

  -- Lập lại phiếu tự động cho mọi chuyến hoàn thành từ 01/11 (và chuyến đang có phiếu tự động)
  for r in
    select s.id from public.shipments s
    where (s.status in ('driver_completed', 'closed') and coalesce(s.pickup_at, s.completed_at) >= v_since)
       or exists (select 1 from public.stock_entries e where e.shipment_id = s.id and e.source = 'auto')
  loop
    perform private.stock_sync_shipment(r.id);
    n_sync := n_sync + 1;
  end loop;

  select count(distinct shipment_id) into n_auto from public.stock_entries where source = 'auto';
  select count(*) into n_wait from public.shipments s
  where s.status in ('driver_completed', 'closed') and coalesce(s.pickup_at, s.completed_at) >= v_since
    and not exists (select 1 from public.stock_entries e where e.shipment_id = s.id)
    and exists (select 1 from public.shipment_items i where i.shipment_id = s.id and i.product_id is not null and coalesce(i.quantity, 0) > 0)
    and (select t.kind from private.stock_target(s.id) t) in ('receipt', 'issue');
  raise notice 'Mốc tồn kho: 01/11/2026. Đã xóa % dòng tồn đầu kỳ 21/11. Gán vị trí cho % chuyến; % chuyến hàng thử và % chuyến không qua bãi GHA đặt Không qua kho. Rà % chuyến: % chuyến có phiếu tự động; % chuyến còn chờ chọn GHA1/GHA2.',
    n_open, n_bin, n_test, n_route, n_sync, n_auto, n_wait;
end $$;

notify pgrst, 'reload schema';
