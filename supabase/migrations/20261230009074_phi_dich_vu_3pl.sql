-- =============================================================================
-- GHA 9074: Phí dịch vụ GHA thu nhà xe 3PL (LE 30/12/2026)
--   Một số nhà xe 3PL bị GHA giữ lại phí dịch vụ (thường 8%) tính trên Cước vận chuyển của bảng kê 3PL
--   = cước × (1 + % dầu) + phụ thu (vé cảng SP-ITC / VICT, hạ rỗng xa + BOT, neo). KHÔNG tính trên chi hộ, bốc xếp, chi phí khác.
--   Số thực trả nhà xe = tổng cũ − phí dịch vụ. Công nợ phải trả, lời/lỗ, báo cáo tính theo số thực trả.
--   1. carrier_service_fee_rates: mức % theo nhà xe, áp dụng từ ngày (theo ngày nhận hàng của chuyến).
--      Đổi mức thì thêm dòng ngày mới, các chuyến trước ngày đó giữ mức cũ.
--   2. shipment_carrier_service_fees: phí dịch vụ của từng chuyến (tự tính, hoặc sửa % riêng / không tính cho chuyến).
--   Chạy xong CHƯA đổi số liệu nào: chỉ tính khi LE khai % cho nhà xe ở Xe thuê ngoài 3PL → Phí dịch vụ 3PL.
--   Chuyến đã trả tiền nhà xe đủ theo số cũ thì giữ nguyên, không trừ phí ngược lại.
-- Không xóa dữ liệu. Chạy lại nhiều lần không sao.
-- =============================================================================
begin;

create table if not exists public.carrier_service_fee_rates (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  from_date date not null,
  pct numeric(5, 2) not null check (pct >= 0 and pct <= 100),
  note text check (note is null or length(note) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  unique (supplier_id, from_date)
);
comment on table public.carrier_service_fee_rates is '% phí dịch vụ GHA thu nhà xe 3PL, áp dụng cho chuyến nhận hàng từ from_date (0 = ngừng thu)';

create table if not exists public.shipment_carrier_service_fees (
  shipment_id uuid primary key references public.shipments (id) on delete cascade,
  supplier_id uuid not null references public.suppliers (id),
  pct numeric(5, 2) not null check (pct >= 0 and pct <= 100),
  base_amount numeric(18, 2) not null default 0,
  amount numeric(18, 2) not null default 0 check (amount >= 0),
  is_manual boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid
);
comment on table public.shipment_carrier_service_fees is 'Phí dịch vụ GHA giữ lại của nhà xe 3PL theo chuyến (trừ vào công nợ phải trả); is_manual = sửa % riêng cho chuyến';
create index if not exists shipment_carrier_service_fees_supplier_idx on public.shipment_carrier_service_fees (supplier_id);

do $$
begin
  if not exists (select 1 from pg_catalog.pg_trigger where tgname = 'trg_carrier_service_fee_rates_audit') then
    perform private.attach_standard_triggers('public.carrier_service_fee_rates');
    perform private.attach_standard_triggers('public.shipment_carrier_service_fees');
    create trigger trg_carrier_service_fee_rates_audit after insert or update or delete on public.carrier_service_fee_rates
      for each row execute function private.audit_row_change('id');
    create trigger trg_shipment_carrier_service_fees_audit after insert or update or delete on public.shipment_carrier_service_fees
      for each row execute function private.audit_row_change('shipment_id');
  end if;
end $$;

alter table public.carrier_service_fee_rates enable row level security;
alter table public.shipment_carrier_service_fees enable row level security;
drop policy if exists carrier_service_fee_rates_select on public.carrier_service_fee_rates;
create policy carrier_service_fee_rates_select on public.carrier_service_fee_rates for select to authenticated
  using ((select private.can_view_3pl()));
drop policy if exists shipment_carrier_service_fees_select on public.shipment_carrier_service_fees;
create policy shipment_carrier_service_fees_select on public.shipment_carrier_service_fees for select to authenticated
  using ((select private.can_view_3pl()));
revoke all on public.carrier_service_fee_rates, public.shipment_carrier_service_fees from anon, authenticated;
grant select on public.carrier_service_fee_rates, public.shipment_carrier_service_fees to authenticated;

-- % của nhà xe áp dụng cho chuyến nhận hàng ngày p_date (null = không thu)
create or replace function private.carrier_service_fee_pct(p_supplier_id uuid, p_date date)
returns numeric language sql stable security definer set search_path = ''
as $$
  select nullif((select r.pct from public.carrier_service_fee_rates r
                 where r.supplier_id = p_supplier_id and r.from_date <= p_date
                 order by r.from_date desc limit 1), 0)
$$;
revoke all on function private.carrier_service_fee_pct(uuid, date) from public, anon, authenticated;

-- Cước tính phí = Cước vận chuyển trên bảng kê 3PL (cùng cách nhận phụ thu với src/lib/carrier-surcharge.ts)
create or replace function private.carrier_service_fee_base(p_shipment_id uuid)
returns numeric language sql stable security definer set search_path = ''
as $$
  with ft as (
    select t.id, t.name from public.fee_types t join public.fee_groups g on g.id = t.fee_group_id
    where g.report_role = 'freight' and t.is_active
  ), cust as (
    select sf.fee_type_id, sum(sf.amount) as amount from public.shipment_fees sf join ft on ft.id = sf.fee_type_id
    where sf.shipment_id = p_shipment_id and sf.amount > 0 group by sf.fee_type_id
  )
  select coalesce(sum(c.amount), 0)
  from public.shipment_carrier_costs c join public.shipments s on s.id = c.shipment_id
  where c.shipment_id = p_shipment_id and (c.supplier_id is null or c.supplier_id = s.carrier_supplier_id)
    and (c.cost_kind = 'freight'
         or c.fee_type_id in (select id from ft)
         or (c.fee_type_id is null and exists (select 1 from ft where lower(trim(name)) like 'phụ thu vé%')
             and lower(trim(c.description)) ~ 'phụ thu vé|(^|[^[:alnum:]])(sp\s*-?\s*itc|vict)(?![[:alnum:]])')
         or (c.fee_type_id is null and c.cost_kind = 'other' and lower(trim(c.description)) in ('chi phí khác', 'chi phí khác 3pl')
             and c.amount in (select amount from cust)))
$$;
revoke all on function private.carrier_service_fee_base(uuid) from public, anon, authenticated;

-- Tính lại phí dịch vụ của chuyến, ghi vào bảng, trả về số tiền phí.
-- p_gross = tổng phải trả nhà xe chưa trừ phí, p_paid = đã trả nhà xe.
create or replace function private.refresh_shipment_service_fee(p_shipment_id uuid, p_gross numeric, p_paid numeric)
returns numeric language plpgsql security definer set search_path = ''
as $$
declare
  s public.shipments;
  r public.shipment_carrier_service_fees;
  v_pct numeric;
  v_base numeric;
  v_amount numeric;
  v_keep numeric;
begin
  select * into s from public.shipments where id = p_shipment_id;
  select * into r from public.shipment_carrier_service_fees where shipment_id = p_shipment_id for update;
  -- Đổi nhà xe: bỏ mức riêng của nhà xe cũ, tính theo nhà xe mới
  if r.shipment_id is not null and r.supplier_id is distinct from s.carrier_supplier_id then
    delete from public.shipment_carrier_service_fees where shipment_id = p_shipment_id;
    r := null;
  end if;
  if s.carrier_supplier_id is null then
    return 0;
  end if;
  v_pct := case when r.is_manual then r.pct
                else private.carrier_service_fee_pct(s.carrier_supplier_id, (s.pickup_at at time zone 'Asia/Ho_Chi_Minh')::date) end;
  v_base := private.carrier_service_fee_base(p_shipment_id);
  v_amount := round(v_base * coalesce(v_pct, 0) / 100, 0);
  -- Chuyến đã trả tiền theo số cũ: mức chung của nhà xe không trừ ngược, giữ phí đang ghi (hoặc không phí)
  if not coalesce(r.is_manual, false) and p_gross >= p_paid and p_gross - v_amount < p_paid then
    v_keep := coalesce(r.amount, 0);
    if p_gross - v_keep >= p_paid then
      return v_keep;
    end if;
  end if;
  if not coalesce(r.is_manual, false) and v_amount = 0 then
    delete from public.shipment_carrier_service_fees where shipment_id = p_shipment_id;
    return 0;
  end if;
  insert into public.shipment_carrier_service_fees as f (shipment_id, supplier_id, pct, base_amount, amount, is_manual)
  values (p_shipment_id, s.carrier_supplier_id, v_pct, v_base, v_amount, coalesce(r.is_manual, false))
  on conflict (shipment_id) do update
    set pct = excluded.pct, base_amount = excluded.base_amount, amount = excluded.amount
    where (f.pct, f.base_amount, f.amount) is distinct from (excluded.pct, excluded.base_amount, excluded.amount);
  return v_amount;
end;
$$;
revoke all on function private.refresh_shipment_service_fee(uuid, numeric, numeric) from public, anon, authenticated;

-- Công nợ nhà xe: giữ nguyên bản 9005, trừ thêm phí dịch vụ
create or replace function private.sync_carrier_payable(p_shipment_id uuid, p_invoice_no text default null, p_due_date date default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.shipments;
  ap public.payables;
  v_total numeric;
  v_fee numeric;
  v_issued date;
  v_term int;
  v_id uuid;
  g record;
begin
  select * into s from public.shipments where id = p_shipment_id;
  v_issued := coalesce((coalesce(s.completed_at, s.pickup_at) at time zone 'Asia/Ho_Chi_Minh')::date,
                       (now() at time zone 'Asia/Ho_Chi_Minh')::date);

  -- 4a. Đơn vị bốc xếp khác nhà xe: mỗi đơn vị một công nợ 'loading'
  for ap in
    select * from public.payables p
    where p.shipment_id = p_shipment_id and p.kind = 'loading' and p.status <> 'cancelled'
      and not exists (select 1 from public.shipment_carrier_costs c
                      where c.shipment_id = p_shipment_id and c.supplier_id = p.supplier_id
                        and c.supplier_id is distinct from s.carrier_supplier_id)
    for update
  loop
    if ap.paid_amount > 0 then
      raise exception 'Đã trả % cho đơn vị bốc xếp của chuyến này, không xóa khoản được. Hủy phiếu chi ở Công nợ trước.',
        to_char(ap.paid_amount, 'FM999G999G999G990') using errcode = '22023';
    end if;
    update public.payables set status = 'cancelled', cancel_reason = 'Chuyến không còn bốc xếp của đơn vị này' where id = ap.id;
  end loop;
  for g in
    select c.supplier_id, sum(c.amount) as total
    from public.shipment_carrier_costs c
    where c.shipment_id = p_shipment_id and c.supplier_id is not null and c.supplier_id is distinct from s.carrier_supplier_id
    group by c.supplier_id
  loop
    select * into ap from public.payables
    where shipment_id = p_shipment_id and kind = 'loading' and supplier_id = g.supplier_id and status <> 'cancelled' for update;
    if ap.id is not null then
      if g.total < ap.paid_amount then
        raise exception 'Đã trả đơn vị bốc xếp % mà tổng mới chỉ còn %. Hủy phiếu chi ở Công nợ trước khi giảm.',
          to_char(ap.paid_amount, 'FM999G999G999G990'), to_char(g.total, 'FM999G999G999G990') using errcode = '22023';
      end if;
      update public.payables set amount = g.total, status = private.debt_status(g.total, paid_amount),
             content = 'Bốc xếp chuyến ' || s.shipment_code
      where id = ap.id;
    else
      select payment_term_days into v_term from public.suppliers where id = g.supplier_id;
      insert into public.payables (supplier_id, shipment_id, amount, issued_date, due_date, content, kind)
      values (g.supplier_id, s.id, g.total, v_issued, v_issued + coalesce(v_term, 0), 'Bốc xếp chuyến ' || s.shipment_code, 'loading');
    end if;
  end loop;

  -- 4b. Nhà xe của chuyến: như cũ nhưng chỉ cộng khoản của nhà xe
  select coalesce(sum(amount), 0) into v_total from public.shipment_carrier_costs
  where shipment_id = p_shipment_id and (supplier_id is null or supplier_id = s.carrier_supplier_id);
  select * into ap from public.payables where shipment_id = p_shipment_id and kind = 'carrier' and status <> 'cancelled' for update;
  -- 9074: trừ phí dịch vụ GHA thu nhà xe (8%...) → công nợ = số thực trả
  v_fee := private.refresh_shipment_service_fee(p_shipment_id, v_total, coalesce(ap.paid_amount, 0));
  v_total := v_total - v_fee;

  if ap.id is not null then
    if v_total < ap.paid_amount then
      raise exception 'Đã trả nhà xe % mà tổng mới (đã trừ phí dịch vụ nếu có) chỉ còn %. Hủy phiếu chi ở Công nợ trước khi giảm.',
        to_char(ap.paid_amount, 'FM999G999G999G990'), to_char(v_total, 'FM999G999G999G990') using errcode = '22023';
    end if;
    if ap.supplier_id is distinct from s.carrier_supplier_id and ap.paid_amount > 0 then
      raise exception 'Đã trả tiền cho nhà xe cũ, không đổi nhà xe được. Hủy phiếu chi ở Công nợ trước.' using errcode = '22023';
    end if;
    if v_total = 0 or s.carrier_supplier_id is null then
      update public.payables set status = 'cancelled', cancel_reason = 'Chuyến không còn chi phí 3PL' where id = ap.id;
      return null;
    end if;
    update public.payables
    set amount = v_total, supplier_id = s.carrier_supplier_id,
        status = private.debt_status(v_total, paid_amount),
        invoice_no = coalesce(nullif(trim(coalesce(p_invoice_no, '')), ''), invoice_no),
        due_date = coalesce(p_due_date, due_date),
        content = 'Trả 3PL chuyến ' || s.shipment_code
    where id = ap.id;
    return ap.id;
  end if;

  if v_total = 0 or s.carrier_supplier_id is null then
    return null;
  end if;
  select payment_term_days into v_term from public.suppliers where id = s.carrier_supplier_id;
  insert into public.payables (supplier_id, shipment_id, amount, issued_date, due_date, invoice_no, content, kind)
  values (s.carrier_supplier_id, s.id, v_total, v_issued, greatest(coalesce(p_due_date, v_issued + coalesce(v_term, 0)), v_issued),
          nullif(trim(coalesce(p_invoice_no, '')), ''), 'Trả 3PL chuyến ' || s.shipment_code, 'carrier')
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function private.sync_carrier_payable(uuid, text, date) from public, anon, authenticated;

-- Lời/lỗ chuyến: chi phí 3PL = số thực trả (giữ nguyên bản 9007, trừ thêm phí dịch vụ)
create or replace function private.shipment_carrier_profit_cost(p_shipment_id uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  with k as (
    select coalesce(sum(c.amount), 0) as cost,
           coalesce(sum(c.amount) filter (where ft.is_loading), 0) as loading
    from public.shipment_carrier_costs c
    left join public.fee_types ft on ft.id = c.fee_type_id
    where c.shipment_id = p_shipment_id and c.cost_kind <> 'pass_through'
  ), f as (
    select coalesce(sum(sf.amount), 0) as recovered
    from public.shipment_fees sf
    join public.fee_types ft on ft.id = sf.fee_type_id
    where sf.shipment_id = p_shipment_id and ft.is_loading and sf.fee_kind = 'pass_through'
  )
  select k.cost - least(k.loading, f.recovered)
         - coalesce((select sv.amount from public.shipment_carrier_service_fees sv where sv.shipment_id = p_shipment_id), 0)
  from k, f;
$$;
revoke all on function private.shipment_carrier_profit_cost(uuid) from public, anon;
grant execute on function private.shipment_carrier_profit_cost(uuid) to authenticated;

-- Tổng theo chuyến: total (phải trả nhà xe) và cost (tính lời/lỗ) là số đã trừ phí dịch vụ.
-- report_carrier_trips, report_carrier_by_supplier đọc từ đây nên tự đúng theo.
create or replace view public.shipment_carrier_totals with (security_invoker = true) as
select c.shipment_id,
       sum(c.amount) filter (where c.cost_kind = 'freight' and (c.supplier_id is null or c.supplier_id = s.carrier_supplier_id)) as freight,
       sum(c.amount) filter (where c.cost_kind = 'pass_through' and (c.supplier_id is null or c.supplier_id = s.carrier_supplier_id)) as pass_through,
       sum(c.amount) filter (where c.cost_kind = 'other' and (c.supplier_id is null or c.supplier_id = s.carrier_supplier_id)) as other,
       sum(c.amount) filter (where c.supplier_id is null or c.supplier_id = s.carrier_supplier_id) - coalesce(max(sv.amount), 0) as total,
       coalesce(sum(c.amount) filter (where c.cost_kind <> 'pass_through'), 0) - coalesce(max(sv.amount), 0) as cost,
       sum(c.amount) filter (where c.supplier_id is not null and c.supplier_id is distinct from s.carrier_supplier_id) as vendor_total,
       coalesce(max(sv.amount), 0) as service_fee
from public.shipment_carrier_costs c
join public.shipments s on s.id = c.shipment_id
left join public.shipment_carrier_service_fees sv on sv.shipment_id = c.shipment_id
group by c.shipment_id;
revoke all on public.shipment_carrier_totals from anon;
grant select on public.shipment_carrier_totals to authenticated;

-- Báo cáo tổng chi: thêm dòng giảm trừ phí dịch vụ (số âm) để tổng chi = số thực trả
do $$
declare d text;
begin
  perform set_config('search_path', '', true);
  d := pg_catalog.pg_get_viewdef('public.report_spending_lines'::regclass);
  if d not like '%shipment_carrier_service_fees%' then
    execute 'create or replace view public.report_spending_lines as ' || rtrim(rtrim(d), ';') || $v$
union all
select 'pdv:' || k.shipment_id, 'carrier', 'Thuê xe ngoài 3PL', 9600,
       'Trừ phí dịch vụ thu nhà xe 3PL',
       (coalesce(s.completed_at, s.pickup_at, s.created_at) at time zone 'Asia/Ho_Chi_Minh')::date,
       (-k.amount)::numeric(18, 2), 'approved', false,
       null, s.shipment_code, v.plate_number, d.full_name, cu.name, sp.name, 'company', null, null
from public.shipment_carrier_service_fees k
join public.shipments s on s.id = k.shipment_id
left join public.transport_orders o on o.id = s.order_id
left join public.customers cu on cu.id = o.customer_id
left join public.drivers d on d.id = s.driver_id
left join public.vehicles v on v.id = s.vehicle_id
left join public.suppliers sp on sp.id = k.supplier_id
where k.amount > 0 and s.status <> 'cancelled' and private.has_perm('reports.view')$v$;
  end if;
end $$;

-- Tính lại các chuyến của một nhà xe sau khi đổi mức %: chỉ đụng chuyến có phí thay đổi
create or replace function private.resync_supplier_service_fee(p_supplier_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  t record;
  v_now numeric;
  n int := 0;
  v_kept text[] := '{}';
  v_err text[] := '{}';
begin
  for t in
    select x.* from (
      select s.id, s.shipment_code, coalesce(f.amount, 0) as cur, coalesce(f.pct, 0) as cur_pct,
             coalesce(private.carrier_service_fee_pct(s.carrier_supplier_id, (s.pickup_at at time zone 'Asia/Ho_Chi_Minh')::date), 0) as pct,
             private.carrier_service_fee_base(s.id) as base
      from public.shipments s
      left join public.shipment_carrier_service_fees f on f.shipment_id = s.id
      where s.carrier_supplier_id = p_supplier_id and s.status <> 'cancelled' and not coalesce(f.is_manual, false)
        and exists (select 1 from public.shipment_carrier_costs c where c.shipment_id = s.id)
    ) x
    where x.cur <> round(x.base * x.pct / 100, 0) or (x.cur > 0 and x.cur_pct <> x.pct)
    order by x.shipment_code
  loop
    begin
      perform private.sync_carrier_payable(t.id);
      select coalesce(max(amount), 0) into v_now from public.shipment_carrier_service_fees where shipment_id = t.id;
      if v_now = round(t.base * t.pct / 100, 0) then n := n + 1; else v_kept := v_kept || t.shipment_code; end if;
    exception when sqlstate '22023' then
      v_err := v_err || (t.shipment_code || ': ' || sqlerrm);
    end;
  end loop;
  return jsonb_build_object('updated', n, 'kept', to_jsonb(v_kept), 'errors', to_jsonb(v_err));
end;
$$;
revoke all on function private.resync_supplier_service_fee(uuid) from public, anon, authenticated;

create or replace function private.require_service_fee_edit() returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not (private.has_perm('dispatch.update') or private.has_perm('shipments.update') or private.has_perm('receivables.create'))
     or not private.can_view_3pl() then
    raise exception 'Bạn không có quyền sửa phí dịch vụ 3PL' using errcode = '42501';
  end if;
end;
$$;
revoke all on function private.require_service_fee_edit() from public, anon, authenticated;

-- Thêm (p_id null) / sửa mức % của nhà xe
create or replace function public.save_carrier_service_fee_rate(p_supplier_id uuid, p_from_date date, p_pct numeric, p_note text default null, p_id uuid default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_old uuid;
  v_result jsonb;
begin
  perform private.require_service_fee_edit();
  if p_from_date is null or p_pct is null or p_pct < 0 or p_pct > 100 then
    raise exception 'Nhập ngày áp dụng và %% phí dịch vụ từ 0 đến 100' using errcode = '22023';
  end if;
  if not exists (select 1 from public.suppliers where id = p_supplier_id) then
    raise exception 'Không tìm thấy nhà xe 3PL' using errcode = '22023';
  end if;
  if exists (select 1 from public.carrier_service_fee_rates where supplier_id = p_supplier_id and from_date = p_from_date and id is distinct from p_id) then
    raise exception 'Nhà xe đã có mức phí dịch vụ áp dụng từ ngày %. Hãy sửa dòng đó.', to_char(p_from_date, 'DD/MM/YYYY') using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.carrier_service_fee_rates (supplier_id, from_date, pct, note)
    values (p_supplier_id, p_from_date, p_pct, nullif(left(trim(coalesce(p_note, '')), 300), ''));
  else
    select supplier_id into v_old from public.carrier_service_fee_rates where id = p_id for update;
    if v_old is null then
      raise exception 'Mức phí này không còn, tải lại trang' using errcode = '22023';
    end if;
    update public.carrier_service_fee_rates
    set supplier_id = p_supplier_id, from_date = p_from_date, pct = p_pct, note = nullif(left(trim(coalesce(p_note, '')), 300), '')
    where id = p_id;
  end if;
  v_result := private.resync_supplier_service_fee(p_supplier_id);
  if v_old is distinct from p_supplier_id and v_old is not null then
    perform private.resync_supplier_service_fee(v_old);
  end if;
  return v_result;
end;
$$;
revoke all on function public.save_carrier_service_fee_rate(uuid, date, numeric, text, uuid) from public, anon;
grant execute on function public.save_carrier_service_fee_rate(uuid, date, numeric, text, uuid) to authenticated;

create or replace function public.delete_carrier_service_fee_rate(p_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_sup uuid;
begin
  perform private.require_service_fee_edit();
  delete from public.carrier_service_fee_rates where id = p_id returning supplier_id into v_sup;
  if v_sup is null then
    raise exception 'Mức phí này không còn, tải lại trang' using errcode = '22023';
  end if;
  return private.resync_supplier_service_fee(v_sup);
end;
$$;
revoke all on function public.delete_carrier_service_fee_rate(uuid) from public, anon;
grant execute on function public.delete_carrier_service_fee_rate(uuid) to authenticated;

-- Sửa riêng từng chuyến: p_pct = 0 là không thu, null = trở lại mức chung của nhà xe
create or replace function public.set_shipment_service_fee(p_shipment_ids uuid[], p_pct numeric)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  s record;
  n int := 0;
  v_err text[] := '{}';
begin
  perform private.require_service_fee_edit();
  if p_pct is not null and (p_pct < 0 or p_pct > 100) then
    raise exception '%% phí dịch vụ phải từ 0 đến 100' using errcode = '22023';
  end if;
  for s in
    select id, shipment_code, carrier_supplier_id from public.shipments
    where id = any (p_shipment_ids) and status <> 'cancelled' and carrier_supplier_id is not null
      and exists (select 1 from public.shipment_carrier_costs c where c.shipment_id = shipments.id)
    order by shipment_code for update
  loop
    begin
      if p_pct is null then
        update public.shipment_carrier_service_fees set is_manual = false where shipment_id = s.id;
      else
        insert into public.shipment_carrier_service_fees (shipment_id, supplier_id, pct, is_manual)
        values (s.id, s.carrier_supplier_id, p_pct, true)
        on conflict (shipment_id) do update set supplier_id = excluded.supplier_id, pct = excluded.pct, is_manual = true;
      end if;
      perform private.sync_carrier_payable(s.id);
      n := n + 1;
    exception when sqlstate '22023' then
      v_err := v_err || (s.shipment_code || ': ' || sqlerrm);
    end;
  end loop;
  return jsonb_build_object('updated', n, 'kept', '[]'::jsonb, 'errors', to_jsonb(v_err));
end;
$$;
revoke all on function public.set_shipment_service_fee(uuid[], numeric) from public, anon;
grant execute on function public.set_shipment_service_fee(uuid[], numeric) to authenticated;

commit;

notify pgrst, 'reload schema';

-- Kết quả: phải hiện "Đã sẵn sàng"
select case when to_regprocedure('public.save_carrier_service_fee_rate(uuid,date,numeric,text,uuid)') is not null
             and to_regclass('public.shipment_carrier_service_fees') is not null then 'Đã sẵn sàng' else 'Chưa đủ' end as "Phí dịch vụ 3PL";
