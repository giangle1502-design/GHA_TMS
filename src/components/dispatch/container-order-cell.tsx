"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { saveContainerOrder, type ContainerOrderSaved } from "@/app/(app)/dieu-phoi/container-order-actions";
import { isValidContainerNo } from "@/lib/container-no";
import { CONTAINER_ORDER_MAX, parseContainerOrder } from "@/lib/container-order";
import { ocrContainerOrder, pastedImage } from "@/lib/ocr-container-order";
import type { ShipmentListRow } from "@/lib/shipments";

/** Báo kết quả lưu lệnh; cần xem lại (đổi số cont, trùng chuyến khác, sai chữ số kiểm tra) thì cảnh báo */
export function toastContainerOrder(code: string, d: ContainerOrderSaved) {
  const notes = [
    d.replaced ? `số cont đổi từ ${d.replaced} thành ${d.containerNo}` : "",
    d.sameCont.length ? `số cont này đang có ở chuyến ${d.sameCont.join(", ")}, xem lại có dán nhầm dòng không` : "",
    d.containerNo && /^[A-Z]{4}\d{7}$/.test(d.containerNo) && !isValidContainerNo(d.containerNo) ? `số cont ${d.containerNo} sai chữ số kiểm tra` : "",
  ].filter(Boolean);
  const text = `${code}: ${d.orderNo ? `đã lưu lệnh ${d.orderNo}` : "đã lưu"}${notes.length ? `; ${notes.join("; ")}` : ""}.`;
  if (notes.length) toast.warning(text, { duration: 9000 });
  else toast.success(text);
}

/**
 * Ô "Lệnh lấy cont": dán "mã lệnh + số cont" (chép từ lệnh, EIR) là lưu ngay mã lệnh, số cont của chuyến khác thì sửa theo.
 * Dán hình chụp: đọc chữ điền vào ô để kiểm tra rồi Enter mới lưu (mã lệnh đọc từ hình có thể nhầm ký tự).
 * Gõ tay thì Enter hoặc bấm ra ngoài để lưu, Esc để bỏ, để trống = xóa lệnh (không xóa số cont).
 */
export function ContainerOrderCell({ r, editable }: { r: ShipmentListRow; editable: boolean }) {
  // Giá trị vừa lưu: hiện ngay, không chờ tải lại trang
  const [saved, setSaved] = useState<{ base: string | null | undefined; value: string | null } | null>(null);
  const value = saved && saved.base === r.container_order_no ? saved.value : (r.container_order_no ?? null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  // Dán xong lưu ngay, ô đóng lại phát sinh onBlur: không lưu lần hai
  const done = useRef(false);
  const [reading, setReading] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();

  if (!editable || r.status === "cancelled")
    return (
      <div className="truncate font-mono" title={value ?? undefined}>
        {value}
      </div>
    );

  async function readImage(file: File) {
    setReading(true);
    try {
      const t = await ocrContainerOrder(file);
      if (done.current) return;
      if (!t) return void toast.error("Không đọc được chữ trong hình. Chụp rõ, sát phần lệnh và số cont, hoặc gõ tay.");
      const p = parseContainerOrder(t);
      if (p.conts.length > 1) return void toast.error("Hình có nhiều số cont. Mỗi ô chỉ dán lệnh của một chuyến; nhiều lệnh thì dùng nút Lệnh lấy cont ở đầu trang.");
      setText(t.replace(/\s+/g, " "));
      if (p.conts.length && isValidContainerNo(p.conts[0])) toast.info("Đã đọc hình. So lại mã lệnh với hình rồi bấm Enter để lưu.");
      else toast.warning("Đã đọc hình nhưng chưa chắc số cont. Sửa lại cho đúng rồi bấm Enter để lưu.");
    } catch {
      toast.error("Không tải được bộ đọc hình. Kiểm tra mạng rồi dán lại, hoặc gõ tay.");
    } finally {
      setReading(false);
    }
  }

  function save(raw: string) {
    if (done.current || reading) return;
    const p = parseContainerOrder(raw);
    if (p.conts.length > 1) return void toast.error("Đoạn dán có nhiều số cont. Mỗi ô chỉ dán lệnh của một chuyến; nhiều lệnh thì dùng nút Lệnh lấy cont ở đầu trang.");
    if ((p.order?.length ?? 0) > CONTAINER_ORDER_MAX) return void toast.error(`Mã lệnh tối đa ${CONTAINER_ORDER_MAX} ký tự.`);
    done.current = true;
    setEditing(false);
    const cont = p.conts[0];
    if (!cont && p.order === value) return;
    start(async () => {
      // Chỉ dán số cont: sửa số cont, giữ lệnh đang có
      const res = await saveContainerOrder({ shipmentId: r.id, orderNo: cont && !p.order ? undefined : p.order, containerNo: cont });
      if (!res.ok || !res.data) return void toast.error(res.ok ? "Chưa lưu được lệnh." : res.error);
      setSaved({ base: r.container_order_no, value: res.data.orderNo });
      toastContainerOrder(r.shipment_code, res.data);
      router.refresh();
    });
  }

  if (editing) {
    return (
      <input
        autoFocus
        aria-label={`Lệnh lấy cont chuyến ${r.shipment_code}`}
        value={reading ? "Đang đọc hình…" : text}
        readOnly={reading}
        onChange={(e) => setText(e.target.value.toUpperCase())}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => save(text)}
        onPaste={(e) => {
          const image = pastedImage(e.clipboardData);
          if (image) {
            e.preventDefault();
            if (!reading) void readImage(image);
            return;
          }
          // Ô nhập một dòng tự bỏ dấu xuống dòng làm dính "mã lệnh" với "số cont": tự đọc đoạn dán
          const clip = e.clipboardData.getData("text");
          if (!parseContainerOrder(clip).conts.length && !/[\r\n\t]/.test(clip.trim())) return;
          e.preventDefault();
          setText(clip.trim().replace(/\s+/g, " ").toUpperCase());
          if (parseContainerOrder(clip).conts.length) save(clip);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            save(text);
          }
          if (e.key === "Escape") {
            done.current = true;
            setEditing(false);
          }
        }}
        className="h-7 w-full min-w-0 rounded border border-ring bg-background px-1.5 font-mono text-sm outline-none"
        placeholder="Dán chữ hoặc hình"
      />
    );
  }
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        done.current = false;
        setText(value ?? "");
        setEditing(true);
      }}
      title={`${value ? `${value}. ` : ""}Bấm rồi dán mã lệnh kèm số cont (chữ hoặc hình chụp): lưu lệnh và sửa số cont chuyến ${r.shipment_code} nếu sai`}
      className="flex h-7 w-full min-w-0 items-center rounded border border-dashed border-transparent px-1 text-left hover:border-muted-foreground/50 hover:bg-background"
    >
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : value ? <span className="truncate font-mono">{value}</span> : <span className="text-xs text-muted-foreground">Dán lệnh</span>}
    </button>
  );
}
