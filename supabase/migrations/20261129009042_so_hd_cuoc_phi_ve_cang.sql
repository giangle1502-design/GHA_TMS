-- =============================================================================
-- GHA 9042 (LE 29/11/2026):
--   1. Số hóa đơn cước của chuyến (shipments.invoice_no): GHA xuất cho khách, nhập trên bảng
--      "Nhập doanh thu và chi phí" để lấy ra gửi khách.
--   2. Phụ thu vé mặc định theo điểm nhận (locations.default_ticket_fee): tạo chuyến có điểm nhận là cảng
--      thì tự thêm dòng phí "Phụ thu vé" bằng số này (vẫn sửa / xóa được ở khung Nhập cước, bảng nhập thu chi).
--      Đặt sẵn: cảng SP-ITC 260,000 và cảng VICT 500,000 (sửa ở Danh mục → Địa điểm).
--   Chỉ áp dụng cho chuyến TẠO MỚI sau khi chạy file này. Chạy lại nhiều lần không sao.
-- =============================================================================

-- 1. Số hóa đơn cước -----------------------------------------------------------
alter table public.shipments add column if not exists invoice_no text;
do $$ begin
  alter table public.shipments add constraint shipments_invoice_no_len check (invoice_no is null or length(invoice_no) <= 100);
exception when duplicate_object then null; end $$;
comment on column public.shipments.invoice_no is 'Số hóa đơn cước GHA xuất cho khách (nhập ở Nhập doanh thu và chi phí)';

-- 2. Phụ thu vé mặc định theo điểm nhận ------------------------------------------
alter table public.locations add column if not exists default_ticket_fee numeric(18, 0);
do $$ begin
  alter table public.locations add constraint locations_default_ticket_fee_chk check (default_ticket_fee is null or default_ticket_fee >= 0);
exception when duplicate_object then null; end $$;
comment on column public.locations.default_ticket_fee is 'Phụ thu vé mặc định (đ/chuyến) khi chuyến nhận hàng tại điểm này (VD cảng SP-ITC, VICT)';

-- Loại phí "Phụ thu vé" (nhóm Phí vận chuyển, cộng vào Tổng cước)
create or replace function private.ticket_fee_type()
returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.fee_types where is_active and name ilike 'Phụ thu vé%' order by sort_order, name limit 1;
$$;

create or replace function private.shipment_default_ticket_fee()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_amount numeric;
  ft public.fee_types;
  v_no int;
begin
  select default_ticket_fee into v_amount from public.locations where id = new.pickup_location_id;
  if coalesce(v_amount, 0) <= 0 then
    return null;
  end if;
  select * into ft from public.fee_types where id = private.ticket_fee_type();
  if ft.id is null or exists (select 1 from public.shipment_fees where shipment_id = new.id and fee_type_id = ft.id) then
    return null;
  end if;
  select coalesce(max(line_no), 0) + 1 into v_no from public.shipment_fees where shipment_id = new.id;
  if v_no > 100 then
    return null;
  end if;
  insert into public.shipment_fees (shipment_id, line_no, fee_type_id, fee_kind, amount, note)
  values (new.id, v_no, ft.id, ft.fee_kind, round(v_amount, 0), 'Mặc định theo điểm nhận');
  update public.shipments s
     set extra_fee_amount = coalesce((select sum(amount) from public.shipment_fees where shipment_id = new.id and fee_kind <> 'pass_through'), 0),
         pass_through_amount = coalesce((select sum(amount) from public.shipment_fees where shipment_id = new.id and fee_kind = 'pass_through'), 0)
   where s.id = new.id;
  return null;
end;
$$;

drop trigger if exists shipments_default_ticket_fee on public.shipments;
create trigger shipments_default_ticket_fee
after insert on public.shipments
for each row execute function private.shipment_default_ticket_fee();

-- Đặt sẵn cho 2 cảng (tên hoặc mã có chữ SP-ITC / VICT)
update public.locations set default_ticket_fee = 260000
 where (name ilike '%SP-ITC%' or name ilike '%SPITC%' or code ilike '%SP-ITC%' or code ilike '%SPITC%')
   and default_ticket_fee is distinct from 260000;
update public.locations set default_ticket_fee = 500000
 where (name ilike '%VICT%' or code ilike '%VICT%')
   and default_ticket_fee is distinct from 500000;

-- Kết quả: các điểm nhận đã có phụ thu vé mặc định (kiểm tra đúng cảng chưa)
select l.code as "Mã", l.name as "Địa điểm", l.default_ticket_fee as "Phụ thu vé mặc định",
       (select name from public.fee_types where id = private.ticket_fee_type()) as "Loại phí"
from public.locations l
where l.default_ticket_fee > 0
order by l.name;
