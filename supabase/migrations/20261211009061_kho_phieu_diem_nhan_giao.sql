-- =============================================================================
-- GHA 9061: Phiếu kho hiện Điểm nhận, Điểm giao, Khách trên đơn của chuyến (LE 11/12/2026)
--   LE không biết phiếu xuất / nhập thuộc khách nào để chuyển pháp nhân → lưu kèm trên dòng phiếu (tự điền từ chuyến
--   mỗi khi lập / sửa phiếu; phiếu tự động lập lại khi đổi điểm nhận / giao của chuyến).
--   Không xóa dữ liệu. Chạy lại nhiều lần không sao.
-- =============================================================================
alter table public.stock_entries add column if not exists pickup_location_id uuid references public.locations(id) on delete set null;
alter table public.stock_entries add column if not exists delivery_location_id uuid references public.locations(id) on delete set null;
alter table public.stock_entries add column if not exists order_customer_id uuid references public.customers(id) on delete set null;
comment on column public.stock_entries.pickup_location_id is 'Điểm nhận của chuyến (tự điền theo shipment_id)';
comment on column public.stock_entries.delivery_location_id is 'Điểm giao của chuyến (tự điền theo shipment_id)';
comment on column public.stock_entries.order_customer_id is 'Khách hàng trên đơn của chuyến (tính cước), khác pháp nhân sở hữu hàng';

create or replace function private.stock_entry_fill()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.products;
begin
  new.voucher_no := upper(btrim(coalesce(new.voucher_no, '')));
  if new.voucher_no = '' then new.voucher_no := private.stock_voucher_no(new.kind, new.entry_date); end if;
  if new.kind <> 'transfer' then new.to_bin_id := null; end if;
  select * into p from public.products where id = new.product_id;
  if btrim(coalesce(new.unit, '')) = '' then new.unit := p.unit; end if;
  if tg_op = 'INSERT' and new.owner_customer_id is null then new.owner_customer_id := p.owner_customer_id; end if;
  -- 9061: điểm nhận, điểm giao, khách trên đơn của chuyến
  if new.shipment_id is not null then
    select s.pickup_location_id, s.delivery_location_id, o.customer_id
      into new.pickup_location_id, new.delivery_location_id, new.order_customer_id
    from public.shipments s left join public.transport_orders o on o.id = s.order_id
    where s.id = new.shipment_id;
  else
    new.pickup_location_id := null;
    new.delivery_location_id := null;
    new.order_customer_id := null;
  end if;
  return new;
end;
$$;

-- Điền cho phiếu có sẵn
update public.stock_entries e
set pickup_location_id = s.pickup_location_id, delivery_location_id = s.delivery_location_id, order_customer_id = o.customer_id
from public.shipments s left join public.transport_orders o on o.id = s.order_id
where s.id = e.shipment_id
  and (e.pickup_location_id is distinct from s.pickup_location_id or e.delivery_location_id is distinct from s.delivery_location_id
       or e.order_customer_id is distinct from o.customer_id);

notify pgrst, 'reload schema';
