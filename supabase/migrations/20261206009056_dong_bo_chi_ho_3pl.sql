-- =============================================================================
-- GHA 9056: CHI HỘ THU KHÁCH ↔ CHI HỘ TRẢ 3PL LUÔN KHỚP (06/12/2026)
--   LE 06/12/2026: Bảng kê 3PL có "Phí cược cont" mà doanh thu không có. Nguyên nhân: LE nhập nhầm cược cont ở phía
--   thu khách rồi đổi sang Phí nâng, nhưng dòng chi hộ 3PL (đã chép từ thu khách) vẫn là cược cont → không cập nhật qua;
--   sau đó trang Chi hộ chờ chuyển 3PL chép thêm Phí nâng → nhà xe bị tính trùng 1,300,000/chuyến (SNOV-0011, SNOV-0016).
--   Sửa:
--     1. Tự đồng bộ hai chiều theo LOẠI PHÍ chi hộ (không gồm bốc xếp) của chuyến xe 3PL, sửa ở bất kỳ màn hình nào
--        (Nhập doanh thu và chi phí, Nhập cước, Sửa đơn, app tài xế, nhập Excel…):
--        • Sửa số tiền phí chi hộ thu khách → dòng chi hộ 3PL CÙNG loại phí (nếu có) đổi theo.
--        • Đổi loại phí (xóa loại A, thêm loại B cùng số tiền) → dòng chi hộ 3PL loại A đổi thành loại B.
--        • Xóa phí chi hộ thu khách → xóa dòng chi hộ 3PL cùng loại phí, cùng số tiền.
--        • Ngược lại, sửa số tiền / đổi loại chi hộ 3PL → phí chi hộ thu khách cùng loại đổi theo (chuyến chưa lập công nợ
--          phải thu). Xóa chi hộ 3PL KHÔNG xóa phí thu khách (GHA có thể tự trả).
--        Không tự THÊM dòng 3PL khi thu khách có loại phí mới: vẫn qua trang Chi hộ chờ chuyển 3PL (GHA có thể tự trả).
--        Phí đã "Bỏ qua (không trả 3PL)" không đồng bộ.
--     2. align_pass_carrier(chuyến): nút "Lấy theo thu khách" trên Nhập doanh thu và chi phí, đặt chi hộ 3PL = chi hộ
--        thu khách theo từng loại phí (dòng 3PL chưa ghi loại phí / loại phí khách không có bị thay).
--     3. Chi hộ chờ chuyển 3PL: dòng chi hộ 3PL ghi loại phí khác (khách không có loại đó) cũng tính là đã chuyển,
--        và transfer_pass_to_carrier không chép nếu nhà xe đã có khoản cùng số tiền dưới loại phí khác → hết chép trùng.
--     4. Sửa dữ liệu: xóa dòng chi hộ 3PL "Phí cược cont" 1,300,000 nhập nhầm ở SNOV-0011, SNOV-0016 (giữ Phí nâng).
--   Chạy lại nhiều lần không sao.
-- =============================================================================

-- Số tiền chi hộ (một loại phí) của một chuyến ở mỗi phía
create or replace function private.pass_sum(p_side text, p_shipment_id uuid, p_type uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select case when p_side = 'kh' then
    (select sum(f.amount) from public.shipment_fees f where f.shipment_id = p_shipment_id and f.fee_type_id = p_type and f.fee_kind = 'pass_through')
  else
    (select sum(c.amount) from public.shipment_carrier_costs c where c.shipment_id = p_shipment_id and c.fee_type_id = p_type and c.cost_kind = 'pass_through')
  end
$$;
revoke all on function private.pass_sum(text, uuid, uuid) from public, anon, authenticated;

-- Loại phí chi hộ được đồng bộ (không gồm bốc xếp)
create or replace function private.pass_sync_type(p_type uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_type is not null and exists (select 1 from public.fee_types t where t.id = p_type and not coalesce(t.is_loading, false))
$$;
revoke all on function private.pass_sync_type(uuid) from public, anon, authenticated;

-- Bảng tạm trong giao dịch: số tiền TRƯỚC khi sửa của từng (phía, chuyến, loại phí)
create or replace function private.pass_sync_pre_table()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if to_regclass('pg_temp.pass_sync_pre') is null then
    create temp table pass_sync_pre (
      side text not null, shipment_id uuid not null, fee_type_id uuid not null,
      pre numeric not null default 0, done boolean not null default false,
      primary key (side, shipment_id, fee_type_id)
    ) on commit delete rows;
  end if;
end;
$$;
revoke all on function private.pass_sync_pre_table() from public, anon, authenticated;

-- Trigger ngay sau mỗi dòng: ghi lại số tiền trước khi sửa (lần đầu chạm trong giao dịch)
create or replace function private.pass_sync_mark()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_side text := case when tg_table_name = 'shipment_fees' then 'kh' else 'c3' end;
  v_sid uuid;
  v_type uuid;
  v_old numeric;
  v_new numeric;
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  kind_col text := case when tg_table_name = 'shipment_fees' then 'fee_kind' else 'cost_kind' end;
begin
  if coalesce(current_setting('gha.pass_sync', true), '') = 'on' then
    return null;
  end if;
  for v_sid, v_type in
    select distinct (x ->> 'shipment_id')::uuid, (x ->> 'fee_type_id')::uuid
    from (select o as x union all select n) z
    where x is not null and x ->> kind_col = 'pass_through' and x ->> 'fee_type_id' is not null
  loop
    continue when not private.pass_sync_type(v_type);
    v_old := case when o is not null and o ->> kind_col = 'pass_through' and (o ->> 'fee_type_id')::uuid = v_type and (o ->> 'shipment_id')::uuid = v_sid
                  then (o ->> 'amount')::numeric else 0 end;
    v_new := case when n is not null and n ->> kind_col = 'pass_through' and (n ->> 'fee_type_id')::uuid = v_type and (n ->> 'shipment_id')::uuid = v_sid
                  then (n ->> 'amount')::numeric else 0 end;
    perform private.pass_sync_pre_table();
    insert into pg_temp.pass_sync_pre (side, shipment_id, fee_type_id, pre)
    values (v_side, v_sid, v_type, coalesce(private.pass_sum(v_side, v_sid, v_type), 0) - v_new + v_old)
    on conflict (side, shipment_id, fee_type_id) do update
      set pre = case when pass_sync_pre.done then excluded.pre else pass_sync_pre.pre end, done = false;
  end loop;
  return null;
end;
$$;
revoke all on function private.pass_sync_mark() from public, anon, authenticated;

-- Cập nhật tổng chi hộ / phí khác lưu sẵn trên chuyến (như set_shipment_fees)
create or replace function private.refresh_shipment_fee_totals(p_shipment_id uuid)
returns void language sql security definer set search_path = '' as $$
  update public.shipments s
  set extra_fee_amount = x.extra, pass_through_amount = x.pass
  from (select coalesce(sum(amount) filter (where fee_kind <> 'pass_through'), 0) as extra,
               coalesce(sum(amount) filter (where fee_kind = 'pass_through'), 0) as pass
        from public.shipment_fees where shipment_id = p_shipment_id) x
  where s.id = p_shipment_id and (s.extra_fee_amount, s.pass_through_amount) is distinct from (x.extra, x.pass)
$$;
revoke all on function private.refresh_shipment_fee_totals(uuid) from public, anon, authenticated;

-- Đồng bộ sang phía còn lại cho 1 (phía vừa sửa, chuyến, loại phí)
create or replace function private.pass_mirror(p_side text, p_sid uuid, p_type uuid, p_pre numeric, p_now numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare
  s public.shipments;
  v_other text := case when p_side = 'kh' then 'c3' else 'kh' end;
  v_have numeric;
  v_alt uuid;
  v_name text;
  v_first uuid;
begin
  select * into s from public.shipments where id = p_sid;
  if s.id is null or s.status = 'cancelled' or private.shipment_carrier_of(s.id) is null then
    return;
  end if;
  if exists (select 1 from public.shipment_pass_carrier_skip k where k.shipment_id = p_sid and k.fee_type_id = p_type) then
    return;
  end if;
  -- Phía thu khách đã lập công nợ phải thu: không sửa thu khách
  if v_other = 'kh' and s.receivable_id is not null then
    return;
  end if;
  v_have := private.pass_sum(v_other, p_sid, p_type);
  perform set_config('gha.pass_sync', 'on', true);
  begin
    if p_now > 0 and v_have is not null then
      -- Sửa số tiền: phía kia cùng loại phí đổi theo (gộp về 1 dòng)
      if v_have <> p_now then
        if v_other = 'c3' then
          select id into v_first from public.shipment_carrier_costs
          where shipment_id = p_sid and fee_type_id = p_type and cost_kind = 'pass_through' order by line_no limit 1;
          delete from public.shipment_carrier_costs where shipment_id = p_sid and fee_type_id = p_type and cost_kind = 'pass_through' and id <> v_first;
          update public.shipment_carrier_costs set amount = p_now where id = v_first;
        else
          select id into v_first from public.shipment_fees
          where shipment_id = p_sid and fee_type_id = p_type and fee_kind = 'pass_through' order by line_no limit 1;
          delete from public.shipment_fees where shipment_id = p_sid and fee_type_id = p_type and fee_kind = 'pass_through' and id <> v_first;
          update public.shipment_fees set amount = p_now where id = v_first;
        end if;
      end if;
    elsif p_now > 0 then
      -- Phía kia chưa có loại phí này: nếu phía kia có loại phí vừa bị xóa ở phía này, cùng số tiền → đổi loại phí
      select pr.fee_type_id into v_alt
      from pg_temp.pass_sync_pre pr
      where pr.side = p_side and pr.shipment_id = p_sid and pr.fee_type_id <> p_type and pr.pre = p_now
        and coalesce(private.pass_sum(p_side, p_sid, pr.fee_type_id), 0) = 0
        and private.pass_sum(v_other, p_sid, pr.fee_type_id) = p_now
      limit 1;
      if v_alt is not null then
        select name into v_name from public.fee_types where id = p_type;
        if v_other = 'c3' then
          update public.shipment_carrier_costs set fee_type_id = p_type, description = left(coalesce(v_name, description), 200)
          where shipment_id = p_sid and fee_type_id = v_alt and cost_kind = 'pass_through';
        else
          update public.shipment_fees set fee_type_id = p_type where shipment_id = p_sid and fee_type_id = v_alt and fee_kind = 'pass_through';
        end if;
      end if;
    elsif v_have is not null and v_have = p_pre then
      -- Xóa ở phía này: nếu phía này vừa thêm loại phí khác cùng số tiền mà phía kia chưa có → đổi loại phí; không thì
      -- xóa dòng 3PL (chỉ chiều thu khách → 3PL; xóa chi hộ 3PL không xóa phí thu khách)
      select pr.fee_type_id into v_alt
      from pg_temp.pass_sync_pre pr
      where pr.side = p_side and pr.shipment_id = p_sid and pr.fee_type_id <> p_type and pr.pre = 0
        and private.pass_sum(p_side, p_sid, pr.fee_type_id) = p_pre
        and private.pass_sum(v_other, p_sid, pr.fee_type_id) is null
      limit 1;
      if v_alt is not null then
        select name into v_name from public.fee_types where id = v_alt;
        if v_other = 'c3' then
          update public.shipment_carrier_costs set fee_type_id = v_alt, description = left(coalesce(v_name, description), 200)
          where shipment_id = p_sid and fee_type_id = p_type and cost_kind = 'pass_through';
        else
          update public.shipment_fees set fee_type_id = v_alt where shipment_id = p_sid and fee_type_id = p_type and fee_kind = 'pass_through';
        end if;
      elsif v_other = 'c3' then
        delete from public.shipment_carrier_costs where shipment_id = p_sid and fee_type_id = p_type and cost_kind = 'pass_through';
      end if;
    end if;
    if v_other = 'c3' then
      perform private.sync_carrier_payable(p_sid, null, null);
    else
      perform private.refresh_shipment_fee_totals(p_sid);
    end if;
  exception when others then
    -- Không đồng bộ được (ví dụ đã trả nhà xe nhiều hơn số mới): giữ thay đổi của người dùng, cột "Chi hộ lệch 3PL" sẽ báo
    raise notice 'Không đồng bộ chi hộ chuyến %: %', s.shipment_code, sqlerrm;
  end;
  perform set_config('gha.pass_sync', 'off', true);
end;
$$;
revoke all on function private.pass_mirror(text, uuid, uuid, numeric, numeric) from public, anon, authenticated;

-- Trigger hoãn đến cuối giao dịch: so số tiền trước / sau rồi đồng bộ sang phía còn lại
create or replace function private.pass_sync_apply()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_side text := case when tg_table_name = 'shipment_fees' then 'kh' else 'c3' end;
  r record;
  v_now numeric;
begin
  if to_regclass('pg_temp.pass_sync_pre') is null then
    return null;
  end if;
  for r in
    select pr.shipment_id, pr.fee_type_id, pr.pre
    from pg_temp.pass_sync_pre pr
    where pr.side = v_side and not pr.done
      and pr.shipment_id = (case when tg_op = 'DELETE' then old.shipment_id else new.shipment_id end)
  loop
    update pg_temp.pass_sync_pre set done = true where side = v_side and shipment_id = r.shipment_id and fee_type_id = r.fee_type_id;
    v_now := coalesce(private.pass_sum(v_side, r.shipment_id, r.fee_type_id), 0);
    continue when v_now = r.pre;
    perform private.pass_mirror(v_side, r.shipment_id, r.fee_type_id, r.pre, v_now);
  end loop;
  return null;
end;
$$;
revoke all on function private.pass_sync_apply() from public, anon, authenticated;

drop trigger if exists trg_shipment_fees_pass_mark on public.shipment_fees;
create trigger trg_shipment_fees_pass_mark after insert or update or delete on public.shipment_fees
  for each row execute function private.pass_sync_mark();
drop trigger if exists trg_shipment_fees_pass_sync on public.shipment_fees;
create constraint trigger trg_shipment_fees_pass_sync after insert or update or delete on public.shipment_fees
  deferrable initially deferred for each row execute function private.pass_sync_apply();
drop trigger if exists trg_shipment_carrier_costs_pass_mark on public.shipment_carrier_costs;
create trigger trg_shipment_carrier_costs_pass_mark after insert or update or delete on public.shipment_carrier_costs
  for each row execute function private.pass_sync_mark();
drop trigger if exists trg_shipment_carrier_costs_pass_sync on public.shipment_carrier_costs;
create constraint trigger trg_shipment_carrier_costs_pass_sync after insert or update or delete on public.shipment_carrier_costs
  deferrable initially deferred for each row execute function private.pass_sync_apply();

-- Nút "Lấy theo thu khách": chi hộ 3PL = chi hộ thu khách theo từng loại phí
create or replace function public.align_pass_carrier(p_shipment_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.shipments;
  f record;
  v_line int;
  v_ok int := 0;
  v_err jsonb := '[]'::jsonb;
begin
  if not (private.has_perm('dispatch.update') or private.has_perm('shipments.update') or private.has_perm('receivables.create')) then
    raise exception 'Bạn không có quyền nhập chi phí 3PL' using errcode = '42501';
  end if;
  if not private.can_view_3pl() then
    raise exception 'Bạn không có quyền xem/nhập chi phí 3PL' using errcode = '42501';
  end if;
  if coalesce(array_length(p_shipment_ids, 1), 0) > 200 then
    raise exception 'Mỗi lần tối đa 200 chuyến' using errcode = '22023';
  end if;
  perform set_config('gha.pass_sync', 'on', true);
  for s in select * from public.shipments where id = any(coalesce(p_shipment_ids, '{}')) for update loop
    begin
      if s.status = 'cancelled' then
        raise exception 'Chuyến đã hủy';
      end if;
      if private.shipment_carrier_of(s.id) is null then
        raise exception 'Chuyến không có nhà xe 3PL';
      end if;
      -- Bỏ các dòng chi hộ 3PL (không gồm bốc xếp) rồi thêm lại theo phí chi hộ thu khách
      delete from public.shipment_carrier_costs c
      where c.shipment_id = s.id and c.cost_kind = 'pass_through' and (c.fee_type_id is null or private.pass_sync_type(c.fee_type_id))
        and not exists (select 1 from public.shipment_pass_carrier_skip k where k.shipment_id = s.id and k.fee_type_id = c.fee_type_id);
      for f in
        select sf.fee_type_id, ft.name, sum(sf.amount) as amount, string_agg(distinct nullif(trim(sf.ref_no), ''), ', ') as ref_no
        from public.shipment_fees sf join public.fee_types ft on ft.id = sf.fee_type_id and not coalesce(ft.is_loading, false)
        where sf.shipment_id = s.id and sf.fee_kind = 'pass_through'
          and not exists (select 1 from public.shipment_pass_carrier_skip k where k.shipment_id = s.id and k.fee_type_id = sf.fee_type_id)
          and not exists (select 1 from public.shipment_carrier_costs c where c.shipment_id = s.id and c.cost_kind = 'pass_through' and c.fee_type_id = sf.fee_type_id)
        group by sf.fee_type_id, ft.name
        having sum(sf.amount) > 0
      loop
        select coalesce(max(line_no), 0) + 1 into v_line from public.shipment_carrier_costs where shipment_id = s.id;
        insert into public.shipment_carrier_costs (shipment_id, line_no, cost_kind, fee_type_id, description, amount, ref_no, note)
        values (s.id, v_line, 'pass_through', f.fee_type_id, left(f.name, 200), f.amount, left(f.ref_no, 100), 'Theo phí chi hộ thu khách');
      end loop;
      if s.carrier_supplier_id is null then
        update public.shipments set carrier_supplier_id = private.shipment_carrier_of(s.id) where id = s.id;
      end if;
      perform private.sync_carrier_payable(s.id, null, null);
      v_ok := v_ok + 1;
    exception when others then
      v_err := v_err || jsonb_build_object('shipment_id', s.id, 'code', s.shipment_code, 'error', sqlerrm);
    end;
  end loop;
  perform set_config('gha.pass_sync', 'off', true);
  return jsonb_build_object('count', v_ok, 'errors', v_err);
end;
$$;
revoke all on function public.align_pass_carrier(uuid[]) from public, anon;
grant execute on function public.align_pass_carrier(uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Chi hộ chờ chuyển 3PL: không chép trùng khi nhà xe đã ghi loại phí khác
-- ---------------------------------------------------------------------------
drop function if exists public.pass_carrier_queue(date, date);
create or replace function public.pass_carrier_queue(p_from date, p_to date)
returns table (
  shipment_id uuid, fee_type_id uuid, shipment_code text, order_code text, status text, pickup_date date,
  customer_code text, customer_name text, plate_number text, driver_name text, supplier_id uuid, carrier_name text,
  route_label text, container_no text, fee_name text, amount numeric, ref_no text, gha_paid boolean,
  carrier_amount numeric, lump_amount numeric, state text, skip_reason text, skipped_at timestamptz, skipped_by_name text
)
language sql stable security definer set search_path = '' as $$
  with base as (
    select sf.shipment_id, sf.fee_type_id, ft.name as fee_name, sum(sf.amount) as amount,
           string_agg(distinct nullif(trim(sf.ref_no), ''), ', ') as ref_no
    from public.shipment_fees sf
    join public.fee_types ft on ft.id = sf.fee_type_id and not coalesce(ft.is_loading, false)
    join public.shipments s on s.id = sf.shipment_id
    where sf.fee_kind = 'pass_through' and s.status <> 'cancelled'
      and (s.pickup_at at time zone 'Asia/Ho_Chi_Minh')::date between coalesce(p_from, '2000-01-01') and coalesce(p_to, '2100-01-01')
    group by sf.shipment_id, sf.fee_type_id, ft.name
    having sum(sf.amount) > 0
  ),
  x as (
    select b.*, s.shipment_code, o.order_code, s.status, (s.pickup_at at time zone 'Asia/Ho_Chi_Minh')::date as pickup_date,
           c.code as customer_code, c.name as customer_name, v.plate_number, d.full_name as driver_name,
           private.shipment_carrier_of(s.id) as supplier_id,
           private.route_label(pl.name, dl.name, el.name) as route_label, s.container_no,
           coalesce(s.load_group_id, s.id) as grp
    from base b
    join public.shipments s on s.id = b.shipment_id
    join public.transport_orders o on o.id = s.order_id
    left join public.customers c on c.id = o.payer_customer_id
    left join public.vehicles v on v.id = s.vehicle_id
    left join public.drivers d on d.id = s.driver_id
    left join public.locations pl on pl.id = s.pickup_location_id
    left join public.locations dl on dl.id = s.delivery_location_id
    left join public.locations el on el.id = s.empty_return_location_id
  ),
  y as (
    select x.*,
           (select sum(cc.amount) from public.shipment_carrier_costs cc join public.shipments m on m.id = cc.shipment_id
            where cc.cost_kind = 'pass_through' and cc.fee_type_id = x.fee_type_id and coalesce(m.load_group_id, m.id) = x.grp) as carrier_amount,
           (select sum(cc.amount) from public.shipment_carrier_costs cc join public.shipments m on m.id = cc.shipment_id
            where cc.cost_kind = 'pass_through' and coalesce(m.load_group_id, m.id) = x.grp
              -- Chưa ghi loại phí, hoặc ghi loại phí mà phía thu khách không có (ví dụ khách Phí nâng, 3PL Phí cược cont)
              and (cc.fee_type_id is null or not exists (
                select 1 from public.shipment_fees f2 join public.shipments m2 on m2.id = f2.shipment_id
                where f2.fee_kind = 'pass_through' and f2.fee_type_id = cc.fee_type_id and coalesce(m2.load_group_id, m2.id) = x.grp))) as lump_amount
    from x
    where x.supplier_id is not null
  ),
  z as (
    select y.*, sum(case when y.carrier_amount is null then y.amount else 0 end) over (partition by y.grp) as unmatched
    from y
  )
  select z.shipment_id, z.fee_type_id, z.shipment_code, z.order_code, z.status, z.pickup_date,
         z.customer_code, z.customer_name, z.plate_number, z.driver_name, z.supplier_id, sp.name as carrier_name,
         z.route_label, z.container_no, z.fee_name, z.amount, z.ref_no,
         exists (select 1 from public.shipment_fee_paid p where p.shipment_id = z.shipment_id and p.fee_type_id = z.fee_type_id) as gha_paid,
         coalesce(z.carrier_amount, 0), coalesce(z.lump_amount, 0),
         case when z.carrier_amount is not null or coalesce(z.lump_amount, 0) >= z.unmatched then 'done'
              when k.shipment_id is not null then 'skipped'
              else 'pending' end as state,
         k.reason, k.skipped_at, pr.full_name
  from z
  left join public.suppliers sp on sp.id = z.supplier_id
  left join public.shipment_pass_carrier_skip k on k.shipment_id = z.shipment_id and k.fee_type_id = z.fee_type_id
  left join public.profiles pr on pr.id = k.skipped_by
  where private.can_view_3pl()
  order by z.pickup_date, z.shipment_code, z.fee_name
$$;
revoke all on function public.pass_carrier_queue(date, date) from public, anon;
grant execute on function public.pass_carrier_queue(date, date) to authenticated;

-- Chuyển sang chi hộ 3PL: p_items = [{shipment_id, fee_type_id, amount?}]
create or replace function public.transfer_pass_to_carrier(p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  it jsonb;
  s public.shipments;
  v_type uuid;
  v_sup uuid;
  v_amount numeric;
  v_ref text;
  v_name text;
  v_line int;
  v_ok int := 0;
  v_total numeric := 0;
  v_err jsonb := '[]'::jsonb;
begin
  if not (private.has_perm('dispatch.update') or private.has_perm('shipments.update') or private.has_perm('receivables.create')) then
    raise exception 'Bạn không có quyền nhập chi phí 3PL' using errcode = '42501';
  end if;
  if not private.can_view_3pl() then
    raise exception 'Bạn không có quyền xem/nhập chi phí 3PL' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then
    raise exception 'Danh sách không hợp lệ' using errcode = '22023';
  end if;

  for it in select * from jsonb_array_elements(p_items) loop
    begin
      select * into s from public.shipments where id = (it->>'shipment_id')::uuid for update;
      v_type := (it->>'fee_type_id')::uuid;
      if s.id is null then
        raise exception 'Không tìm thấy chuyến';
      end if;
      if s.status = 'cancelled' then
        raise exception 'Chuyến đã hủy';
      end if;
      -- Đã có chi hộ 3PL cùng loại phí trong chuyến / nhóm xe ghép: không thêm lần nữa
      if exists (select 1 from public.shipment_carrier_costs cc join public.shipments m on m.id = cc.shipment_id
                 where cc.cost_kind = 'pass_through' and cc.fee_type_id = v_type
                   and coalesce(m.load_group_id, m.id) = coalesce(s.load_group_id, s.id)) then
        delete from public.shipment_pass_carrier_skip where shipment_id = s.id and fee_type_id = v_type;
        continue;
      end if;
      v_sup := private.shipment_carrier_of(s.id);
      -- Nhà xe đã có khoản chi hộ chưa ghi loại phí / ghi loại phí khác mà thu khách không có, đủ số tiền: không chép trùng
      select sum(f.amount) into v_amount
      from public.shipment_fees f where f.shipment_id = s.id and f.fee_type_id = v_type and f.fee_kind = 'pass_through';
      if coalesce((select sum(cc.amount) from public.shipment_carrier_costs cc join public.shipments m on m.id = cc.shipment_id
                   where cc.cost_kind = 'pass_through' and coalesce(m.load_group_id, m.id) = coalesce(s.load_group_id, s.id)
                     and (cc.fee_type_id is null or not exists (
                       select 1 from public.shipment_fees f2 join public.shipments m2 on m2.id = f2.shipment_id
                       where f2.fee_kind = 'pass_through' and f2.fee_type_id = cc.fee_type_id
                         and coalesce(m2.load_group_id, m2.id) = coalesce(s.load_group_id, s.id)))), 0) >= coalesce(v_amount, 0)
         and coalesce(v_amount, 0) > 0 then
        raise exception 'Nhà xe đã có khoản chi hộ ghi loại phí khác (hoặc chưa ghi loại phí) đủ số tiền này: sửa loại phí ở Nhập cước → Chi phí 3PL, hoặc bấm "Lấy theo thu khách" ở Nhập doanh thu và chi phí';
      end if;
      if v_sup is null then
        raise exception 'Chuyến không có nhà xe 3PL';
      end if;
      select sum(f.amount), string_agg(distinct nullif(trim(f.ref_no), ''), ', ')
        into v_amount, v_ref
      from public.shipment_fees f where f.shipment_id = s.id and f.fee_type_id = v_type and f.fee_kind = 'pass_through';
      v_amount := coalesce(nullif(it->>'amount', '')::numeric, v_amount);
      if coalesce(v_amount, 0) <= 0 then
        raise exception 'Chuyến không còn phí chi hộ này';
      end if;
      select name into v_name from public.fee_types where id = v_type;
      select coalesce(max(line_no), 0) + 1 into v_line from public.shipment_carrier_costs where shipment_id = s.id;
      if v_line > 100 then
        raise exception 'Chuyến đã đủ 100 khoản chi phí 3PL';
      end if;
      if s.carrier_supplier_id is null then
        update public.shipments set carrier_supplier_id = v_sup where id = s.id;
      end if;
      insert into public.shipment_carrier_costs (shipment_id, line_no, cost_kind, fee_type_id, description, amount, ref_no, note)
      values (s.id, v_line, 'pass_through', v_type, left(coalesce(v_name, 'Chi hộ 3PL'), 200), v_amount,
              left(v_ref, 100), 'Chuyển từ phí chi hộ thu khách');
      perform private.sync_carrier_payable(s.id, null, null);
      delete from public.shipment_pass_carrier_skip where shipment_id = s.id and fee_type_id = v_type;
      v_ok := v_ok + 1;
      v_total := v_total + v_amount;
    exception when others then
      v_err := v_err || jsonb_build_object('shipment_id', it->>'shipment_id', 'fee_type_id', it->>'fee_type_id',
                                           'code', s.shipment_code, 'error', sqlerrm);
    end;
  end loop;
  return jsonb_build_object('count', v_ok, 'total', v_total, 'errors', v_err);
end;
$$;
revoke all on function public.transfer_pass_to_carrier(jsonb) from public, anon;
grant execute on function public.transfer_pass_to_carrier(jsonb) to authenticated;


-- ---------------------------------------------------------------------------
-- 4. Sửa dữ liệu: SNOV-0011, SNOV-0016 — LE nhập nhầm Phí cược cont rồi đổi sang Phí nâng; dòng chi hộ 3PL cược cont
--    1,300,000 còn sót (đã có Phí nâng 1,300,000 chép từ thu khách) → xóa, cập nhật công nợ nhà xe
-- ---------------------------------------------------------------------------
select set_config('gha.pass_sync', 'on', false);
with del as (
  delete from public.shipment_carrier_costs c
  using public.shipments s, public.fee_types t
  where s.id = c.shipment_id and t.id = c.fee_type_id
    and s.shipment_code in ('SNOV-0011', 'SNOV-0016') and t.name = 'Phí cược cont' and c.cost_kind = 'pass_through' and c.amount = 1300000
    and not exists (select 1 from public.shipment_fees f where f.shipment_id = s.id and f.fee_type_id = t.id)
  returning c.shipment_id
)
select private.sync_carrier_payable(d.shipment_id, null, null) from (select distinct shipment_id from del) d;
select set_config('gha.pass_sync', 'off', false);

notify pgrst, 'reload schema';

-- Kết quả: chi hộ thu khách ↔ chi hộ 3PL của 2 chuyến vừa sửa + công nợ nhà xe
select s.shipment_code as "Mã chuyến",
       (select string_agg(t.name || ' ' || to_char(f.amount, 'FM999,999,990'), '; ' order by t.name) from public.shipment_fees f join public.fee_types t on t.id = f.fee_type_id
        where f.shipment_id = s.id and f.fee_kind = 'pass_through') as "Chi hộ thu khách",
       (select string_agg(coalesce(t.name, '(chưa ghi loại)') || ' ' || to_char(c.amount, 'FM999,999,990'), '; ' order by t.name) from public.shipment_carrier_costs c left join public.fee_types t on t.id = c.fee_type_id
        where c.shipment_id = s.id and c.cost_kind = 'pass_through') as "Chi hộ 3PL",
       (select to_char(p.amount, 'FM999,999,990') from public.payables p where p.shipment_id = s.id and p.kind = 'carrier' and p.status <> 'cancelled') as "Công nợ nhà xe"
from public.shipments s where s.shipment_code in ('SNOV-0011', 'SNOV-0016') order by 1;
