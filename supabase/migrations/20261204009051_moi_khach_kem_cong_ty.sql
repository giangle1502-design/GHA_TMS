-- =============================================================================
-- GHA 9051: CẤP QUYỀN TÀI KHOẢN KHÁCH KÈM CÔNG TY ĐƯỢC XEM (04/12/2026)
--   Lỗi 04/12: mời tài khoản "Khách hàng – xem bảng kê" nhưng chưa gán công ty -> vào Bảng kê cước trống.
--   Từ nay lúc cấp quyền chọn luôn công ty (VAP, PLA, DAM...): lưu vào user_invitations.customer_ids,
--   khi người dùng đăng nhập (hoặc đã có tài khoản) thì tự gắn vào user_customers.
--   Vai trò customer_statement bắt buộc chọn ít nhất 1 công ty.
--   Chạy lại nhiều lần không sao.
-- =============================================================================

alter table public.user_invitations add column if not exists customer_ids uuid[] not null default '{}';

create or replace function private.apply_invitation(inv_id uuid, uid uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  inv public.user_invitations;
begin
  select * into inv from public.user_invitations where id = inv_id and status = 'pending' for update;
  if not found then
    return;
  end if;

  -- Đánh dấu thao tác hệ thống để trigger bảo vệ cho phép (chỉ trong phạm vi hàm này)
  perform set_config('gha.system_op', 'on', true);

  insert into public.user_roles (user_id, role_id, granted_by)
  select uid, r.id, inv.invited_by from public.roles r where r.code = any (inv.role_codes)
  on conflict do nothing;

  -- Công ty được xem (tài khoản khách)
  insert into public.user_customers (user_id, customer_id, created_by)
  select uid, c.id, inv.invited_by from public.customers c where c.id = any (inv.customer_ids)
  on conflict do nothing;

  update public.profiles set status = 'active' where id = uid and status = 'pending';

  if inv.driver_id is not null then
    update public.drivers set profile_id = uid where id = inv.driver_id and profile_id is null;
  end if;

  update public.user_invitations
     set status = 'accepted', accepted_user_id = uid, accepted_at = now()
   where id = inv.id;

  perform set_config('gha.system_op', '', true);
end;
$$;

drop function if exists public.invite_user(text, text[], uuid, text);

create or replace function public.invite_user(
  p_email text,
  p_role_codes text[],
  p_driver_id uuid default null,
  p_note text default null,
  p_customer_ids uuid[] default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  em text := lower(trim(p_email));
  existing_uid uuid;
  inv_id uuid;
  cust uuid[] := coalesce(p_customer_ids, '{}');
begin
  if not private.has_perm('users.create') then
    raise exception 'Bạn không có quyền mời người dùng' using errcode = '42501';
  end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Email không hợp lệ' using errcode = '22023';
  end if;
  if coalesce(array_length(p_role_codes, 1), 0) = 0 then
    raise exception 'Phải chọn ít nhất một vai trò' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_role_codes) c where c not in (select code from public.roles)) then
    raise exception 'Vai trò không tồn tại' using errcode = '22023';
  end if;
  if 'super_admin' = any (p_role_codes) and not private.is_super_admin() then
    raise exception 'Chỉ Super Admin mới cấp được vai trò Super Admin' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(cust) x where x not in (select id from public.customers)) then
    raise exception 'Khách hàng không tồn tại' using errcode = '22023';
  end if;
  if 'customer_statement' = any (p_role_codes) and coalesce(array_length(cust, 1), 0) = 0 then
    raise exception 'Tài khoản khách xem bảng kê phải chọn ít nhất một công ty được xem' using errcode = '22023';
  end if;

  update public.user_invitations set status = 'revoked' where email = em and status = 'pending';

  insert into public.user_invitations (email, role_codes, driver_id, note, invited_by, customer_ids)
  values (em, p_role_codes, p_driver_id, p_note, auth.uid(), cust)
  returning id into inv_id;

  select id into existing_uid from public.profiles where email = em;
  if existing_uid is not null then
    if existing_uid = auth.uid() then
      raise exception 'Không được tự cấp quyền cho chính mình' using errcode = '42501';
    end if;
    perform private.apply_invitation(inv_id, existing_uid);
  end if;
  return inv_id;
end;
$$;

revoke all on function public.invite_user(text, text[], uuid, text, uuid[]) from public, anon;
grant execute on function public.invite_user(text, text[], uuid, text, uuid[]) to authenticated;

-- Gắn tài khoản khách VAP đã mời 04/12 (vangiang1502@gmail.com) với VAP nếu chưa gắn
insert into public.user_customers (user_id, customer_id)
select p.id, c.id
from public.profiles p
join public.customers c on c.code = 'VAP'
where p.email = 'vangiang1502@gmail.com'
on conflict do nothing;
