-- =============================================================================
-- GHA 9055: PHÍ CHI HỘ CHỜ CHUYỂN 3PL (04/12/2026)
--   LE 04/12/2026: Bảng kê 3PL lệch với Nhập doanh thu và chi phí. Nguyên nhân: phí chi hộ (hạ, nâng, cược cont…)
--   nhập ở phía doanh thu (shipment_fees, thu khách) KHÔNG tự sinh khoản "Chi hộ 3PL" phải trả nhà xe
--   (shipment_carrier_costs). Trước đây chỉ có khi bấm "Chép chi hộ thu khách" trong khung Chi phí 3PL.
--   Thêm:
--     1. Bảng shipment_pass_carrier_skip: phí chi hộ "không trả 3PL" (bỏ khỏi danh sách chờ), khôi phục được.
--     2. Hàm pass_carrier_queue(từ ngày, đến ngày): mỗi dòng = 1 loại phí chi hộ thu khách của 1 chuyến 3PL, kèm
--        tình trạng: pending (chờ chuyển) / done (đã có chi hộ 3PL cùng loại phí) / skipped (đã bỏ qua).
--        Bỏ phí bốc xếp (đi đường Bốc xếp 3PL riêng). Xe ghép: tính theo cả nhóm.
--     3. transfer_pass_to_carrier(danh sách): thêm khoản "Chi hộ 3PL" cùng loại phí, cùng số tiền, cùng số HĐ vào
--        chi phí trả nhà xe của chuyến, cập nhật công nợ phải trả 3PL. Dòng lỗi được bỏ qua, báo lại.
--     4. set_pass_carrier_skip(danh sách, true/false, lý do): bỏ qua / khôi phục.
--   Chỉ thêm bảng + hàm, không xóa, không sửa dữ liệu cũ. Chạy lại nhiều lần không sao.
-- =============================================================================

create table if not exists public.shipment_pass_carrier_skip (
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  fee_type_id uuid not null references public.fee_types (id) on delete cascade,
  reason text check (reason is null or length(reason) <= 300),
  skipped_at timestamptz not null default now(),
  skipped_by uuid references public.profiles (id) default auth.uid(),
  primary key (shipment_id, fee_type_id)
);
comment on table public.shipment_pass_carrier_skip is 'Phí chi hộ thu khách không phải trả nhà xe 3PL (bỏ khỏi danh sách Phí chi hộ chờ chuyển 3PL)';
alter table public.shipment_pass_carrier_skip enable row level security;
drop policy if exists shipment_pass_carrier_skip_select on public.shipment_pass_carrier_skip;
create policy shipment_pass_carrier_skip_select on public.shipment_pass_carrier_skip for select to authenticated
  using ((select private.can_view_3pl()));
revoke all on public.shipment_pass_carrier_skip from anon;
grant select on public.shipment_pass_carrier_skip to authenticated;

-- Nhà xe 3PL của chuyến: như view shipment_list
create or replace function private.shipment_carrier_of(p_shipment_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(
    s.carrier_supplier_id,
    case when v.ownership_type = 'outsourced' or v.supplier_id is not null then v.supplier_id end,
    case when d.is_outsourced then d.supplier_id end)
  from public.shipments s
  left join public.vehicles v on v.id = s.vehicle_id
  left join public.drivers d on d.id = s.driver_id
  where s.id = p_shipment_id
$$;
revoke all on function private.shipment_carrier_of(uuid) from public, anon, authenticated;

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
            where cc.cost_kind = 'pass_through' and cc.fee_type_id is null and coalesce(m.load_group_id, m.id) = x.grp) as lump_amount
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

-- Bỏ qua (không trả 3PL) / khôi phục: p_items = [{shipment_id, fee_type_id}]
create or replace function public.set_pass_carrier_skip(p_items jsonb, p_skip boolean, p_reason text default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n int;
begin
  if not (private.has_perm('dispatch.update') or private.has_perm('shipments.update') or private.has_perm('receivables.create')) then
    raise exception 'Bạn không có quyền sửa danh sách này' using errcode = '42501';
  end if;
  if not private.can_view_3pl() then
    raise exception 'Bạn không có quyền xem chi phí 3PL' using errcode = '42501';
  end if;
  if coalesce(p_skip, false) then
    insert into public.shipment_pass_carrier_skip (shipment_id, fee_type_id, reason)
    select distinct (e->>'shipment_id')::uuid, (e->>'fee_type_id')::uuid, nullif(left(trim(coalesce(p_reason, '')), 300), '')
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
    where exists (select 1 from public.shipments s where s.id = (e->>'shipment_id')::uuid)
    on conflict (shipment_id, fee_type_id) do update
      set reason = excluded.reason, skipped_at = now(), skipped_by = auth.uid();
    get diagnostics n = row_count;
    return n;
  end if;
  delete from public.shipment_pass_carrier_skip k
  using jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
  where k.shipment_id = (e->>'shipment_id')::uuid and k.fee_type_id = (e->>'fee_type_id')::uuid;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.set_pass_carrier_skip(jsonb, boolean, text) from public, anon;
grant execute on function public.set_pass_carrier_skip(jsonb, boolean, text) to authenticated;

notify pgrst, 'reload schema';

-- Kết quả (đối chiếu): theo tháng nhận hàng + nhà xe 3PL, phí chi hộ thu khách CHƯA có chi hộ 3PL cùng loại phí
select to_char(s.pickup_at at time zone 'Asia/Ho_Chi_Minh', 'YYYY-MM') as "Tháng",
       sp.name as "Nhà xe 3PL",
       count(distinct s.id) as "Số chuyến",
       count(*) as "Số khoản phí",
       to_char(sum(sf.amount), 'FM999,999,999,990') as "Tiền chi hộ chưa chuyển 3PL"
from public.shipment_fees sf
join public.fee_types ft on ft.id = sf.fee_type_id and not coalesce(ft.is_loading, false)
join public.shipments s on s.id = sf.shipment_id and s.status <> 'cancelled'
join public.suppliers sp on sp.id = private.shipment_carrier_of(s.id)
where sf.fee_kind = 'pass_through' and sf.amount > 0
  and not exists (select 1 from public.shipment_carrier_costs cc join public.shipments m on m.id = cc.shipment_id
                  where cc.cost_kind = 'pass_through' and (cc.fee_type_id = sf.fee_type_id or cc.fee_type_id is null)
                    and coalesce(m.load_group_id, m.id) = coalesce(s.load_group_id, s.id))
group by 1, 2
order by 1 desc, 5 desc;
