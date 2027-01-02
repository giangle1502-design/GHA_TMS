export type PassFee = { fee_type_id: string; amount: number };
type Payload = { kind: string; feeTypeId: string | null; description: string; amount: number };

const sums = (list: PassFee[]) => {
  const m = new Map<string, number>();
  for (const f of list) if (f.fee_type_id && f.amount > 0) m.set(f.fee_type_id, (m.get(f.fee_type_id) ?? 0) + f.amount);
  return m;
};

/**
 * Form sửa đơn lưu phí thu khách trước, CSDL tự đồng bộ chi hộ 3PL cùng loại phí (SQL 9056), rồi mới ghi khoản 3PL của form.
 * Dòng chi hộ 3PL người dùng KHÔNG sửa phải đi theo phí thu khách vừa đổi, nếu không số cũ sẽ ghi ngược lại phí thu khách.
 */
export function mirrorPassThrough<T extends Payload>(lines: T[], saved: Payload[], before: PassFee[], now: PassFee[], nameOf: (id: string) => string = () => ""): T[] {
  const was = sums(before);
  const is = sums(now);
  const added = [...is.keys()].filter((id) => !was.has(id) && !lines.some((l) => l.kind === "pass_through" && l.feeTypeId === id));
  return lines.flatMap((l) => {
    const id = l.feeTypeId;
    if (l.kind !== "pass_through" || !id || was.get(id) === is.get(id)) return [l];
    const same = lines.filter((x) => x.kind === "pass_through" && x.feeTypeId === id);
    const untouched = same.length === 1 && saved.some((x) => x.kind === "pass_through" && x.feeTypeId === id && x.amount === l.amount);
    if (!untouched) return [l];
    const next = is.get(id);
    if (next !== undefined) return [{ ...l, amount: next }];
    // Xóa phí thu khách: đổi sang loại phí mới cùng số tiền, không có thì bỏ dòng 3PL cùng số tiền
    if (was.get(id) !== l.amount) return [l];
    const at = added.findIndex((x) => is.get(x) === l.amount);
    if (at < 0) return [];
    const [to] = added.splice(at, 1);
    return [{ ...l, feeTypeId: to, description: nameOf(to) || l.description }];
  });
}
