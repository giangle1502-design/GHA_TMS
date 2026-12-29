"use client";
import { useState } from "react";
import { ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { STATEMENT_MAX_CUSTOMERS } from "@/lib/freight-statement";
import { norm } from "@/components/ui/search-select";

type Customer = { id: string; code: string; name: string };

/** Ô lọc Khách hàng chọn nhiều: tích các khách cùng chủ rồi bấm Xem bảng kê; bấm vào tên = chỉ xem khách đó */
export function CustomerMultiSelect({ customers, value, onApply }: { customers: Customer[]; value: string[]; onApply: (ids: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>(value);
  const [q, setQ] = useState("");
  const picked = customers.filter((c) => value.includes(c.id));
  const term = norm(q);
  const shown = term ? customers.filter((c) => norm(`${c.code} ${c.name}`).includes(term)) : customers;
  const shownIds = shown.map((c) => c.id);
  const allOn = shown.length > 0 && shownIds.every((id) => draft.includes(id));
  const label = picked.length === 0 ? "— Chọn khách hàng —" : picked.length === 1 ? `${picked[0].code} – ${picked[0].name}` : `${picked.length} khách: ${picked.map((c) => c.code).join(", ")}`;

  const apply = (ids: string[]) => {
    setOpen(false);
    // Giữ thứ tự như danh sách để cùng một nhóm khách luôn ra cùng một đường dẫn
    const next = customers.filter((c) => ids.includes(c.id)).map((c) => c.id);
    if (next.join(",") !== value.join(",")) onApply(next);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setDraft(value);
          setQ("");
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Khách hàng"
          title={picked.map((c) => `${c.code} – ${c.name}`).join("\n") || undefined}
          className="flex min-h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-card px-3 py-1 text-left text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="break-words">{label}</span>
          <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[max(var(--radix-popover-trigger-width),18rem)] max-w-[calc(100vw-2rem)]">
        {customers.length > 8 ? <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm mã hoặc tên khách hàng…" className="mb-2" /> : null}
        <label className="flex cursor-pointer items-center gap-2 border-b px-2 pb-2 font-medium">
          <input type="checkbox" checked={allOn} onChange={() => setDraft(allOn ? draft.filter((id) => !shownIds.includes(id)) : [...new Set([...draft, ...shownIds])])} />
          Chọn tất cả
        </label>
        <div className="max-h-72 overflow-y-auto py-1">
          {shown.map((c) => (
            <div key={c.id} className="flex items-center gap-2 rounded px-2 hover:bg-accent">
              <label className="flex flex-1 cursor-pointer items-center gap-2 py-1.5">
                <input type="checkbox" checked={draft.includes(c.id)} onChange={() => setDraft((d) => (d.includes(c.id) ? d.filter((x) => x !== c.id) : [...d, c.id]))} />
                <span className="break-words">
                  {c.code} – {c.name}
                </span>
              </label>
              <button type="button" className="shrink-0 text-xs text-primary hover:underline" title="Chỉ xem khách hàng này" onClick={() => apply([c.id])}>
                Chỉ khách này
              </button>
            </div>
          ))}
          {!shown.length ? <p className="px-2 py-3 text-center text-muted-foreground">Không tìm thấy khách hàng.</p> : null}
        </div>
        <div className="flex items-center justify-between gap-2 border-t pt-2">
          <span className={draft.length > STATEMENT_MAX_CUSTOMERS ? "text-destructive" : "text-muted-foreground"}>
            Đã chọn {draft.length}
            {draft.length > STATEMENT_MAX_CUSTOMERS ? ` (tối đa ${STATEMENT_MAX_CUSTOMERS})` : ""}
          </span>
          <div className="flex gap-1">
            <Button variant="ghost" size="sm" onClick={() => setDraft([])} disabled={!draft.length}>
              Bỏ chọn
            </Button>
            <Button size="sm" onClick={() => apply(draft)} disabled={draft.length > STATEMENT_MAX_CUSTOMERS}>
              Xem bảng kê
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
