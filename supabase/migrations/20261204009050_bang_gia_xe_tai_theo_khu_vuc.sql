-- =============================================================================
-- GHA 9050: BẢNG GIÁ XE TẢI THEO KHU VỰC GIAO (ĐƠN GIÁ / TẤN) + 2 BẢNG GIÁ (04/12/2026)
--   LE 04/12/2026: nhập file "BẢNG CƯỚC VẬN CHUYỂN XE TẢI.xlsx" thành 2 bảng giá có tên, chọn được khi Nhập cước:
--     sheet "BAO GIA NHUA ST+LP" -> BẢNG GIÁ VẬN CHUYỂN KHO 3PL (lấy hàng Tân Nhựt)
--     sheet "BAO GIA KHO LA"     -> BẢNG GIÁ VẬN CHUYỂN KHO VAP (lấy hàng Long An)
--   Kiểu bảng giá mới card_kind = 'zone_ton': mỗi dòng = điểm lấy hàng + khu vực giao + đơn giá/tấn (chưa dầu),
--   hệ số dầu theo giá dầu (bảng fuel_bands như cũ), đơn hàng dưới min_tons tấn tính min_tons tấn.
--   Bảng giá km × tấn cũ giữ nguyên (card_kind = 'km_ton').
--   Chỉ thêm cột + thêm 2 bảng giá (bỏ qua nếu đã có tên đó). Chạy lại nhiều lần không sao.
-- =============================================================================

alter table public.truck_rate_cards add column if not exists card_kind text not null default 'km_ton';
alter table public.truck_rate_cards add column if not exists zone_rates jsonb not null default '[]'::jsonb;
alter table public.truck_rate_cards add column if not exists min_tons numeric(10, 3);
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'truck_rate_cards_card_kind_check') then
    alter table public.truck_rate_cards add constraint truck_rate_cards_card_kind_check check (card_kind in ('km_ton', 'zone_ton'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'truck_rate_cards_zone_rates_check') then
    alter table public.truck_rate_cards add constraint truck_rate_cards_zone_rates_check check (jsonb_typeof(zone_rates) = 'array');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'truck_rate_cards_min_tons_check') then
    alter table public.truck_rate_cards add constraint truck_rate_cards_min_tons_check check (min_tons is null or min_tons >= 0);
  end if;
end $$;
comment on column public.truck_rate_cards.card_kind is 'km_ton = ma trận khoảng km × trọng tải (đ/chuyến); zone_ton = theo khu vực giao (đ/tấn)';
comment on column public.truck_rate_cards.zone_rates is 'zone_ton: [{"pickup":"Tân Nhựt","destination":"Bình Tân, Tân Phú…","price":180000}] đơn giá/tấn CHƯA hỗ trợ dầu';
comment on column public.truck_rate_cards.min_tons is 'zone_ton: đơn hàng dưới số tấn này tính bằng số tấn này';

insert into public.truck_rate_cards (name, card_kind, default_fuel_pct, min_tons, zone_rates, distance_bands, weight_bands, prices, fuel_bands, effective_from, notes, source_file)
select 'BẢNG GIÁ VẬN CHUYỂN KHO 3PL', 'zone_ton', 0, 4,
  '[{"pickup": "Tân Nhựt", "destination": "Bình Tân, Tân Phú, Bình Chánh, Quận 8", "price": 180000}, {"pickup": "Tân Nhựt", "destination": "Cần Đước, Cần giuộc", "price": 250000}, {"pickup": "Tân Nhựt", "destination": "Quận 5, Quận 6", "price": 250000}, {"pickup": "Tân Nhựt", "destination": "Quận 7, Nhà Bè", "price": 250000}, {"pickup": "Tân Nhựt", "destination": "Đức Hòa, Bến lức", "price": 220000}, {"pickup": "Tân Nhựt", "destination": "Gò Vấp, Tân Bình", "price": 300000}, {"pickup": "Tân Nhựt", "destination": "Quận 9, Quận 2, Thủ Đức, Bình Thạnh, Q Phú Nhuận", "price": 350000}, {"pickup": "Tân Nhựt", "destination": "Tân An, Thủ thừa", "price": 350000}, {"pickup": "Tân Nhựt", "destination": "Hóc Môn, Quận 12", "price": 220000}, {"pickup": "Tân Nhựt", "destination": "Củ Chi", "price": 250000}, {"pickup": "Tân Nhựt", "destination": "Bình Dương, Dĩ An, Thuận An", "price": 350000}, {"pickup": "Tân Nhựt", "destination": "Thủ dầu Một, Tân uyên, Bến Cát", "price": 370000}, {"pickup": "Tân Nhựt", "destination": "TP Biên Hòa 1, 2, Long Bình", "price": 400000}, {"pickup": "Tân Nhựt", "destination": "Trảng Bom, Hố Nai, Vĩnh Cửu, Nhơn Trạch, Long Thành", "price": 450000}, {"pickup": "Tân Nhựt", "destination": "Trảng Bàng Tây Ninh", "price": 320000}, {"pickup": "Tân Nhựt", "destination": "Gò Dầu Tây Ninh, Mỹ Tho, Châu Thành Tiền Giang, KCN Bầu Bàng BD", "price": 450000}, {"pickup": "Tân Nhựt", "destination": "Long Khánh Đồng Nai, Cái Bè Tiền Giang", "price": 500000}, {"pickup": "Tân Nhựt", "destination": "Đồng Xoài Bình Phước, Chơn Thành-Bình Phước", "price": 700000}, {"pickup": "Tân Nhựt", "destination": "Dầu Giây ĐN, Cẩn Mỹ ĐN, Xuân Lộc ĐN", "price": 700000}, {"pickup": "Tân Nhựt", "destination": "Định Quán ĐN, Tân Phú ĐN, Bà Rịa Vũng Tàu, Cao Lãnh Đồng Tháp", "price": 800000}]'::jsonb,
  '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
  '[{"from_price": 19250, "to_price": 21999, "factor": 1}, {"from_price": 22000, "to_price": 25000, "factor": 1.08}, {"from_price": 26000, "to_price": 30000, "factor": 1.12}, {"from_price": 30001, "to_price": 34000, "factor": 1.2}, {"from_price": 35001, "to_price": 38000, "factor": 1.25}, {"from_price": 38001, "to_price": 42000, "factor": 1.3}, {"from_price": 42001, "to_price": 46000, "factor": 1.35}, {"from_price": 46001, "to_price": 50000, "factor": 1.4}]'::jsonb,
  date '2026-03-01',
  'Báo giá Trần Đại Nghĩa 01/03/2026 (sheet BAO GIA NHUA ST+LP). Đơn giá/tấn chưa VAT, chưa hỗ trợ dầu; đã gồm bốc xếp hai đầu; đơn hàng dưới 4 tấn tính 4 tấn.',
  'BẢNG CƯỚC VẬN CHUYỂN XE TẢI.xlsx'
where not exists (select 1 from public.truck_rate_cards where name = 'BẢNG GIÁ VẬN CHUYỂN KHO 3PL');

insert into public.truck_rate_cards (name, card_kind, default_fuel_pct, min_tons, zone_rates, distance_bands, weight_bands, prices, fuel_bands, effective_from, notes, source_file)
select 'BẢNG GIÁ VẬN CHUYỂN KHO VAP', 'zone_ton', 0, 4,
  '[{"pickup": "Long An", "destination": "Bình Tân, Tân Phú, Bình Chánh, Quận 8", "price": 220000}, {"pickup": "Long An", "destination": "Cần Đước, Cần giuộc", "price": 250000}, {"pickup": "Long An", "destination": "Quận 5, Quận 6", "price": 300000}, {"pickup": "Long An", "destination": "Quận 7, Nhà Bè", "price": 300000}, {"pickup": "Long An", "destination": "Đức Hòa, Bến lức", "price": 220000}, {"pickup": "Long An", "destination": "Gò Vấp, Tân Bình", "price": 320000}, {"pickup": "Long An", "destination": "Quận 9, Quận 2, Thủ Đức, Bình Thạnh, Q Phú Nhuận", "price": 370000}, {"pickup": "Long An", "destination": "Tân An, Thủ thừa", "price": 300000}, {"pickup": "Long An", "destination": "Hóc Môn, Quận 12", "price": 250000}, {"pickup": "Long An", "destination": "Củ Chi", "price": 270000}, {"pickup": "Long An", "destination": "Bình Dương, Dĩ An, Thuận An", "price": 370000}, {"pickup": "Long An", "destination": "Thủ dầu Một, Tân uyên, Bến Cát", "price": 400000}, {"pickup": "Long An", "destination": "TP Biên Hòa 1, 2, Long Bình", "price": 420000}, {"pickup": "Long An", "destination": "Trảng Bom, Hố Nai, Vĩnh Cửu, Nhơn Trạch, Long Thành", "price": 470000}, {"pickup": "Long An", "destination": "Trảng Bàng Tây Ninh", "price": 350000}, {"pickup": "Long An", "destination": "Gò Dầu Tây Ninh, Mỹ Tho, Châu Thành Tiền Giang, KCN Bầu Bàng BD", "price": 470000}, {"pickup": "Long An", "destination": "Long Khánh Đồng Nai, Cái Bè Tiền Giang", "price": 520000}, {"pickup": "Long An", "destination": "Đồng Xoài Bình Phước, Chơn Thành-Bình Phước", "price": 720000}, {"pickup": "Long An", "destination": "Dầu Giây ĐN, Cẩn Mỹ ĐN, Xuân Lộc ĐN", "price": 720000}, {"pickup": "Long An", "destination": "Định Quán ĐN, Tân Phú ĐN, Bà Rịa Vũng Tàu, Cao Lãnh Đồng Tháp", "price": 820000}]'::jsonb,
  '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
  '[{"from_price": 19250, "to_price": 21999, "factor": 1}, {"from_price": 22000, "to_price": 25000, "factor": 1.08}, {"from_price": 26000, "to_price": 30000, "factor": 1.12}, {"from_price": 30001, "to_price": 34000, "factor": 1.2}, {"from_price": 34001, "to_price": 38000, "factor": 1.25}, {"from_price": 38001, "to_price": 42000, "factor": 1.3}, {"from_price": 42001, "to_price": 46000, "factor": 1.35}, {"from_price": 46001, "to_price": 50000, "factor": 1.4}]'::jsonb,
  date '2026-03-01',
  'Báo giá Trần Đại Nghĩa 01/03/2026 (sheet BAO GIA KHO LA). Đơn giá/tấn chưa VAT, chưa hỗ trợ dầu; đã gồm bốc xếp hai đầu; đơn hàng dưới 4 tấn tính 4 tấn.',
  'BẢNG CƯỚC VẬN CHUYỂN XE TẢI.xlsx'
where not exists (select 1 from public.truck_rate_cards where name = 'BẢNG GIÁ VẬN CHUYỂN KHO VAP');

select code, name, card_kind, jsonb_array_length(zone_rates) as so_dong from public.truck_rate_cards order by code;

