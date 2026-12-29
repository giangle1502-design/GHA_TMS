"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Label } from "@/components/ui/input";
import { deliveryPlaceOf } from "@/lib/entities/delivery-code-actions";
import { DELIVERY_PREFER, ReferenceSelect } from "./reference-select";

type Info = { id: string; base: string; code: string | null; codes: number };

/**
 * Ô Điểm giao + ô Mã giao hàng (GHA 9072). Điểm giao chọn Địa điểm (VD TOPSAIL), ô mã chỉ hiện các mã của địa điểm đó.
 * Chọn mã thì chuyến gắn với mã: địa chỉ, thông tin xuất hóa đơn, map lấy của mã. Địa điểm không có mã thì dùng như cũ.
 */
export function DeliveryPointFields({
  idPrefix,
  customerId,
  value,
  initialLabel,
  onChange,
  label,
  codeClassName,
  className,
}: {
  idPrefix: string;
  customerId: string;
  value: string;
  initialLabel?: string;
  onChange: (id: string, label: string) => void;
  /** Nhãn ô Điểm giao */
  label: ReactNode;
  codeClassName?: string;
  className?: string;
}) {
  const [info, setInfo] = useState<Info | null>(null);
  // Sửa ngay trong một ô thì ô kia đọc lại
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!value) return;
    let alive = true;
    deliveryPlaceOf(value).then((r) => {
      if (alive && r.ok && r.data) setInfo({ id: value, ...r.data });
    });
    return () => {
      alive = false;
    };
  }, [value, nonce]);

  const cur = value && info?.id === value ? info : null;
  const base = cur?.base ?? value;
  const missing = Boolean(cur && !cur.code && cur.codes > 0);

  function onCode(id: string, l: string) {
    // Bỏ chọn mã: quay về Địa điểm
    if (!id) {
      setNonce((n) => n + 1);
      if (value !== base) onChange(base, "");
      return;
    }
    if (id === value) return setNonce((n) => n + 1);
    // Mã vừa chọn thuộc địa điểm đang chọn; máy chủ xác nhận lại ngay sau đó
    setInfo({ id, base, code: l, codes: Math.max(1, cur?.codes ?? 1) });
    onChange(id, l);
  }

  return (
    <>
      <div className={className}>
        {label}
        <ReferenceSelect
          id={idPrefix}
          refKey="locations"
          value={base}
          initialLabel={initialLabel}
          onChange={(id, l) => {
            if (id && id === base) return setNonce((n) => n + 1);
            onChange(id, l);
          }}
          prefer={customerId ? { ...DELIVERY_PREFER, value: customerId } : undefined}
          quickDefaults={customerId ? { customer_id: customerId } : undefined}
        />
      </div>
      <div className={codeClassName}>
        <Label htmlFor={`${idPrefix}-code`}>Mã giao hàng{cur && !cur.codes ? " (nếu có)" : ""}</Label>
        <ReferenceSelect
          key={`${base}-${nonce}`}
          id={`${idPrefix}-code`}
          refKey="delivery_codes"
          value={cur?.code ? value : ""}
          onChange={onCode}
          disabled={!value}
          invalid={missing}
          placeholder={!value ? "Chọn điểm giao trước" : cur && !cur.codes ? "Điểm này chưa có mã, bấm + để thêm" : "Chọn mã giao hàng"}
          where={{ parent_location_id: base }}
          quickDefaults={{ parent_location_id: base }}
        />
        {missing ? <p className="text-xs text-destructive">Điểm này có {cur!.codes} mã giao hàng, chưa chọn mã thì lấy địa chỉ của địa điểm.</p> : null}
      </div>
    </>
  );
}
