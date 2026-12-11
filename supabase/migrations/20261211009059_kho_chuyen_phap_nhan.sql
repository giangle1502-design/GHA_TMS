-- =============================================================================
-- GHA 9059: Chuyển hàng tồn kho sang pháp nhân khác (LE 11/12/2026)
--   Cước vận tải vẫn theo khách trên đơn, nhưng hàng trong Kho GHA thuộc pháp nhân khách ký hợp đồng
--   (VD đơn PLA xuất HDPEFJ00952 nhưng hàng là của VIỆT AN PHA). Công cụ ở Kho GHA → "Chuyển pháp nhân":
--   chọn phiếu, chọn pháp nhân mới:
--   * Phiếu lập tay / tồn đầu kỳ: đổi chủ hàng trực tiếp trên phiếu.
--   * Phiếu tự động của chuyến: ghi pháp nhân vào chuyến (shipments.stock_owner_customer_id) rồi lập lại phiếu,
--     nên chuyến sửa lại / hoàn thành lại vẫn giữ đúng pháp nhân.
--   Chạy SAU 9058. Không xóa dữ liệu. Chạy lại nhiều lần không sao.
-- =============================================================================

alter table public.shipments add column if not exists stock_owner_customer_id uuid references public.customers(id) on delete set null;
comment on column public.shipments.stock_owner_customer_id is 'Kho GHA: pháp nhân sở hữu hàng (khác khách trên đơn); trống = theo khách trên đơn';

-- 1. Phiếu tự động: ưu tiên pháp nhân ghi trên chuyến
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
         coalesce(s.stock_owner_customer_id, v_owner, p.owner_customer_id), s.id, s.shipment_code,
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

-- 2. Đổi pháp nhân cho các phiếu đã chọn. Trả về số dòng phiếu đã đổi.
create or replace function public.stock_change_owner(p_entry_ids uuid[], p_owner uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n_manual int := 0;
  n_auto int := 0;
  r record;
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

  update public.stock_entries e set owner_customer_id = p_owner
  where e.id = any (p_entry_ids) and e.source <> 'auto' and e.owner_customer_id is distinct from p_owner;
  get diagnostics n_manual = row_count;

  for r in
    select distinct e.shipment_id from public.stock_entries e
    where e.id = any (p_entry_ids) and e.source = 'auto' and e.shipment_id is not null
  loop
    update public.shipments set stock_owner_customer_id = p_owner where id = r.shipment_id;
    perform private.stock_sync_shipment(r.shipment_id);
    n_auto := n_auto + (select count(*) from public.stock_entries e where e.shipment_id = r.shipment_id and e.source = 'auto');
  end loop;
  return n_manual + n_auto;
end;
$$;
revoke all on function public.stock_change_owner(uuid[], uuid) from public, anon;
grant execute on function public.stock_change_owner(uuid[], uuid) to authenticated;

notify pgrst, 'reload schema';
