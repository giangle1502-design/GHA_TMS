"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Label } from "@/components/ui/input";
import { deliveryCodeOf } from "@/lib/entities/delivery-code-actions";
import { DELIVERY_PREFER, ReferenceSelect } from "./reference-select";

type Info = { id: string; code: string | null; customerId: string | null };

/**
 * Ô Mã giao hàng + ô Điểm giao (GHA 9070). Hai ô cùng chọn một địa điểm: chọn mã thì ra điểm giao và ngược lại.
 * Mã không bắt buộc; điểm giao chưa có mã thì ô mã để trống.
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
  const [supported, setSupported] = useState(true);
  const [info, setInfo] = useState<Info | null>(null);
  // Sửa điểm ở ô này thì ô kia đọc lại mã, tên mới
  const [nonce, setNonce] = useState(0);
  const [edited, setEdited] = useState(0);

  useEffect(() => {
    let alive = true;
    deliveryCodeOf(value).then((r) => {
      if (!alive || !r.ok || !r.data) return;
      setSupported(r.data.supported);
      setInfo({ id: value, code: r.data.code, customerId: r.data.customerId });
    });
    return () => {
      alive = false;
    };
  }, [value, nonce]);

  const codeValue = value && customerId && info?.id === value && info.code && info.customerId === customerId ? value : "";

  function onCode(id: string, l: string) {
    if (id && id === value) {
      // Vừa sửa điểm đang chọn ngay tại ô mã
      setNonce((n) => n + 1);
      setEdited((n) => n + 1);
      return;
    }
    if (id) return onChange(id, l);
    // Bỏ chọn mã thì bỏ luôn điểm giao; còn vừa xóa mã khỏi danh sách thì điểm giao của đơn vẫn giữ
    deliveryCodeOf(value).then((r) => {
      if (r.ok && r.data && !r.data.code) setNonce((n) => n + 1);
      else onChange("", "");
    });
  }

  return (
    <>
      {supported ? (
        <div className={codeClassName}>
          <Label htmlFor={`${idPrefix}-code`}>Mã giao hàng (nếu có)</Label>
          <ReferenceSelect
            key={`${customerId}-${nonce}`}
            id={`${idPrefix}-code`}
            refKey="delivery_codes"
            value={codeValue}
            onChange={onCode}
            disabled={!customerId}
            placeholder={customerId ? "Chọn hoặc gõ mã" : "Chọn khách hàng trước"}
            where={{ customer_id: customerId }}
            quickDefaults={{ customer_id: customerId }}
          />
        </div>
      ) : null}
      <div className={className}>
        {label}
        <ReferenceSelect
          key={edited}
          id={idPrefix}
          refKey="locations"
          value={value}
          initialLabel={edited ? undefined : initialLabel}
          onChange={(id, l) => {
            if (id && id === value) setNonce((n) => n + 1);
            onChange(id, l);
          }}
          prefer={customerId ? { ...DELIVERY_PREFER, value: customerId } : undefined}
          quickDefaults={customerId ? { customer_id: customerId } : undefined}
        />
      </div>
    </>
  );
}
