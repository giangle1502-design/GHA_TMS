-- =============================================================================
-- GHA 9066: APP TÀI XẾ — TÀI XẾ XE 3PL NHẬP PHÍ CHI HỘ (27/12/2026)
--   LE 27/12/2026: chuyến nào tick "Có chi hộ" thì link tài xế phải hiện số cont để tài xế nhập chi hộ.
--   Trước đây (9064) tab "Chi hộ" bỏ hết chuyến chạy xe thuê ngoài 3PL (Thành Cảnh…), nên tài xế không thấy.
--     1. driver_link_pass_through_list: gồm cả chuyến xe 3PL; thêm outsourced, lift_amount, lift_ref (phí nâng), locked.
--     2. driver_link_set_lift_fee: tài xế xe 3PL nhập phí nâng + số hóa đơn. Ghi vào phí chi hộ của chuyến
--        (shipment_fees), giống phí hạ / cược cont tài xế đang nhập. KHÔNG ghi vào chi phí tài xế, nên không tính vào
--        lương / hoàn tiền tài xế hay chi phí nội bộ. Khoản này tự vào trang Phí chi hộ chờ chuyển 3PL (9055).
--     3. driver_link_add_sheet: chuyến 3PL có tick "Có chi hộ" được gửi ảnh phiếu.
--   Chuyến 3PL không tick "Có chi hộ": giữ như cũ. Không xóa, không sửa dữ liệu cũ. Chạy lại nhiều lần không sao.
--   Cần đã chạy 9064.
-- =============================================================================

-- Loại phí "Phí nâng" (chi hộ, không phải bốc xếp)
create or replace function private.lift_fee_type()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.fee_types
  where lower(name) in ('phí nâng', 'phí nâng cont', 'phí nâng container') and fee_kind = 'pass_through' and not coalesce(is_loading, false)
  order by is_active desc, (lower(name) = 'phí nâng') desc, sort_order, created_at limit 1;
$$;
revoke all on function private.lift_fee_type() from public, anon, authenticated;

create or replace function public.driver_link_pass_through_list(p_token text)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(x.j order by x.pickup_at desc), '[]'::jsonb)
  from (
    select s.pickup_at, jsonb_build_object(
             'shipment_id', s.id,
             'shipment_code', s.shipment_code,
             'status', s.status,
             'pickup_at', s.pickup_at,
             'completed_at', s.completed_at,
             'container_no', coalesce(s.container_no, r.container_no),
             'pickup_name', pl.name,
             'delivery_name', dl.name,
             'empty_return_name', el.name,
             'driver_name', d.full_name,
             'driver_amount', coalesce((
               select sum(e.amount) from public.shipment_expenses e
               join public.expense_categories c on c.id = e.category_id
               where e.shipment_id = s.id and c.is_pass_through and e.status not in ('cancelled', 'rejected')), 0),
             'office_amount', coalesce(s.pass_through_amount, 0),
             'outsourced', private.shipment_is_3pl(s),
             'lift_amount', lf.amount,
             'lift_ref', lf.ref_no,
             'locked', s.receivable_id is not null,
             'sheet_count', (select count(*) from public.documents doc
               where doc.entity_type = 'shipment' and doc.entity_id = s.id and doc.doc_type = 'receipt' and doc.archived_at is null),
             'container', case when private.shipment_uses_container(s) then jsonb_build_object(
               'shipment_id', s.id,
               'container_no', coalesce(s.container_no, r.container_no),
               'empty_return_state', s.empty_return_state,
               'prev_code', p.shipment_code,
               'next_code', n.shipment_code,
               'root_id', r.id,
               'root_code', r.shipment_code,
               'empty_amount', (fx ->> 'empty_amount')::numeric,
               'empty_ref', fx ->> 'empty_ref',
               'deposit_amount', (fx ->> 'deposit_amount')::numeric,
               'deposit_ref', fx ->> 'deposit_ref',
               'locked', r.receivable_id is not null or r.status = 'cancelled') end) as j
    from private.driver_link_session(p_token) me
    join public.shipments s on private.driver_link_visible(me.vehicle_id, s)
    join public.shipments r on r.id = private.container_root(s.id)
    left join public.shipments p on p.id = s.container_prev_id
    left join lateral (select n0.shipment_code from public.shipments n0
                       where n0.container_prev_id = s.id and n0.status <> 'cancelled' limit 1) n on true
    left join public.locations pl on pl.id = s.pickup_location_id
    left join public.locations dl on dl.id = s.delivery_location_id
    left join public.locations el on el.id = s.empty_return_location_id
    left join public.drivers d on d.id = s.driver_id
    cross join lateral private.container_fees(r.id) fx
    left join lateral (
      select sum(f.amount) as amount, string_agg(distinct nullif(trim(f.ref_no), ''), ', ') as ref_no
      from public.shipment_fees f
      where f.shipment_id = s.id and f.fee_kind = 'pass_through' and f.fee_type_id = private.lift_fee_type()) lf on true
    where s.requires_pass_through
      and s.status = 'driver_completed'
      and s.pickup_at > now() - interval '90 days'
    order by s.pickup_at desc
    limit 300
  ) x;
$$;
revoke all on function public.driver_link_pass_through_list(text) from public;
grant execute on function public.driver_link_pass_through_list(text) to anon, authenticated;

create or replace function public.driver_link_set_lift_fee(p_token text, p_shipment_id uuid, p_amount numeric, p_ref text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me record;
  v_s public.shipments;
  v_type uuid := private.lift_fee_type();
  v_ref text := nullif(trim(coalesce(p_ref, '')), '');
  v_n int;
  v_no int;
  v_dup text;
begin
  select * into v_me from private.driver_link_session(p_token);
  if v_me.vehicle_id is null then
    return jsonb_build_object('ok', false, 'error', 'Phiên đã hết hạn. Vui lòng nhập lại số xe.', 'expired', true);
  end if;
  select * into v_s from public.shipments where id = p_shipment_id for update;
  if v_s.id is null or not private.driver_link_visible(v_me.vehicle_id, v_s) then
    return jsonb_build_object('ok', false, 'error', 'Chọn chuyến của xe bạn.');
  end if;
  if not private.shipment_is_3pl(v_s) then
    return jsonb_build_object('ok', false, 'error', 'Xe nội bộ: nhập phí nâng ở mục Bổ sung chi phí.');
  end if;
  if not v_s.requires_pass_through then
    return jsonb_build_object('ok', false, 'error', 'Chuyến ' || v_s.shipment_code || ' không có chi hộ. Vui lòng gọi điều phối.');
  end if;
  if not private.setting_bool('driver.expense_enabled', true) then
    return jsonb_build_object('ok', false, 'error', 'Công ty đã tắt nhập chi phí trên điện thoại. Báo phí cho văn phòng.');
  end if;
  if v_s.status = 'closed' then
    return jsonb_build_object('ok', false, 'error', 'Chuyến đã được văn phòng đóng, không sửa được. Vui lòng gọi điều phối.');
  end if;
  if v_s.status <> 'driver_completed' then
    return jsonb_build_object('ok', false, 'error', 'Hoàn thành chuyến trước rồi mới nhập phí chi hộ.');
  end if;
  if v_s.receivable_id is not null then
    return jsonb_build_object('ok', false, 'error', 'Chuyến đã lập công nợ, không sửa được phí. Vui lòng gọi kế toán.');
  end if;
  if p_amount is null or p_amount < 1000 or p_amount > 1000000000 then
    return jsonb_build_object('ok', false, 'error', 'Số tiền phí nâng phải từ 1,000 đ.');
  end if;
  if length(v_ref) > 100 then
    return jsonb_build_object('ok', false, 'error', 'Số hóa đơn tối đa 100 ký tự.');
  end if;
  if v_type is null then
    return jsonb_build_object('ok', false, 'error', 'Danh mục chưa có loại Phí nâng. Vui lòng gọi văn phòng.');
  end if;
  select s2.shipment_code || coalesce(' (cont ' || s2.container_no || ')', '') into v_dup
  from public.shipment_fees f join public.shipments s2 on s2.id = f.shipment_id
  where f.shipment_id <> v_s.id and s2.status <> 'cancelled' and v_ref is not null
    and f.fee_type_id = v_type and lower(trim(f.ref_no)) = lower(v_ref) limit 1;
  if v_dup is not null then
    return jsonb_build_object('ok', false, 'error', 'Hóa đơn nâng ' || v_ref || ' đã nhập ở chuyến ' || v_dup || '. Kiểm tra lại có nhầm cont không.');
  end if;

  select count(*) into v_n from public.shipment_fees where shipment_id = v_s.id and fee_type_id = v_type;
  if v_n > 1 then
    return jsonb_build_object('ok', false, 'error', 'Văn phòng đã ghi nhiều dòng phí nâng cho chuyến này. Vui lòng gọi điều phối để sửa.');
  elsif v_n = 1 then
    update public.shipment_fees set amount = round(p_amount, 0), ref_no = v_ref
    where shipment_id = v_s.id and fee_type_id = v_type and (amount, ref_no) is distinct from (round(p_amount, 0), v_ref);
  else
    select coalesce(max(line_no), 0) + 1 into v_no from public.shipment_fees where shipment_id = v_s.id;
    if v_no > 100 then
      return jsonb_build_object('ok', false, 'error', 'Chuyến đã đủ 100 dòng phí, không thêm được.');
    end if;
    insert into public.shipment_fees (shipment_id, line_no, fee_type_id, fee_kind, amount, ref_no)
    values (v_s.id, v_no, v_type, 'pass_through', round(p_amount, 0), v_ref);
  end if;
  perform private.recalc_shipment_fee_totals(v_s.id);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.driver_link_set_lift_fee(text, uuid, numeric, text) from public;
grant execute on function public.driver_link_set_lift_fee(text, uuid, numeric, text) to anon, authenticated;

create or replace function public.driver_link_add_sheet(p_token text, p_shipment_id uuid, p_ticket uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me record;
  v_s public.shipments;
  v_counts jsonb;
  v_n int;
begin
  select * into v_me from private.driver_link_session(p_token);
  if v_me.vehicle_id is null then
    return jsonb_build_object('ok', false, 'error', 'Phiên đã hết hạn. Vui lòng nhập lại số xe.', 'expired', true);
  end if;
  select * into v_s from public.shipments where id = p_shipment_id for update;
  if v_s.id is null or not private.driver_link_visible(v_me.vehicle_id, v_s) then
    return jsonb_build_object('ok', false, 'error', 'Chọn chuyến của xe bạn.');
  end if;
  if v_s.status = 'closed' then
    return jsonb_build_object('ok', false, 'error', 'Chuyến đã được văn phòng đóng, không gửi thêm được. Vui lòng gọi kế toán.');
  end if;
  if v_s.status <> 'driver_completed' then
    return jsonb_build_object('ok', false, 'error', 'Phiếu chi phí được gửi khi bấm Hoàn thành chuyến.');
  end if;
  if (private.shipment_is_3pl(v_s) and not v_s.requires_pass_through) or not private.setting_bool('driver.expense_enabled', true) then
    return jsonb_build_object('ok', false, 'error', 'Chuyến này không khai chi phí trên điện thoại.');
  end if;
  v_counts := private.driver_attach_uploads(p_ticket, v_me.vehicle_id, 'shipment', v_s.id, array['receipt']);
  v_n := coalesce((v_counts ->> 'receipt')::int, 0);
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'error', 'Chụp ít nhất 1 ảnh phiếu chi phí.');
  end if;
  update public.shipments set expense_declaration = 'has', expense_declared_at = coalesce(expense_declared_at, now())
   where id = v_s.id and expense_declaration is distinct from 'has' and not private.shipment_is_3pl(v_s);
  perform private.notify_dispatcher(v_s.id, 'shipment_completed', 'Tài xế gửi phiếu chi phí chuyến ' || v_s.shipment_code || case when private.shipment_is_3pl(v_s) then ', cần nhập phí chi hộ' else ', cần nhập chi phí' end);
  return jsonb_build_object('ok', true, 'sheets', v_n);
exception when sqlstate '22023' then
  return jsonb_build_object('ok', false, 'error', sqlerrm);
end;
$$;
revoke all on function public.driver_link_add_sheet(text, uuid, uuid) from public;
grant execute on function public.driver_link_add_sheet(text, uuid, uuid) to anon, authenticated;

comment on function public.driver_link_pass_through_list(text) is
  'App tài xế: tab Chi hộ — chuyến có tick Có chi hộ đã hoàn thành của xe (90 ngày), gồm cả xe 3PL, kèm số cont, phí đã nhập (9064, 9066)';
notify pgrst, 'reload schema';
