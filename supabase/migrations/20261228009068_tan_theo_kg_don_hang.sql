-- =============================================================================
-- GHA 9068: Cột Tấn = 0 dù đơn hàng đã nhập số KG (LE 28/12/2026)
--   Lỗi: chuyến có hàng 26,000 KG nhưng trang Phí bốc xếp, chi hộ chưa nhập hiện Tấn = 0.
--   Nguyên nhân: số KG quy đổi của dòng hàng (shipment_items.weight_kg) chỉ được ghi khi mã hàng có
--   "Quy đổi (kg / 1 đơn vị)" trong danh mục; mã hàng để trống ô đó thì bị bỏ qua, kể cả khi ĐVT là KG.
--   Từ bản này:
--     * ĐVT KG: số KG = Số lượng (luôn luôn, giống cách tính Số bao 9039).
--     * ĐVT khác: theo Quy đổi của mã hàng; riêng Tấn chưa khai quy đổi thì 1 tấn = 1,000 KG.
--   Dữ liệu cũ: chỉ điền dòng đang TRỐNG số KG quy đổi, không đổi dòng đã có số.
-- Chạy một lần trong Supabase SQL Editor. Chạy lại không sao.
-- =============================================================================
begin;

-- 1 đơn vị tính = bao nhiêu KG; null khi không biết
create or replace function private.unit_kg(p_unit text, p_kg_per_unit numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case
    when upper(trim(p_unit)) = 'KG' then 1
    when p_kg_per_unit is not null then p_kg_per_unit
    when lower(normalize(trim(p_unit), NFC)) in ('tấn', 'tan') then 1000
  end;
$$;
revoke all on function private.unit_kg(text, numeric) from public, anon, authenticated;

create or replace function private.fill_item_from_product()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.products;
begin
  if new.product_id is null and nullif(trim(new.item_code), '') is not null then
    select * into p from public.products where upper(code) = upper(trim(new.item_code)) order by (status = 'active') desc limit 1;
    new.product_id := p.id;
  elsif new.product_id is not null then
    select * into p from public.products where id = new.product_id;
  end if;
  if p.id is not null then
    new.item_code := p.code;
    new.item_name := coalesce(nullif(trim(new.item_name), ''), p.name);
    new.unit := p.unit;
  end if;
  if tg_table_name = 'shipment_items' then
    if new.weight_kg is null and new.quantity >= 0 then
      new.weight_kg := round(new.quantity * private.unit_kg(new.unit, p.kg_per_unit), 3);
    end if;
  end if;
  return new;
end;
$$;

-- Điền các dòng cũ đang trống. Chỉ sửa số KG quy đổi: tạm tắt đồng bộ kho và khóa sửa chuyến để không tính lại
-- phiếu kho và không báo "chuyến vừa được người khác lưu" cho người đang mở form
alter table public.shipment_items disable trigger trg_shipment_items_stock_sync;
alter table public.shipment_items disable trigger trg_shipment_items_edit_lock;
update public.shipment_items i
set weight_kg = round(i.quantity * private.unit_kg(i.unit, (select p.kg_per_unit from public.products p where p.id = i.product_id)), 3)
where i.weight_kg is null and i.quantity >= 0
  and private.unit_kg(i.unit, (select p.kg_per_unit from public.products p where p.id = i.product_id)) is not null;
alter table public.shipment_items enable trigger trg_shipment_items_stock_sync;
alter table public.shipment_items enable trigger trg_shipment_items_edit_lock;

commit;

-- Kết quả: các chuyến còn thiếu phí, cột Tấn phải khớp số KG trên đơn
select shipment_code as "Mã chuyến", plate_number as "Số xe", tons as "Tấn", missing_pass_through as "Thiếu chi hộ"
from public.report_missing_fees order by pickup_date;
