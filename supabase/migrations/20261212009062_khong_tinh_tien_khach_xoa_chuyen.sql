-- =============================================================================
-- GHA 9062: Không tính tiền khách cho chuyến lỗi + Xóa hẳn chuyến tạo nhầm / trùng (LE 12/12/2026)
--   1. Tick "Không tính tiền khách" (kèm lý do): cước, phụ phí, hỗ trợ dầu và phí thu khách (không phải chi hộ)
--      của chuyến (cả các chuyến ghép chung xe) về 0. Số cũ được lưu lại, bỏ tick là trả lại như cũ.
--      Chi phí 3PL, bốc xếp, lương tài xế, kho và phí chi hộ giữ nguyên. Đang tick thì không nhập lại cước được.
--   2. Xóa hẳn chuyến tạo nhầm / trùng ở mọi trạng thái (kể cả đã hoàn thành): xóa kèm phí, chi phí 3PL,
--      công nợ nhà xe chưa trả, phiếu kho tự động, chi phí tài xế chưa duyệt, chứng từ. Chuyến đã lập công nợ
--      thu khách, đã trả tiền, đã tạm ứng hoặc có chi phí tài xế đã duyệt thì giữ lại và báo lý do.
--   Không xóa dữ liệu khi chạy nâng cấp. Chạy lại nhiều lần không sao.
-- =============================================================================

-- 1. Cột đánh dấu --------------------------------------------------------------
alter table public.shipments add column if not exists no_charge boolean not null default false;
alter table public.shipments add column if not exists no_charge_reason text check (no_charge_reason is null or length(no_charge_reason) <= 500);
alter table public.shipments add column if not exists no_charge_at timestamptz;
alter table public.shipments add column if not exists no_charge_by uuid;
alter table public.shipments add column if not exists no_charge_snapshot jsonb;
comment on column public.shipments.no_charge is 'Không tính tiền khách (chuyến lỗi do GHA): cước và phí thu khách = 0, chi phí giữ nguyên';
comment on column public.shipments.no_charge_snapshot is 'Cước, phụ phí, dầu, phí thu khách trước khi tick Không tính tiền khách (để bỏ tick trả lại)';

-- View danh sách chuyến: thêm 2 cột cuối (cột cũ giữ nguyên)
create or replace view public.shipment_list with (security_invoker = true) as
select
  s.id, s.shipment_code, s.order_id, o.order_code, s.sequence_in_order,
  o.customer_id, c.name as customer_name, c.code as customer_code,
  s.pickup_at, s.expected_delivery_at,
  s.pickup_location_id, pl.name as pickup_name,
  s.delivery_location_id, dl.name as delivery_name,
  s.vehicle_type_id, vt.name as vehicle_type_name,
  s.vehicle_id, v.plate_number,
  s.driver_id, d.full_name as driver_name, d.code as driver_code,
  s.price_list_id, s.unit_price, s.pricing_unit, s.quantity, s.freight_amount, s.surcharge_amount,
  s.fuel_support_rate, s.fuel_support_base, s.fuel_support_amount,
  s.freight_amount + s.surcharge_amount + s.fuel_support_amount + s.extra_fee_amount as total_revenue,
  s.status, s.document_status, s.settlement_status,
  s.notes, s.version, s.created_at, s.updated_at,
  s.custom_fields, o.custom_fields as order_custom_fields,
  s.vehicle_day_order,
  s.extra_fee_amount, s.pass_through_amount,
  s.freight_amount + s.surcharge_amount + s.fuel_support_amount + s.extra_fee_amount + s.pass_through_amount as amount_due,
  s.dispatch_approval, s.dispatch_approval_request_id,
  s.dispatch_reject_reason,
  (s.dispatch_approval = 'pending' and s.dispatch_approval_request_id is not null
     and private.can_approve(s.dispatch_approval_request_id)) as can_approve_dispatch,
  coalesce(ft.transport_fee, s.freight_amount + s.surcharge_amount + s.fuel_support_amount) as transport_fee,
  coalesce(ft.pass_through_fee, 0) as pass_through_fee,
  coalesce(ft.declaration_fee, 0) as declaration_fee,
  coalesce(ft.loading_fee, 0) as loading_fee,
  coalesce(ft.other_fee, 0) as other_fee,
  pl.name || ' → ' || dl.name as route_label,
  s.trip_order,
  s.empty_return_location_id, er.name as empty_return_name,
  s.offroute_return_location_id, orl.name as offroute_return_name,
  s.plan_id, tp.code as plan_code,
  coalesce(s.pickup_phone, pl.phone) as pickup_phone,
  coalesce(s.delivery_phone, dl.phone) as delivery_phone,
  s.delivery_days,
  private.shipment_work_days(s.pickup_at, s.expected_delivery_at, s.delivery_days) as work_days,
  case when (select private.can_view_3pl()) then cr.id end as carrier_supplier_id,
  case when (select private.can_view_3pl()) then cr.name end as carrier_name,
  s.load_group_id,
  s.no_charge,
  s.no_charge_reason
from public.shipments s
join public.transport_orders o on o.id = s.order_id
left join public.customers c on c.id = o.customer_id
left join public.locations pl on pl.id = s.pickup_location_id
left join public.locations dl on dl.id = s.delivery_location_id
left join public.vehicle_types vt on vt.id = s.vehicle_type_id
left join public.vehicles v on v.id = s.vehicle_id
left join public.drivers d on d.id = s.driver_id
left join public.locations er on er.id = s.empty_return_location_id
left join public.locations orl on orl.id = s.offroute_return_location_id
left join public.transport_plans tp on tp.id = s.plan_id
left join lateral (select * from public.shipment_fee_role_totals t where t.shipment_id = s.id) ft on true
left join public.suppliers cr on cr.id = coalesce(
  s.carrier_supplier_id,
  case when v.ownership_type = 'outsourced' or v.supplier_id is not null then v.supplier_id end,
  case when d.is_outsourced then d.supplier_id end);

comment on view public.shipment_list is 'Danh sách chuyến (Điều phối, Quản lý chuyến); carrier_* chỉ có giá trị với người có quyền xem 3PL';

-- 2. Chặn nhập lại cước khi đang "Không tính tiền khách" ---------------------------
create or replace function private.guard_no_charge_shipment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.no_charge and (coalesce(new.unit_price, 0) > 0 or coalesce(new.surcharge_amount, 0) > 0 or coalesce(new.fuel_support_amount, 0) > 0) then
    raise exception 'Chuyến % đang tick "Không tính tiền khách". Bỏ tick trước rồi mới nhập cước.', new.shipment_code using errcode = '22023';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_shipments_no_charge_guard on public.shipments;
create trigger trg_shipments_no_charge_guard
  before update of unit_price, surcharge_amount, fuel_support_amount, no_charge on public.shipments
  for each row execute function private.guard_no_charge_shipment();

create or replace function private.guard_no_charge_fee()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
begin
  if new.fee_kind <> 'pass_through' and coalesce(new.amount, 0) > 0 then
    select shipment_code into v_code from public.shipments where id = new.shipment_id and no_charge;
    if v_code is not null then
      raise exception 'Chuyến % đang tick "Không tính tiền khách", không nhập phí thu khách được (phí chi hộ vẫn nhập được). Bỏ tick trước.', v_code
        using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_shipment_fees_no_charge_guard on public.shipment_fees;
create trigger trg_shipment_fees_no_charge_guard
  before insert or update of amount, fee_kind on public.shipment_fees
  for each row execute function private.guard_no_charge_fee();

-- 3. Tick / bỏ tick "Không tính tiền khách" ----------------------------------------
-- Áp dụng cho cả các chuyến ghép chung xe (cước tính theo mã chuyến). Trả về số chuyến đã đổi.
create or replace function public.set_shipment_no_charge(p_shipment_id uuid, p_on boolean, p_reason text default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  s0 public.shipments;
  s public.shipments;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_snap jsonb;
  f jsonb;
  n int := 0;
begin
  if not (private.has_perm('dispatch.update') or private.has_perm('shipments.update') or private.has_perm('receivables.create')) then
    raise exception 'Bạn không có quyền sửa cước chuyến' using errcode = '42501';
  end if;
  select * into s0 from public.shipments where id = p_shipment_id;
  if s0.id is null then
    raise exception 'Không tìm thấy chuyến' using errcode = 'P0001';
  end if;
  if p_on and (v_reason is null or length(v_reason) < 3) then
    raise exception 'Nhập lý do không tính tiền khách (ít nhất 3 ký tự)' using errcode = '22023';
  end if;

  for s in
    select * from public.shipments x
    where x.id = s0.id or (s0.load_group_id is not null and x.load_group_id = s0.load_group_id)
    order by x.shipment_code
    for update
  loop
    continue when s.status = 'cancelled';
    if s.receivable_id is not null
       or exists (select 1 from public.receivables r where r.shipment_id = s.id and r.status <> 'cancelled') then
      raise exception 'Chuyến % đã lập công nợ thu khách. Hủy phiếu công nợ trước rồi mới đổi.', s.shipment_code using errcode = '22023';
    end if;

    if p_on then
      if s.no_charge then
        -- Đã tick: chỉ cập nhật lý do
        update public.shipments set no_charge_reason = v_reason where id = s.id;
        n := n + 1;
        continue;
      end if;
      select jsonb_build_object(
        'unit_price', s.unit_price,
        'surcharge_amount', s.surcharge_amount,
        'fuel_support_amount', s.fuel_support_amount,
        'fees', coalesce(jsonb_agg(jsonb_build_object('id', f2.id, 'amount', f2.amount, 'unit_price', f2.unit_price)) filter (where f2.id is not null), '[]'::jsonb)
      ) into v_snap
      from (select 1) one
      left join public.shipment_fees f2 on f2.shipment_id = s.id and f2.fee_kind <> 'pass_through';

      update public.shipment_fees set amount = 0, unit_price = case when unit_price is null then null else 0 end
      where shipment_id = s.id and fee_kind <> 'pass_through' and (amount <> 0 or coalesce(unit_price, 0) <> 0);
      update public.shipments
      set unit_price = 0, surcharge_amount = 0, fuel_support_amount = 0,
          no_charge = true, no_charge_reason = v_reason, no_charge_at = now(), no_charge_by = auth.uid(),
          no_charge_snapshot = v_snap
      where id = s.id;
      perform private.refresh_shipment_fee_totals(s.id);
      n := n + 1;
    else
      continue when not s.no_charge;
      v_snap := coalesce(s.no_charge_snapshot, '{}'::jsonb);
      update public.shipments
      set no_charge = false, no_charge_at = now(), no_charge_by = auth.uid(), no_charge_snapshot = null,
          no_charge_reason = null,
          unit_price = coalesce((v_snap ->> 'unit_price')::numeric, unit_price),
          surcharge_amount = coalesce((v_snap ->> 'surcharge_amount')::numeric, surcharge_amount),
          fuel_support_amount = coalesce((v_snap ->> 'fuel_support_amount')::numeric, fuel_support_amount)
      where id = s.id;
      for f in select * from jsonb_array_elements(coalesce(v_snap -> 'fees', '[]'::jsonb)) loop
        update public.shipment_fees
        set amount = coalesce((f ->> 'amount')::numeric, amount),
            unit_price = case when f ->> 'unit_price' is null then unit_price else (f ->> 'unit_price')::numeric end
        where id = (f ->> 'id')::uuid and shipment_id = s.id and amount = 0;
      end loop;
      perform private.refresh_shipment_fee_totals(s.id);
      n := n + 1;
    end if;
  end loop;

  if n > 0 then
    insert into public.audit_logs (actor_id, action, entity_type, entity_id, new_data, reason)
    values (auth.uid(), case when p_on then 'shipments.no_charge_on' else 'shipments.no_charge_off' end, 'shipment', s0.id,
            jsonb_build_object('shipment_code', s0.shipment_code, 'count', n),
            coalesce(v_reason, case when p_on then null else 'Bỏ tick Không tính tiền khách' end));
  end if;
  return n;
end;
$$;
revoke all on function public.set_shipment_no_charge(uuid, boolean, text) from public, anon;
grant execute on function public.set_shipment_no_charge(uuid, boolean, text) to authenticated;

-- 4. Xóa hẳn chuyến tạo nhầm / trùng ------------------------------------------------
-- Cho phép xóa mọi trạng thái khi đi qua hàm purge_shipments (cờ app.shipment_purge = 'all')
create or replace function private.guard_shipment_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_flag text := coalesce(current_setting('app.shipment_purge', true), '');
begin
  if not (old.status = 'draft' or v_flag = 'all' or (old.status = 'cancelled' and v_flag = 'on'))
     or exists (select 1 from public.shipment_expenses where shipment_id = old.id)
     or exists (select 1 from public.advance_requests where shipment_id = old.id)
     or exists (select 1 from public.payments where shipment_id = old.id)
     or exists (select 1 from public.receivables where shipment_id = old.id)
     or exists (select 1 from public.payables where shipment_id = old.id)
     or exists (select 1 from public.approval_requests where shipment_id = old.id) then
    raise exception 'Chuyến đã phát sinh nghiệp vụ, chỉ được hủy (không xóa)' using errcode = '42501';
  end if;
  delete from public.shipment_status_history where shipment_id = old.id;
  delete from public.shipment_assignments where shipment_id = old.id;
  return old;
end;
$$;

-- Lý do giữ lại chuyến (null = xóa được)
create or replace function private.shipment_purge_block(p_id uuid, p_ids uuid[])
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when s.receivable_id is not null
      or exists (select 1 from public.receivables r where r.shipment_id = s.id and r.status <> 'cancelled')
      then 'đã lập công nợ thu khách, hủy phiếu công nợ trước'
    when exists (select 1 from public.payments p where p.shipment_id = s.id)
      or exists (select 1 from public.payments p
                 where p.payable_id in (select id from public.payables where shipment_id = s.id)
                    or p.receivable_id in (select id from public.receivables where shipment_id = s.id))
      or exists (select 1 from public.payables ap where ap.shipment_id = s.id and ap.paid_amount > 0)
      then 'đã có phiếu thu / chi (đã trả nhà xe hoặc bốc xếp), hủy phiếu chi trước'
    when exists (select 1 from public.advance_requests where shipment_id = s.id)
      or exists (select 1 from public.advance_transactions where shipment_id = s.id)
      then 'đã có tạm ứng tài xế'
    when exists (select 1 from public.shipment_expenses e where e.shipment_id = s.id and e.status = 'approved')
      then 'đã có chi phí tài xế đã duyệt, hủy chi phí trước'
    when s.load_group_id is not null and exists (
           select 1 from public.shipments g where g.load_group_id = s.load_group_id and g.id <> s.id and not g.id = any(p_ids))
      then 'đang ghép chung xe với chuyến khác, bấm Tách trước'
    when exists (
           select 1 from public.approval_requests ar
           where ar.shipment_id = s.id
             and (exists (select 1 from public.advance_requests where approval_request_id = ar.id)
               or exists (select 1 from public.payments where approval_request_id = ar.id)
               or exists (select 1 from public.driver_payrolls where approval_request_id = ar.id)
               or exists (select 1 from public.purchase_requests where approval_request_id = ar.id)
               or exists (select 1 from public.shipment_expenses where approval_request_id = ar.id and shipment_id <> s.id)
               or exists (select 1 from public.shipments where dispatch_approval_request_id = ar.id and id <> s.id)))
      then 'đã có phiếu duyệt dùng chung'
    else null end
  from public.shipments s
  where s.id = p_id
$$;
revoke all on function private.shipment_purge_block(uuid, uuid[]) from public, anon, authenticated;

-- Xem trước: chuyến nào xóa được, chuyến nào giữ lại (không đổi dữ liệu)
create or replace function public.purge_shipments_preview(p_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (private.has_perm('dispatch.delete') or private.has_perm('shipments.delete')) then
    raise exception 'Bạn không có quyền xóa chuyến' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', s.id, 'code', s.shipment_code, 'status', s.status,
      'reason', private.shipment_purge_block(s.id, p_ids),
      'fees', (select count(*) from public.shipment_fees where shipment_id = s.id),
      'carrier_costs', (select count(*) from public.shipment_carrier_costs where shipment_id = s.id),
      'payables', (select count(*) from public.payables where shipment_id = s.id and status <> 'cancelled'),
      'expenses', (select count(*) from public.shipment_expenses where shipment_id = s.id),
      'stock', (select count(*) from public.stock_entries where shipment_id = s.id)
    ) order by s.shipment_code)
    from public.shipments s where s.id = any(p_ids)), '[]'::jsonb);
end;
$$;
revoke all on function public.purge_shipments_preview(uuid[]) from public, anon;
grant execute on function public.purge_shipments_preview(uuid[]) to authenticated;

create or replace function public.purge_shipments(p_ids uuid[], p_reason text, p_confirm text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.shipments;
  v_reason text;
  v_why text := nullif(trim(coalesce(p_reason, '')), '');
  v_deleted int := 0;
  v_orders int := 0;
  v_codes text[] := '{}';
  v_rows jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
  v_order_ids uuid[] := '{}';
  v_oid uuid;
  v_ar uuid[];
begin
  if not (private.has_perm('dispatch.delete') or private.has_perm('shipments.delete')) then
    raise exception 'Bạn không có quyền xóa chuyến' using errcode = '42501';
  end if;
  if coalesce(upper(trim(p_confirm)), '') <> 'XOA' then
    raise exception 'Gõ XOA để xác nhận xóa vĩnh viễn.' using errcode = '22023';
  end if;
  if v_why is null or length(v_why) < 3 then
    raise exception 'Nhập lý do xóa (ví dụ: tạo nhầm, trùng với chuyến ...)' using errcode = '22023';
  end if;
  if p_ids is null or cardinality(p_ids) = 0 then
    raise exception 'Chưa chọn chuyến nào' using errcode = '22023';
  end if;
  if cardinality(p_ids) > 500 then
    raise exception 'Mỗi lần xóa tối đa 500 chuyến' using errcode = '22023';
  end if;

  for s in select * from public.shipments where id = any(p_ids) order by shipment_code for update loop
    v_reason := private.shipment_purge_block(s.id, p_ids);
    if v_reason is not null then
      v_skipped := v_skipped || jsonb_build_object('code', s.shipment_code, 'reason', v_reason);
      continue;
    end if;

    v_rows := v_rows || jsonb_build_object(
      'shipment', to_jsonb(s),
      'fees', (select coalesce(jsonb_agg(to_jsonb(f)), '[]'::jsonb) from public.shipment_fees f where f.shipment_id = s.id),
      'carrier_costs', (select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) from public.shipment_carrier_costs c where c.shipment_id = s.id),
      'items', (select coalesce(jsonb_agg(to_jsonb(i)), '[]'::jsonb) from public.shipment_items i where i.shipment_id = s.id));

    -- Phí thu khách, chi phí 3PL: xóa trước (không đồng bộ chi hộ hai phía), rồi bỏ công nợ nhà xe / bốc xếp chưa trả
    perform set_config('gha.pass_sync', 'on', true);
    delete from public.shipment_fees where shipment_id = s.id;
    delete from public.shipment_carrier_costs where shipment_id = s.id;
    perform set_config('gha.pass_sync', 'off', true);
    delete from public.payables where shipment_id = s.id;
    select array_agg(id) into v_ar from public.receivables where shipment_id = s.id;
    if v_ar is not null then
      delete from public.receivables where id = any(v_ar);
    end if;

    -- Chi phí tài xế chưa duyệt (nháp / chờ duyệt / từ chối / đã hủy) + chứng từ của chúng
    delete from public.documents where entity_type = 'shipment_expense'
      and entity_id in (select id from public.shipment_expenses where shipment_id = s.id);
    delete from public.shipment_expenses where shipment_id = s.id;

    -- Phiếu kho: phiếu tự động theo chuyến xóa; phiếu lập tay giữ lại, chỉ bỏ liên kết chuyến
    delete from public.stock_entries where shipment_id = s.id and source = 'auto';
    update public.stock_entries set shipment_id = null where shipment_id = s.id;

    -- Yêu cầu Giám đốc duyệt chuyến + chứng từ
    update public.shipments set dispatch_approval_request_id = null where id = s.id and dispatch_approval_request_id is not null;
    delete from public.approval_steps where request_id in (select id from public.approval_requests where shipment_id = s.id);
    delete from public.approval_requests where shipment_id = s.id;
    delete from public.documents where entity_type in ('shipment', 'shipment_fee') and entity_id = s.id;

    perform set_config('app.shipment_purge', 'all', true);
    delete from public.shipments where id = s.id;
    perform set_config('app.shipment_purge', 'off', true);

    v_deleted := v_deleted + 1;
    v_codes := v_codes || s.shipment_code;
    if not s.order_id = any(v_order_ids) then
      v_order_ids := v_order_ids || s.order_id;
    end if;
  end loop;

  -- Đơn hàng không còn chuyến nào: xóa luôn
  foreach v_oid in array v_order_ids loop
    if not exists (select 1 from public.shipments where order_id = v_oid)
       and not exists (select 1 from public.receivables where order_id = v_oid) then
      delete from public.documents where entity_type = 'transport_order' and entity_id = v_oid;
      delete from public.transport_orders where id = v_oid;
      v_orders := v_orders + 1;
    end if;
  end loop;

  if v_deleted > 0 then
    insert into public.audit_logs (actor_id, action, entity_type, entity_id, old_data, new_data, reason)
    values (auth.uid(), 'shipments.purge', 'shipment', null, jsonb_build_object('rows', v_rows),
            jsonb_build_object('shipment_codes', to_jsonb(v_codes), 'orders_deleted', v_orders),
            'Xóa hẳn ' || v_deleted || ' chuyến: ' || v_why);
  end if;
  return jsonb_build_object('deleted', v_deleted, 'orders_deleted', v_orders, 'skipped', v_skipped);
end;
$$;
revoke all on function public.purge_shipments(uuid[], text, text) from public, anon;
grant execute on function public.purge_shipments(uuid[], text, text) to authenticated;
