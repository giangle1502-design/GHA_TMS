"use client";
import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { Loader2, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ENTITIES } from "@/lib/entities/definitions";
import { archiveRecord, deleteRecord, loadRecordForEdit, type RefOption } from "@/lib/entities/actions";
import type { CustomFieldRow } from "@/lib/entities/types";
import type { EntityAccess } from "@/lib/entities/access";
import type { RefLabels } from "@/lib/entities/server";
import { EntityFormDialog } from "./entity-form-dialog";

type Meta = { customRows: CustomFieldRow[]; access: EntityAccess } | null;

/**
 * Nút Sửa / Xóa cạnh từng mục trong ô chọn (quy tắc của LE: mục tạo sai thì sửa, xóa ngay tại chỗ,
 * không phải vào danh mục). Xóa luôn hỏi lại; mục đã được chuyến/đơn dùng thì không xóa được,
 * khi đó cho "Ngừng sử dụng" để ẩn khỏi danh sách chọn mà vẫn giữ lịch sử.
 */
export function useRefItemActions({
  refKey,
  meta,
  beforeOpen,
  onEdited,
  onRemoved,
}: {
  refKey: string;
  meta: Meta;
  /** Đóng danh sách chọn trước khi mở hộp thoại */
  beforeOpen?: () => void;
  onEdited: (id: string, label: string) => void;
  onRemoved: (id: string) => void;
}) {
  const entity = ENTITIES[refKey];
  const usable = Boolean(entity && !entity.parentKey && !entity.readOnlyRows && !entity.singleton && !entity.createAction);
  const canEdit = usable && Boolean(meta?.access.update);
  // Danh mục chỉ xóa mã (clearOnDelete): không có bước Ngừng sử dụng, quyền xóa = quyền sửa
  const clear = entity?.clearOnDelete;
  const canArchive = usable && (!clear || Boolean(clear.unless)) && Boolean(meta?.access.update && entity?.activeFilter);
  const canDelete = usable && Boolean(clear ? meta?.access.update : meta?.access.delete);
  const [loadingId, setLoadingId] = useState("");
  const [edit, setEdit] = useState<{ record: Record<string, unknown>; refLabels: RefLabels } | null>(null);
  const [del, setDel] = useState<{ o: RefOption; blocked: string } | null>(null);
  const [pending, start] = useTransition();

  function openEdit(o: RefOption) {
    setLoadingId(o.value);
    loadRecordForEdit(refKey, o.value).then((r) => {
      setLoadingId("");
      if (!r.ok) return toast.error(r.error);
      if (!r.data) return;
      beforeOpen?.();
      setEdit(r.data);
    });
  }

  function doDelete() {
    if (!del) return;
    const id = del.o.value;
    start(async () => {
      const r = await deleteRecord(refKey, id);
      if (r.ok) {
        toast.success(`Đã xóa “${del.o.label}”.`);
        setDel(null);
        onRemoved(id);
      } else if (canArchive) {
        setDel({ ...del, blocked: r.error });
      } else {
        toast.error(r.error);
      }
    });
  }

  function doArchive() {
    if (!del) return;
    const id = del.o.value;
    start(async () => {
      const r = await archiveRecord(refKey, id);
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.message ?? "Đã ngừng sử dụng.");
      setDel(null);
      onRemoved(id);
    });
  }

  /** Hai nút nhỏ đặt cạnh một mục trong danh sách */
  function itemButtons(o: RefOption): ReactNode {
    if (!canEdit && !canDelete && !canArchive) return null;
    const btn = "flex size-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground";
    return (
      <span className="flex shrink-0 items-center opacity-40 group-hover/opt:opacity-100 focus-within:opacity-100">
        {canEdit ? (
          <button type="button" className={btn} title={`Sửa “${o.label}”`} aria-label={`Sửa ${o.label}`} onClick={() => openEdit(o)}>
            {loadingId === o.value ? <Loader2 className="size-3.5 animate-spin" /> : <Pencil className="size-3.5" />}
          </button>
        ) : null}
        {canDelete || canArchive ? (
          <button
            type="button"
            className={`${btn} hover:text-destructive`}
            title={`Xóa “${o.label}”`}
            aria-label={`Xóa ${o.label}`}
            onClick={() => {
              beforeOpen?.();
              setDel({ o, blocked: canDelete ? "" : "Bạn không có quyền xóa hẳn mục này." });
            }}
          >
            <Trash2 className="size-3.5" />
          </button>
        ) : null}
      </span>
    );
  }

  const dialogs = (
    <>
      {edit && meta ? (
        <EntityFormDialog
          entityKey={refKey}
          customRows={meta.customRows}
          open
          onOpenChange={(o) => !o && setEdit(null)}
          record={edit.record}
          refLabels={edit.refLabels}
          canAddField={meta.access.configureFields}
          onSaved={(res) => {
            setEdit(null);
            onEdited(res.id, res.label);
          }}
        />
      ) : null}
      <Dialog open={Boolean(del)} onOpenChange={(o) => !o && !pending && setDel(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Xóa {entity?.singular ?? "mục"} “{del?.o.label}”?</DialogTitle>
            <DialogDescription>
              {del?.blocked
                ? del.blocked
                : clear
                  ? clear.note
                  : "Chỉ xóa được mục chưa dùng ở chuyến, đơn hàng, tuyến hay bảng giá nào. Không hoàn tác được."}
            </DialogDescription>
          </DialogHeader>
          {del?.blocked && canArchive ? (
            <p className="text-sm">
              Bạn có thể <b>Ngừng sử dụng</b>: mục này không còn hiện trong danh sách chọn, chuyến/đơn cũ vẫn giữ nguyên. Muốn dùng lại thì
              bật lại trong danh mục.
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={() => setDel(null)}>
              Hủy
            </Button>
            {del?.blocked ? (
              canArchive ? (
                <Button disabled={pending} onClick={doArchive}>
                  {pending ? <Loader2 className="size-4 animate-spin" /> : null} Ngừng sử dụng
                </Button>
              ) : null
            ) : (
              <Button variant="destructive" disabled={pending} onClick={doDelete}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />} Xóa
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );

  return { itemButtons, dialogs, canEdit, openEdit };
}
