import { describe, expect, it } from "vitest";
import { mirrorPassThrough } from "@/lib/finance/pass-mirror";

const line = (feeTypeId: string, amount: number, kind = "pass_through") => ({ kind, feeTypeId, description: feeTypeId, amount });
const fee = (fee_type_id: string, amount: number) => ({ fee_type_id, amount });

describe("mirrorPassThrough", () => {
  const saved = [line("nang", 650), line("ha", 400)];
  const before = [fee("nang", 650), fee("ha", 400)];
  it("không đổi phí thu khách thì giữ nguyên", () => expect(mirrorPassThrough(saved, saved, before, before)).toEqual(saved));
  it("dòng 3PL không sửa đi theo phí thu khách mới", () =>
    expect(mirrorPassThrough(saved, saved, before, [fee("nang", 700), fee("ha", 400)])).toEqual([line("nang", 700), line("ha", 400)]));
  it("dòng 3PL vừa sửa tay thì giữ số người dùng gõ", () =>
    expect(mirrorPassThrough([line("nang", 680)], saved, before, [fee("nang", 700)])).toEqual([line("nang", 680)]));
  it("xóa phí thu khách thì bỏ dòng 3PL cùng số tiền", () =>
    expect(mirrorPassThrough(saved, saved, before, [fee("ha", 400)])).toEqual([line("ha", 400)]));
  it("đổi loại phí thì dòng 3PL đổi theo", () =>
    expect(mirrorPassThrough(saved, saved, before, [fee("cuoc", 650), fee("ha", 400)], (x) => x)).toEqual([line("cuoc", 650), line("ha", 400)]));
  it("không đụng cước", () => expect(mirrorPassThrough([line("nang", 650, "freight")], saved, before, [])).toEqual([line("nang", 650, "freight")]));
});
