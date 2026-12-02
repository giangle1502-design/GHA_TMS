-- 9046 (2/12/2026): Điểm giao hàng theo khách hàng.
-- Mỗi khách hàng có nhiều điểm giao; điểm giao vẫn là một dòng trong danh mục Địa điểm (locations)
-- nên đã có sẵn: Thông tin xuất hóa đơn, Địa chỉ, Link Google Maps, Vĩ độ/Kinh độ, SĐT, Hướng dẫn vào cổng.
-- Chỉ thêm cột locations.customer_id = khách hàng sở hữu điểm giao (để trống = điểm dùng chung: cảng, kho, depot).
-- Chuyến xe giữ nguyên delivery_location_id, nên app tài xế tự lấy đúng địa chỉ + định vị của điểm đã chọn.
-- Chạy trong Supabase > SQL Editor của dự án GHA-TMS. Chạy lại nhiều lần không sao.

alter table public.locations add column if not exists customer_id uuid references public.customers (id) on delete set null;
create index if not exists locations_customer_idx on public.locations (customer_id) where customer_id is not null;
comment on column public.locations.customer_id is 'Khách hàng sở hữu điểm giao (GHA 9046). Trống = địa điểm dùng chung.';

-- Gán sẵn khách hàng cho điểm giao cũ: chỉ những địa điểm từng làm Điểm giao cho ĐÚNG MỘT khách hàng,
-- không phải depot, không phải cảng có phụ thu vé, không phải kho GHA. Điểm giao cho nhiều khách thì để trống (dùng chung).
-- Gán sai thì sửa lại ở trang Khách hàng và địa điểm > Địa điểm (ô Khách hàng).
with used as (
  select s.delivery_location_id as location_id, o.customer_id
    from public.shipments s join public.transport_orders o on o.id = s.order_id
   where s.delivery_location_id is not null and o.customer_id is not null
  union
  select o.delivery_location_id, o.customer_id
    from public.transport_orders o
   where o.delivery_location_id is not null and o.customer_id is not null
), one_customer as (
  select location_id, min(customer_id::text)::uuid as customer_id
    from used group by location_id having count(distinct customer_id) = 1
)
update public.locations l
   set customer_id = oc.customer_id
  from one_customer oc
 where l.id = oc.location_id
   and l.customer_id is null
   and not coalesce(l.is_depot, false)
   and l.default_ticket_fee is null
   and not exists (select 1 from public.warehouses w where w.location_id = l.id);

-- Tài khoản khách xem bảng kê (9016): thấy thêm các điểm giao của chính khách mình
create or replace function private.my_customer_location_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct x), '{}'::uuid[]) from (
    select unnest(array[s.pickup_location_id, s.delivery_location_id, s.empty_return_location_id, s.offroute_return_location_id]) as x
    from public.shipments s join public.transport_orders o on o.id = s.order_id
    where o.customer_id = any(private.my_customer_ids())
    union all
    select unnest(array[o.pickup_location_id, o.delivery_location_id])
    from public.transport_orders o where o.customer_id = any(private.my_customer_ids())
    union all
    select l.id from public.locations l where l.customer_id = any(private.my_customer_ids())
  ) t where x is not null
$$;

notify pgrst, 'reload schema';

-- Kiểm tra: số điểm giao theo khách hàng
select c.code as "Mã KH", c.name as "Khách hàng", count(l.id) as "Số điểm giao"
  from public.customers c join public.locations l on l.customer_id = c.id
 group by c.code, c.name
 order by c.code;
