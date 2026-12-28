"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRight, Loader2, PackageSearch, Save, Search } from "lucide-react";
import { lookupContainerOrders, saveContainerOrder, type OrderLookupLine, type OrderMatch, type OrderMatchWhy } from "@/app/(app)/dieu-phoi/container-order-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label, Textarea } from "@/components/ui/input";
import { isValidContainerNo } from "@/lib/container-no";
import { ocrContainerOrder, pastedImage } from "@/lib/ocr-container-order";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const WHY: Record<OrderMatchWhy, { label: string; variant: "success" | "info" | "warning" }> = {
  code: { label: "Đúng mã chuyến", variant: "success" },
  cont: { label: "Trùng số cont", variant: "success" },
  order: { label: "Trùng lệnh", variant: "info" },
  near: { label: "Số cont gần giống", variant: "warning" },
};

const changes = (l: OrderLookupLine, m: OrderMatch) => ({
  order: Boolean(l.order) && l.order !== m.orderNo,
  cont: Boolean(l.cont) && l.cont !== m.containerNo,
});

/** Tự chọn khi chỉ có một chuyến khớp chắc chắn; số cont gần giống thì để người dùng tự chọn */
const autoPick = (l: OrderLookupLine) => {
  if (l.error || l.matches.length !== 1 || l.matches[0].why === "near") return null;
  const c = changes(l, l.matches[0]);
  return c.order || c.cont ? l.matches[0].id : null;
};

/**
 * Nút "Lệnh lấy cont": dán một hoặc nhiều dòng "mã lệnh + số cont" (kèm mã chuyến nếu có) để tìm chuyến ở mọi ngày,
 * xem mã chuyến, rồi lưu lệnh và sửa số cont cho các chuyến đã chọn. Chỉ tìm thì không cần lưu.
 */
export function ContainerOrderButton() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [lines, setLines] = useState<OrderLookupLine[] | null>(null);
  const [pick, setPick] = useState<Record<number, string | null>>({});
  const [finding, startFind] = useTransition();
  const [reading, startRead] = useTransition();
  const [saving, startSave] = useTransition();
  const router = useRouter();

  const find = (value = text) =>
    startFind(async () => {
      const r = await lookupContainerOrders(value);
      if (!r.ok || !r.data) return void toast.error(r.ok ? "Không tìm được." : r.error);
      setLines(r.data);
      setPick(Object.fromEntries(r.data.map((l, i) => [i, autoPick(l)])));
    });

  /** Dán hình: đọc chữ, thêm vào khung để kiểm tra rồi mới bấm Tìm chuyến */
  const readImage = (file: File) =>
    startRead(async () => {
      try {
        const t = await ocrContainerOrder(file);
        if (!t) return void toast.error("Không đọc được chữ trong hình. Chụp rõ, sát phần lệnh và số cont, hoặc gõ tay.");
        setText((old) => [old.trimEnd(), t].filter(Boolean).join("\n"));
        setLines(null);
        toast.info("Đã đọc hình. So lại với hình rồi bấm Tìm chuyến.");
      } catch {
        toast.error("Không tải được bộ đọc hình. Kiểm tra mạng rồi dán lại, hoặc gõ tay.");
      }
    });

  const chosen = (lines ?? []).flatMap((l, i) => {
    const m = l.matches.find((x) => x.id === pick[i]);
    return m ? [{ l, m }] : [];
  });
  const dup = chosen.find((c, i) => chosen.some((x, j) => j < i && x.m.id === c.m.id));

  const save = () =>
    startSave(async () => {
      if (dup) return void toast.error(`Chuyến ${dup.m.code} đang được chọn ở hai dòng. Bỏ chọn một dòng.`);
      let ok = 0;
      const errors: string[] = [];
      const warns: string[] = [];
      for (const { l, m } of chosen) {
        const r = await saveContainerOrder({ shipmentId: m.id, orderNo: l.order ?? undefined, containerNo: l.cont ?? undefined });
        if (!r.ok || !r.data) errors.push(`${m.code}: ${r.ok ? "chưa lưu được" : r.error}`);
        else {
          ok++;
          if (r.data.sameCont.length) warns.push(`${m.code}: số cont ${r.data.containerNo} còn có ở chuyến ${r.data.sameCont.join(", ")}`);
        }
      }
      if (ok) toast.success(`Đã lưu lệnh cho ${ok} chuyến.`);
      if (warns.length) toast.warning(warns.join("; "), { duration: 9000 });
      if (errors.length) toast.error(errors.join("; "), { duration: 9000 });
      router.refresh();
      find();
    });

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <PackageSearch /> Lệnh lấy cont
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Lệnh lấy cont</DialogTitle>
            <DialogDescription>
              Dán mã lệnh và số cont (chữ hoặc hình chụp), mỗi cont một dòng, có thể kèm mã chuyến. Hệ thống tìm chuyến ở mọi ngày; chọn chuyến rồi bấm Lưu để ghi lệnh và sửa số cont sai.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="lenh-cont">Lệnh, số cont, mã chuyến</Label>
            <Textarea
              id="lenh-cont"
              rows={4}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setLines(null);
              }}
              onPaste={(e) => {
                const image = pastedImage(e.clipboardData);
                if (!image) return;
                e.preventDefault();
                if (!reading) readImage(image);
              }}
              readOnly={reading}
              className="font-mono"
              placeholder={"7D9A21  CXDU2283488\nITC26121896380-002  SEKU5498688"}
            />
            <Button onClick={() => find()} disabled={finding || reading || saving || !text.trim()}>
              {finding || reading ? <Loader2 className="animate-spin" /> : <Search />} {reading ? "Đang đọc hình…" : "Tìm chuyến"}
            </Button>
          </div>
          {lines ? (
            <ul className="space-y-3">
              {lines.map((l, i) => (
                <li key={i} className="rounded-lg border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span>
                      Lệnh: <b className="font-mono">{l.order ?? "–"}</b>
                    </span>
                    <span>
                      Số cont: <b className="font-mono">{l.cont ?? "–"}</b>
                    </span>
                    {l.cont && !isValidContainerNo(l.cont) ? <Badge variant="warning">Số cont sai chữ số kiểm tra</Badge> : null}
                  </div>
                  {l.error ? <p className="mt-1 text-destructive">{l.error}</p> : null}
                  {!l.error && !l.matches.length ? (
                    <p className="mt-1 text-muted-foreground">Không tìm thấy chuyến. Thêm mã chuyến vào cuối dòng này rồi bấm Tìm chuyến để ghi lệnh vào đúng chuyến.</p>
                  ) : null}
                  {l.matches.map((m) => {
                    const c = changes(l, m);
                    const canPick = !l.error && (c.order || c.cont);
                    const on = pick[i] === m.id;
                    return (
                      <div key={m.id} className={cn("mt-2 flex items-start gap-2 rounded-md border px-2 py-1.5", on && "border-primary bg-primary/5")}>
                        <input
                          type="checkbox"
                          className="mt-1 size-4"
                          aria-label={`Lưu lệnh vào chuyến ${m.code}`}
                          checked={on}
                          disabled={!canPick || saving}
                          onChange={(e) => setPick((p) => ({ ...p, [i]: e.target.checked ? m.id : null }))}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link href={`/chuyen-xe/${m.id}`} target="_blank" className="font-medium text-primary hover:underline">
                              {m.code}
                            </Link>
                            <Badge variant={WHY[m.why].variant}>{WHY[m.why].label}</Badge>
                            <span className="text-muted-foreground">
                              {[formatDate(m.pickupAt), m.plate, m.customer].filter(Boolean).join(" · ")}
                            </span>
                          </div>
                          {m.route ? <div className="text-xs text-muted-foreground">{m.route}</div> : null}
                          <div className="mt-0.5 flex flex-wrap gap-x-4 font-mono text-xs">
                            <Change label="Lệnh" from={m.orderNo} to={c.order ? l.order : null} />
                            <Change label="Số cont" from={m.containerNo} to={c.cont ? l.cont : null} />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </li>
              ))}
            </ul>
          ) : null}
          {chosen.length ? (
            <DialogFooter>
              <Button onClick={save} disabled={saving || finding}>
                {saving ? <Loader2 className="animate-spin" /> : <Save />} Lưu {chosen.length} chuyến đã chọn
              </Button>
            </DialogFooter>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Change({ label, from, to }: { label: string; from: string | null; to: string | null }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="font-sans text-muted-foreground">{label}:</span>
      {to && from ? <s className="text-destructive">{from}</s> : to ? null : (from ?? "chưa có")}
      {to && from ? <ArrowRight className="size-3" /> : null}
      {to ? <b className="text-emerald-700 dark:text-emerald-400">{to}</b> : null}
    </span>
  );
}
