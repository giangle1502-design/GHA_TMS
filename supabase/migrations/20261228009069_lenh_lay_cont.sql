-- =============================================================================
-- GHA 9069: Lệnh lấy cont trên chuyến (LE 28/12/2026)
--   LE dán "mã lệnh + số cont" vào ô Lệnh ở Điều phối / Quản lý chuyến: lưu mã lệnh để sau này truy tìm,
--   số cont của chuyến đang sai thì sửa lại theo lệnh.
--   Đơn ghép chung một xe là một cont nên các chuyến cùng nhóm xe dùng chung một lệnh (như số cont, 9036).
-- Chạy một lần trong Supabase SQL Editor. Chạy lại không sao.
-- =============================================================================
begin;

alter table public.shipments
  add column if not exists container_order_no text check (container_order_no is null or length(container_order_no) <= 60);
comment on column public.shipments.container_order_no is 'Lệnh lấy cont (mã lệnh trên EIR / hãng tàu / cảng), VD 7D9A21, ITC26121896380-002';
create index if not exists shipments_container_order_no_idx on public.shipments (container_order_no) where container_order_no is not null;

create or replace function private.container_order_group_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('app.container_order_sync', true), 'off') = 'on' then
    return null;
  end if;
  perform set_config('app.container_order_sync', 'on', true);
  if new.container_order_no is distinct from old.container_order_no then
    -- Sửa lệnh ở một chuyến: chép sang các chuyến cùng nhóm xe
    update public.shipments s set container_order_no = new.container_order_no
     where s.load_group_id = new.load_group_id and s.id <> new.id and s.status <> 'cancelled'
       and s.container_order_no is distinct from new.container_order_no;
  elsif new.container_order_no is not null then
    -- Vừa ghép chung xe: chỉ điền cho chuyến cùng nhóm chưa có lệnh, không đè lệnh đã nhập
    update public.shipments s set container_order_no = new.container_order_no
     where s.load_group_id = new.load_group_id and s.id <> new.id and s.status <> 'cancelled'
       and s.container_order_no is null;
  end if;
  perform set_config('app.container_order_sync', 'off', true);
  return null;
end;
$$;
revoke all on function private.container_order_group_sync() from public, anon, authenticated;

drop trigger if exists trg_shipments_container_order_sync on public.shipments;
create trigger trg_shipments_container_order_sync
after update of container_order_no, load_group_id on public.shipments
for each row
when (new.load_group_id is not null
  and (old.container_order_no, old.load_group_id) is distinct from (new.container_order_no, new.load_group_id))
execute function private.container_order_group_sync();

commit;

notify pgrst, 'reload schema';

-- Kết quả: phải hiện 1 dòng container_order_no
select column_name as "Cột đã thêm" from information_schema.columns
where table_schema = 'public' and table_name = 'shipments' and column_name = 'container_order_no';
