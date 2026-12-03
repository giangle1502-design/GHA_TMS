-- =============================================================================
-- GHA 9049: TICK "ĐÃ THANH TOÁN" CHO TỪNG PHÍ CHI HỘ (03/12/2026)
--   LE 03/12/2026: phí chi hộ (nâng, hạ, cược cont…) nhiều khi GHA thanh toán trước;
--   muốn tick "Đã thanh toán" cho từng khoản ngay trên bảng "Nhập doanh thu và chi phí".
--   Bảng riêng shipment_fee_paid (chuyến + loại phí), không đụng shipment_fees, nên sửa số tiền phí
--   (set_shipment_fees xóa rồi ghi lại các dòng) không làm mất dấu đã thanh toán.
--   set_rc_paid(chuyến, loại phí, true/false): tick / bỏ tick, xe ghép áp cho cả nhóm.
--   Chỉ thêm bảng + hàm, không xóa, không sửa dữ liệu. Chạy lại nhiều lần không sao.
-- =============================================================================

create table if not exists public.shipment_fee_paid (
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  fee_type_id uuid not null references public.fee_types (id) on delete cascade,
  paid_at timestamptz not null default now(),
  paid_by uuid references public.profiles (id) default auth.uid(),
  primary key (shipment_id, fee_type_id)
);
comment on table public.shipment_fee_paid is 'Phí chi hộ của chuyến GHA đã thanh toán (tick trên Nhập doanh thu và chi phí)';
alter table public.shipment_fee_paid enable row level security;
drop policy if exists shipment_fee_paid_select on public.shipment_fee_paid;
create policy shipment_fee_paid_select on public.shipment_fee_paid for select to authenticated
  using (exists (select 1 from public.shipments s where s.id = shipment_id));
revoke all on public.shipment_fee_paid from anon;
grant select on public.shipment_fee_paid to authenticated;

create or replace function public.set_rc_paid(p_shipment_id uuid, p_fee_type_id uuid, p_paid boolean)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.shipments;
  ids uuid[];
  n int;
begin
  if not (private.has_perm('dispatch.update') or private.has_perm('shipments.update') or private.has_perm('receivables.create')) then
    raise exception 'Bạn không có quyền đánh dấu đã thanh toán' using errcode = '42501';
  end if;
  select * into s from public.shipments where id = p_shipment_id;
  if s.id is null then
    raise exception 'Không tìm thấy chuyến' using errcode = '22023';
  end if;
  if s.status = 'cancelled' then
    raise exception 'Chuyến đã hủy' using errcode = '22023';
  end if;
  -- Xe ghép: cả nhóm (phí có thể nằm ở chuyến khác trong nhóm)
  select array_agg(x.id) into ids from public.shipments x
  where x.id = s.id or (s.load_group_id is not null and x.load_group_id = s.load_group_id and x.status <> 'cancelled');

  if coalesce(p_paid, false) then
    insert into public.shipment_fee_paid (shipment_id, fee_type_id)
    select distinct f.shipment_id, f.fee_type_id from public.shipment_fees f
    where f.shipment_id = any (ids) and f.fee_type_id = p_fee_type_id
    on conflict (shipment_id, fee_type_id) do update set paid_at = now(), paid_by = auth.uid();
    get diagnostics n = row_count;
    if n = 0 then
      raise exception 'Chuyến chưa có phí này: nhập số tiền trước rồi mới tick đã thanh toán' using errcode = '22023';
    end if;
    return n;
  end if;
  delete from public.shipment_fee_paid where shipment_id = any (ids) and fee_type_id = p_fee_type_id;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.set_rc_paid(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_rc_paid(uuid, uuid, boolean) to authenticated;

notify pgrst, 'reload schema';
