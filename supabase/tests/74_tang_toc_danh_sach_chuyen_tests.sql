-- =============================================================================
-- Kiểm thử 9067: shipment_list cộng phí theo từng chuyến, kết quả khớp shipment_fee_role_totals với mọi vai trò
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null
reset role;

create or replace function pg_temp.lech() returns bigint language sql as $$
  select count(*) from public.shipment_list l
  left join public.shipment_fee_role_totals t on t.shipment_id = l.id
  where (l.transport_fee, l.pass_through_fee, l.declaration_fee, l.loading_fee, l.other_fee)
        is distinct from
        (coalesce(t.transport_fee, l.freight_amount + l.surcharge_amount + l.fuel_support_amount), coalesce(t.pass_through_fee, 0),
         coalesce(t.declaration_fee, 0), coalesce(t.loading_fee, 0), coalesce(t.other_fee, 0))
$$;

select tests.assert((select count(*) from public.shipment_fees) > 0, 'Có dòng phí để so sánh');
select tests.assert((select count(*) from public.shipment_list) = (select count(*) from public.shipments), 'Mỗi chuyến đúng một dòng');
select tests.assert(pg_temp.lech() = 0, 'Tổng phí theo nhóm khớp cách tính cũ');

-- Từng tài khoản đang có (quản trị, điều phối, kế toán, khách hàng, tài xế, nhà xe...): cùng kết quả qua RLS
grant usage on schema tests to authenticated;
do $$
declare u record; n bigint;
begin
  for u in select distinct on (r.role_id) p.id, r.role_id from public.profiles p join public.user_roles r on r.user_id = p.id
           where p.status = 'active' order by r.role_id, p.id loop
    perform tests.login(u.id);
    set local role authenticated;
    n := pg_temp.lech();
    reset role;
    if n <> 0 then raise exception 'FAIL: tài khoản % lệch % chuyến', u.id, n; end if;
  end loop;
end $$;

\o
\echo 'TẤT CẢ KIỂM THỬ TĂNG TỐC DANH SÁCH CHUYẾN ĐỀU ĐẠT'
