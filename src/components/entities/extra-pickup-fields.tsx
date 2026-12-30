"use client";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";
import { ReferenceSelect } from "./reference-select";

/** Tối đa 10 điểm nhận mỗi chuyến (SQL 9073): Điểm nhận chính + 9 điểm tiếp theo */
const MAX_EXTRA = 9;

/** Điểm nhận 2, 3...: xe lấy hàng ở điểm nhận chính rồi chạy tiếp tới các điểm này theo thứ tự, sau đó mới tới điểm giao */
export function ExtraPickupFields({ idPrefix, value, onChange, disabled }: { idPrefix: string; value: string[]; onChange: (ids: string[]) => void; disabled?: boolean }) {
  return (
    <div className="space-y-1.5" data-extra-pickups>
      {value.map((v, i) => (
        <div key={i} className="space-y-1">
          <Label htmlFor={`${idPrefix}-${i + 2}`}>Điểm nhận {i + 2}</Label>
          <div className="flex items-start gap-1">
            <div className="min-w-0 flex-1">
              <ReferenceSelect id={`${idPrefix}-${i + 2}`} refKey="locations" value={v} disabled={disabled} onChange={(id) => onChange(value.map((x, j) => (j === i ? id : x)))} />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="shrink-0 text-destructive"
              disabled={disabled}
              title={`Bỏ điểm nhận ${i + 2}`}
              aria-label={`Bỏ điểm nhận ${i + 2}`}
              onClick={() => onChange(value.filter((_, j) => j !== i))}
            >
              <Trash2 />
            </Button>
          </div>
        </div>
      ))}
      {value.length < MAX_EXTRA ? (
        <Button type="button" variant="outline" size="sm" className="h-7" disabled={disabled} title="Xe lấy hàng thêm ở điểm khác trước khi giao" onClick={() => onChange([...value, ""])}>
          <Plus /> Thêm điểm nhận
        </Button>
      ) : null}
    </div>
  );
}
