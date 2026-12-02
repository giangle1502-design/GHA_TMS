-- =============================================================================
-- GHA 9048: NHẬP SỐ HÓA ĐƠN TRÊN BẢNG "NHẬP DOANH THU VÀ CHI PHÍ" (02/12/2026)
--   LE 02/12/2026: các ô số hóa đơn ở Nhập doanh thu và chi phí phải gõ được trên web.
--   set_rc_ref(chuyến, loại, khóa, số HĐ) CHỈ đổi số hóa đơn (không đổi tiền), nên sửa được
--   cả khi chuyến đã lập công nợ phải thu:
--     * 'fee'    : số HĐ của phí thu khách loại p_key (shipment_fees.ref_no, đúng 1 dòng)
--     * 'c3pass' : số HĐ khoản chi hộ nhà xe 3PL trả thay (shipment_carrier_costs.ref_no, đúng 1 dòng, không gồm bốc xếp)
--     * 'c3inv'  : số HĐ nhà xe 3PL xuất cho GHA (payables.invoice_no của công nợ nhà xe)
--   Chỉ thêm hàm, không xóa, không sửa dữ liệu. Chạy lại nhiều lần không sao.
--   Chưa chạy tệp này: số HĐ phí vẫn nhập được trên bảng khi chuyến chưa lập công nợ;
--   số HĐ nhà xe 3PL / chi hộ 3PL báo "Cần chạy SQL 9048".
-- =============================================================================

create or replace function public.set_rc_ref(p_shipment_id uuid, p_kind text, p_key uuid, p_ref text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.shipments;
  v_ref text := nullif(trim(coalesce(p_ref, '')), '');
  n int;
begin
  if not (private.has_perm('dispatch.update') or private.has_perm('shipments.update') or private.has_perm('receivables.create')) then
    raise exception 'Bạn không có quyền nhập số hóa đơn của chuyến' using errcode = '42501';
  end if;
  if length(v_ref) > 100 then
    raise exception 'Số hóa đơn tối đa 100 ký tự' using errcode = '22023';
  end if;
  select * into s from public.shipments where id = p_shipment_id;
  if s.id is null then
    raise exception 'Không tìm thấy chuyến' using errcode = '22023';
  end if;
  if s.status = 'cancelled' then
    raise exception 'Chuyến đã hủy' using errcode = '22023';
  end if;

  if p_kind = 'fee' then
    select count(*) into n from public.shipment_fees where shipment_id = s.id and fee_type_id = p_key;
    if n = 0 then
      raise exception 'Chuyến chưa có phí này: nhập số tiền phí trước' using errcode = '22023';
    elsif n > 1 then
      raise exception 'Có nhiều dòng cùng loại phí: sửa số hóa đơn ở khung Nhập cước' using errcode = '22023';
    end if;
    update public.shipment_fees set ref_no = v_ref where shipment_id = s.id and fee_type_id = p_key;
    return 1;
  end if;

  if not private.has_perm('carriers.view') then
    raise exception 'Bạn không có quyền nhập số hóa đơn 3PL' using errcode = '42501';
  end if;

  if p_kind = 'c3pass' then
    select count(*) into n
    from public.shipment_carrier_costs c
    left join public.fee_types t on t.id = c.fee_type_id
    where c.shipment_id = s.id and c.cost_kind = 'pass_through' and not coalesce(t.is_loading, false);
    if n = 0 then
      raise exception 'Chuyến chưa có chi hộ trả 3PL: nhập số tiền trước' using errcode = '22023';
    elsif n > 1 then
      raise exception 'Có nhiều dòng chi hộ 3PL: sửa số hóa đơn ở khung Chi phí 3PL' using errcode = '22023';
    end if;
    update public.shipment_carrier_costs c set ref_no = v_ref
    where c.shipment_id = s.id and c.cost_kind = 'pass_through'
      and not exists (select 1 from public.fee_types t where t.id = c.fee_type_id and coalesce(t.is_loading, false));
    return 1;
  end if;

  if p_kind = 'c3inv' then
    update public.payables set invoice_no = v_ref, updated_at = now()
    where shipment_id = s.id and kind = 'carrier' and status <> 'cancelled';
    get diagnostics n = row_count;
    if n = 0 then
      raise exception 'Chuyến chưa có công nợ nhà xe 3PL: nhập Cước trả 3PL trước' using errcode = '22023';
    end if;
    return n;
  end if;

  raise exception 'Loại số hóa đơn không hợp lệ' using errcode = '22023';
end;
$$;

revoke all on function public.set_rc_ref(uuid, text, uuid, text) from public, anon;
grant execute on function public.set_rc_ref(uuid, text, uuid, text) to authenticated;

notify pgrst, 'reload schema';
