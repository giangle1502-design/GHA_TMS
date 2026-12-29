-- =============================================================================
-- GHA 9063: Xác nhận phiếu đề nghị thanh toán / tạm ứng đã được thanh toán (LE 12/12/2026)
--   Thêm trạng thái "Đã thanh toán" + ngày thanh toán + người xác nhận cho payment_request_forms.
--   Chỉ người có quyền overhead.update (kế toán, giám đốc, admin) đổi được trạng thái thanh toán;
--   người lập phiếu vẫn sửa được nội dung phiếu của mình nhưng không tự đánh dấu đã chi.
--   Không xóa, không sửa dữ liệu có sẵn (mọi phiếu cũ = Chưa thanh toán). Chạy lại nhiều lần không sao.
-- =============================================================================

alter table public.payment_request_forms add column if not exists payment_status text not null default 'unpaid';
alter table public.payment_request_forms add column if not exists paid_date date;
alter table public.payment_request_forms add column if not exists paid_by uuid;
alter table public.payment_request_forms add column if not exists paid_note text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'payment_request_forms_payment_status_check') then
    alter table public.payment_request_forms
      add constraint payment_request_forms_payment_status_check check (payment_status in ('unpaid', 'paid'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'payment_request_forms_paid_note_check') then
    alter table public.payment_request_forms
      add constraint payment_request_forms_paid_note_check check (paid_note is null or length(paid_note) <= 500);
  end if;
end $$;

comment on column public.payment_request_forms.payment_status is 'unpaid = chưa thanh toán, paid = đã chi tiền theo phiếu';
comment on column public.payment_request_forms.paid_date is 'Ngày thực chi tiền theo phiếu';
comment on column public.payment_request_forms.paid_by is 'Người xác nhận đã thanh toán';
comment on column public.payment_request_forms.paid_note is 'Ghi chú khi thanh toán (số UNC, người nhận tiền…)';

create index if not exists payment_request_forms_payment_status_idx on public.payment_request_forms (payment_status, form_date desc);

-- Giữ dữ liệu nhất quán + chỉ người có quyền overhead.update mới đổi trạng thái thanh toán
create or replace function private.payment_request_forms_paid_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and (new.payment_status is distinct from old.payment_status
          or new.paid_date is distinct from old.paid_date
          or new.paid_note is distinct from old.paid_note)
     and auth.uid() is not null
     and not private.has_perm('overhead.update') then
    raise exception 'Bạn không có quyền xác nhận thanh toán phiếu đề nghị.' using errcode = '42501';
  end if;
  if new.payment_status = 'paid' then
    if new.paid_date is null then new.paid_date := (now() at time zone 'Asia/Ho_Chi_Minh')::date; end if;
    if tg_op = 'INSERT' or old.payment_status is distinct from 'paid' then new.paid_by := coalesce(auth.uid(), new.paid_by); end if;
  else
    new.paid_date := null;
    new.paid_by := null;
    new.paid_note := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_payment_request_forms_paid_guard on public.payment_request_forms;
create trigger trg_payment_request_forms_paid_guard before insert or update on public.payment_request_forms
  for each row execute function private.payment_request_forms_paid_guard();

notify pgrst, 'reload schema';
