"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ItemsEditor, itemsPayload, newItem, type ItemLine } from "@/app/(app)/dieu-phoi/tao-don/items-editor";
import { saveShipmentItems } from "@/app/(app)/dieu-phoi/actions";
import { createClient } from "@/lib/supabase/client";
import type { CustomFieldRow, FieldDef } from "@/lib/entities/types";

export type ItemsSetup = { fields: FieldDef[]; layout: string[]; fieldRows: CustomFieldRow[]; canAddField: boolean };

type Saved = { item_code: string | null; item_name: string | null; quantity: number | null; unit: string | null; bag_count: number | null; note: string | null; custom_fields: Record<string, unknown> | null };

/** Nhập số KG cho chuyến chưa có trọng tải, ngay tại danh sách */
export function WeightDialog({ shipmentId, code, reason, setup, onClose }: { shipmentId: string; code: string; reason: string; setup: ItemsSetup; onClose: () => void }) {
  const router = useRouter();
  const [lines, setLines] = useState<ItemLine[] | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  useEffect(() => {
    let alive = true;
    void createClient()
      .from("shipment_items")
      .select("item_code, item_name, quantity, unit, bag_count, note, custom_fields")
      .eq("shipment_id", shipmentId)
      .order("line_no")
      .then((r) => {
        if (!alive) return;
        // Đọc lỗi thì không cho lưu: lưu sẽ ghi đè hàng hóa đang có
        if (r.error) return setError("Không đọc được hàng hóa của chuyến. Đóng khung này rồi mở lại.");
        const list = ((r.data ?? []) as Saved[]).map((it) =>
          newItem({
            item_code: it.item_code ?? "",
            item_name: it.item_name ?? "",
            quantity: it.quantity ? String(it.quantity) : "",
            unit: it.unit ?? "",
            bag_count: it.bag_count === null ? "" : String(it.bag_count),
            note: it.note ?? "",
            custom: it.custom_fields ?? {},
          }),
        );
        setLines(list.length ? list : [newItem({ unit: "KG" })]);
      });
    return () => {
      alive = false;
    };
  }, [shipmentId]);
  const save = () =>
    start(async () => {
      const r = await saveShipmentItems({ shipmentId, items: itemsPayload(lines ?? []) });
      if (!r.ok) return void toast.error(r.error);
      toast.success(`Đã lưu hàng hóa của chuyến ${code}.`);
      onClose();
      router.refresh();
    });
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-w-5xl">
        <DialogHeader>
          <DialogTitle>Nhập trọng tải chuyến {code}</DialogTitle>
          <DialogDescription>Chuyến {reason}. Nhập Số lượng của từng mã hàng (ĐVT KG thì nhập số KG) rồi bấm Lưu.</DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : lines ? (
          <ItemsEditor value={lines} onChange={setLines} {...setup} idPrefix="tt-it-" />
        ) : (
          <p className="text-sm text-muted-foreground">Đang tải hàng hóa…</p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            Đóng
          </Button>
          <Button disabled={pending || !lines} onClick={save}>
            {pending ? <Loader2 className="animate-spin" /> : <Save />} Lưu
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
