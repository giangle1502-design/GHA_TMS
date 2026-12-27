"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { saveLiftFee } from "../actions";
import { Err, MoneyInput, bigBtn } from "../expense-forms";

/** Phí nâng cont của chuyến chạy xe 3PL (9066); phí hạ và cược cont nhập ở thẻ Trả rỗng & cược cont */
export function LiftFeeCard({ shipmentId, code, amount, invoice, locked }: { shipmentId: string; code: string; amount: number | string | null; invoice: string | null; locked: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState<number | null>(Number(amount ?? 0) || null);
  const [ref, setRef] = useState(invoice ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit() {
    start(async () => {
      setError(null);
      if (!value) return setError("Nhập số tiền phí nâng.");
      const r = await saveLiftFee({ shipmentId, amount: value, ref: ref.trim() || null });
      if (!r.ok) return setError(r.error);
      router.refresh();
    });
  }

  return (
    <div data-lift-fee={code} className="mt-3 space-y-3 rounded-xl border p-3 text-sm">
      <div className="font-semibold">Phí nâng cont</div>
      <fieldset disabled={locked || pending} className="space-y-3">
        <div>
          <label htmlFor={`lift-a-${shipmentId}`} className="mb-1 block font-medium">Số tiền phí nâng</label>
          <MoneyInput id={`lift-a-${shipmentId}`} value={value} onChange={setValue} placeholder="Ví dụ 1,300,000" />
        </div>
        <div>
          <label htmlFor={`lift-r-${shipmentId}`} className="mb-1 block font-medium">Số hóa đơn nâng</label>
          <Input id={`lift-r-${shipmentId}`} className="h-14 text-lg" value={ref} maxLength={100} onChange={(e) => setRef(e.target.value)} />
        </div>
        <Err error={error} />
        {locked ? (
          <p className="text-xs text-muted-foreground">Đã khóa (đã lập công nợ). Cần sửa vui lòng gọi điều phối.</p>
        ) : (
          <button type="button" onClick={submit} className={`${bigBtn} bg-primary text-primary-foreground`}>
            {pending ? "Đang lưu…" : "Lưu phí nâng"}
          </button>
        )}
      </fieldset>
    </div>
  );
}
