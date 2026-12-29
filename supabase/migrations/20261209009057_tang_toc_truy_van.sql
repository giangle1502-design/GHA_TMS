-- 9057 — Tăng tốc truy vấn (LE 9/12/2026: GHA-TMS chậm hơn Khánh Hà).
-- Đo trên CSDL thật bằng tài khoản Super Admin, kết quả trước → sau (kết quả trả về giữ nguyên):
--   my_permissions()            65 ms → 5 ms   (chạy ở MỌI trang để đọc quyền)
--   shipment_list_summary()    240 ms → 18 ms  (Quản lý chuyến, tháng 11)
--   stock_trips_needing_bin()  155 ms → 28 ms  (Điều phối, Quản lý chuyến)
-- Không đổi bảng, không đổi dữ liệu; chỉ viết lại 3 hàm.

-- 1) Quyền hiệu lực của người đang đăng nhập: trước đây gọi has_perm() cho từng quyền (125 quyền × 4-5 truy vấn).
--    Nay đọc một lần; quy tắc giữ nguyên: tài khoản phải đang hoạt động; Super Admin có mọi quyền;
--    còn lại = quyền của vai trò + quyền cấp riêng, trừ quyền bị chặn riêng.
create or replace function public.my_permissions()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select p.code from public.permissions p
  where private.is_active_user()
    and (
      private.is_super_admin()
      or (
        p.code not in (
          select o.permission_code from public.user_permission_overrides o
          where o.user_id = auth.uid() and o.effect = 'deny'
        )
        and p.code in (
          select o.permission_code from public.user_permission_overrides o
          where o.user_id = auth.uid() and o.effect = 'grant'
          union
          select rp.permission_code
          from public.user_roles ur
          join public.role_permissions rp on rp.role_id = ur.role_id
          where ur.user_id = auth.uid()
        )
      )
    )
  order by p.code;
$$;
revoke all on function public.my_permissions() from public, anon;
grant execute on function public.my_permissions() to authenticated;

-- 2) Tổng hợp Quản lý chuyến: trước đây lấy "l.*" của shipment_list (cả cột tính duyệt, ngày công… cho từng chuyến)
--    rồi mới cộng. Nay chỉ lấy đúng các cột cần cộng.
create or replace function public.shipment_list_summary(p_from timestamptz, p_to timestamptz, p_customer_id uuid default null, p_q text default null)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with f as materialized (
    select l.status, l.freight_amount, l.surcharge_amount, l.fuel_support_amount, l.total_revenue,
           l.transport_fee, l.pass_through_fee, l.declaration_fee, l.loading_fee, l.other_fee
    from public.shipment_list l
    where l.pickup_at >= p_from and l.pickup_at < p_to
      and (p_customer_id is null or l.customer_id = p_customer_id)
      and (coalesce(p_q, '') = '' or concat_ws(' ', l.shipment_code, l.order_code, l.customer_name, l.plate_number, l.driver_name, l.pickup_name, l.delivery_name) ilike '%' || p_q || '%')
  )
  select jsonb_build_object(
    'total', (select count(*) from f),
    'by_status', (select coalesce(jsonb_object_agg(status, jsonb_build_object(
        'count', n, 'freight', freight, 'surcharge', surcharge, 'fuel', fuel, 'revenue', revenue,
        'transport', transport, 'pass_through', pass_through, 'declaration', declaration, 'loading', loading, 'other', other)), '{}'::jsonb)
      from (select status, count(*) as n, sum(freight_amount) as freight, sum(surcharge_amount) as surcharge,
                   sum(fuel_support_amount) as fuel, sum(total_revenue) as revenue,
                   coalesce(sum(transport_fee), 0) as transport, coalesce(sum(pass_through_fee), 0) as pass_through,
                   coalesce(sum(declaration_fee), 0) as declaration, coalesce(sum(loading_fee), 0) as loading,
                   coalesce(sum(other_fee), 0) as other
            from f group by status) x)
  );
$$;
revoke all on function public.shipment_list_summary(timestamptz, timestamptz, uuid, text) from public, anon;
grant execute on function public.shipment_list_summary(timestamptz, timestamptz, uuid, text) to authenticated;

-- 3) Nhắc chọn GHA1/GHA2: trước đây gọi stock_target() cho MỌI chuyến. Nay lọc trước bằng điều kiện rẻ
--    (chưa có phiếu kho, có hàng, trong mốc ngày, có loại kho hoặc điểm nhận/giao là bãi GHA) rồi mới gọi.
create or replace function public.stock_trips_needing_bin(p_limit int default 200)
returns table (shipment_id uuid, shipment_code text, kind text, place_name text, trip_at timestamptz, is_completed boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with since as (
    select (value #>> '{}')::timestamptz as t from public.system_settings where key = 'inventory.auto_from'
  ),
  c0 as materialized (
    select s.id, s.shipment_code, s.status, s.completed_at, s.pickup_at, s.pickup_location_id, s.delivery_location_id,
           s.stock_kind as sk, o.stock_kind as ok
    from public.shipments s
    join public.transport_orders o on o.id = s.order_id
    where s.status not in ('cancelled', 'rejected')
      and not exists (select 1 from public.stock_entries e where e.shipment_id = s.id)
      and exists (select 1 from public.shipment_items i where i.shipment_id = s.id and coalesce(i.quantity, 0) > 0)
      and (s.status not in ('driver_completed', 'closed')
           or coalesce(s.completed_at, s.pickup_at) >= coalesce((select t from since), '-infinity'::timestamptz))
      -- chuyến chưa hoàn thành quá cũ (nhận hàng trước mốc tồn kho hơn 30 ngày) thì bỏ qua
      and (s.status in ('driver_completed', 'closed')
           or s.pickup_at is null
           or s.pickup_at >= coalesce((select t from since), '-infinity'::timestamptz) - interval '30 days')
  ),
  gha as materialized (
    select x.id from (select pickup_location_id as id from c0 union select delivery_location_id from c0) x
    where private.is_gha_location(x.id)
  ),
  c as materialized (
    select * from c0
    where sk is not null or ok is not null
       or pickup_location_id in (select id from gha) or delivery_location_id in (select id from gha)
  )
  select s.id, s.shipment_code, t.kind,
         case when t.kind = 'receipt' then dl.name else pl.name end,
         coalesce(s.completed_at, s.pickup_at),
         s.status in ('driver_completed', 'closed')
  from c s
  cross join lateral private.stock_target(s.id) t
  left join public.locations pl on pl.id = s.pickup_location_id
  left join public.locations dl on dl.id = s.delivery_location_id
  where private.has_perm('inventory.view')
    and t.kind in ('receipt', 'issue')
    and t.bin_id is null
    -- vị trí gắn trực tiếp với địa điểm thì không cần chọn
    and not exists (select 1 from public.warehouse_bins b where b.is_active
                    and b.location_id = case when t.kind = 'receipt' then s.delivery_location_id else s.pickup_location_id end)
  order by s.status in ('driver_completed', 'closed') desc, coalesce(s.completed_at, s.pickup_at) desc nulls last
  limit greatest(1, least(coalesce(p_limit, 200), 500))
$$;
revoke all on function public.stock_trips_needing_bin(int) from public, anon;
grant execute on function public.stock_trips_needing_bin(int) to authenticated;

notify pgrst, 'reload schema';
