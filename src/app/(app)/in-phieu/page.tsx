import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/entities/record";
import { loadTableView } from "@/lib/entities/server";
import { PageHeader } from "@/components/layout/page-header";
import { todayVN } from "@/lib/format";
import { blankForm, type PaymentFormData } from "@/lib/payment-request-form";
import { PaymentFormEditor, type SavedForm } from "./payment-form-editor";

export const metadata: Metadata = { title: "Đề nghị thanh toán, tạm ứng" };

const COLS_BASE =
  "id, code, form_type, form_date, recipient, requester_name, department, content, amount, advance_amount, due_date, payment_method, bank_account_no, bank_name, account_holder, attachment_count, items, overhead_ids, invoice_ids, notes, created_at";
// Cột trạng thái thanh toán (SQL 9063). Chưa chạy SQL thì trang vẫn mở được, chỉ chưa có trạng thái.
const COLS = `${COLS_BASE}, payment_status, paid_date, paid_note`;

type Raw = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

function toForm(r: Raw): PaymentFormData {
  return {
    id: s(r.id),
    code: s(r.code),
    form_type: r.form_type === "advance" ? "advance" : "payment",
    form_date: s(r.form_date),
    recipient: s(r.recipient),
    requester_name: s(r.requester_name),
    department: s(r.department),
    content: s(r.content),
    amount: Number(r.amount ?? 0),
    advance_amount: Number(r.advance_amount ?? 0),
    due_date: s(r.due_date),
    payment_method: r.payment_method === "transfer" ? "transfer" : "cash",
    bank_account_no: s(r.bank_account_no),
    bank_name: s(r.bank_name),
    account_holder: s(r.account_holder),
    attachment_count: r.attachment_count === null || r.attachment_count === undefined ? null : Number(r.attachment_count),
    items: Array.isArray(r.items)
      ? (r.items as Raw[]).map((i) => ({ content: s(i.content), invoice_no: s(i.invoice_no), invoice_date: s(i.invoice_date), amount: Number(i.amount ?? 0) }))
      : [],
    overhead_ids: Array.isArray(r.overhead_ids) ? (r.overhead_ids as string[]) : [],
    invoice_ids: Array.isArray(r.invoice_ids) ? (r.invoice_ids as string[]) : [],
    notes: s(r.notes),
  };
}

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requirePagePermission("overhead.view", "overhead.create");
  const sp = await searchParams;
  const supabase = await createClient();
  const id = typeof sp.id === "string" && isUuid(sp.id) ? sp.id : null;
  const load = (cols: string) =>
    Promise.all([
      supabase.from("payment_request_forms").select(cols).order("form_date", { ascending: false }).order("created_at", { ascending: false }).limit(300),
      id ? supabase.from("payment_request_forms").select(cols).eq("id", id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    ]);
  const [first, view] = await Promise.all([load(COLS), loadTableView(supabase, "payment_request_forms", me.id)]);
  const missingCols = first[0].error?.code === "42703" || first[0].error?.code === "PGRST204";
  const [list, one] = missingCols ? await load(COLS_BASE) : first;
  if (list.error) throw list.error;
  if (one.error) throw one.error;
  const type = sp.loai === "advance" ? "advance" : "payment";
  const initial = one.data ? toForm(one.data as unknown as Raw) : { ...blankForm(type, todayVN()), requester_name: me.fullName ?? "" };
  const saved: SavedForm[] = ((list.data ?? []) as unknown as Raw[]).map((r) => ({
    id: s(r.id),
    code: s(r.code),
    form_type: r.form_type === "advance" ? "advance" : "payment",
    form_date: s(r.form_date),
    requester_name: s(r.requester_name),
    content: s(r.content),
    amount: Number(r.amount ?? 0),
    payment_method: r.payment_method === "transfer" ? "transfer" : "cash",
    payment_status: r.payment_status === "paid" ? "paid" : "unpaid",
    paid_date: s(r.paid_date),
    paid_note: s(r.paid_note),
  }));
  const oneRaw = one.data as unknown as Raw | null;
  const paid = oneRaw
    ? { status: oneRaw.payment_status === "paid" ? ("paid" as const) : ("unpaid" as const), date: s(oneRaw.paid_date), note: s(oneRaw.paid_note) }
    : null;
  return (
    <>
      <PageHeader
        title="Đề nghị thanh toán, tạm ứng"
        description="Lập và in Giấy đề nghị thanh toán (mẫu 05-TT) và Giấy đề nghị tạm ứng (mẫu 03-TT) trên khổ A4 có logo GHA. Số tiền tự đọc thành chữ; lấy được các khoản từ hóa đơn mua vào (Sổ hóa đơn) hoặc Chi phí ngoài chuyến. Phiếu đã lưu in lại được bất cứ lúc nào. Sau khi chi tiền, bấm Xác nhận đã thanh toán (chọn ngày thanh toán) để danh sách phiếu biết phiếu nào đã chi."
      />
      <PaymentFormEditor
        key={initial.id ?? `new-${type}`}
        initial={initial}
        saved={saved}
        paid={paid}
        view={view}
        can={{
          create: me.permissions.has("overhead.create"),
          update: me.permissions.has("overhead.update") || me.permissions.has("overhead.create"),
          delete: me.permissions.has("overhead.delete"),
          markPaid: me.permissions.has("overhead.update"),
          pickOverhead: me.permissions.has("overhead.view"),
        }}
      />
    </>
  );
}
