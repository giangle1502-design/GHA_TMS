// Lệnh lấy cont (shipments.container_order_no, SQL 9069): tách "mã lệnh + số cont" người dùng dán vào một ô.
// Dùng chung cho máy chủ và trình duyệt nên KHÔNG đặt "use client" / "server-only" ở đây.
import { isValidContainerNo } from "@/lib/container-no";

export const CONTAINER_ORDER_MAX = 60;

/** Số cont ISO: 3 chữ + U/J/Z + 7 số; cho phép cách, gạch trước chữ số cuối (SEKU 549868-8) */
const CONT = /(?<![A-Z0-9])([A-Z]{3}[UJZ])[\s\-.]?(\d{6})[\s\-./]?(\d)(?![A-Z0-9])/g;
/** Nhãn hay dính theo khi chép: "Lệnh:", "Số cont" */
const LABEL = /(^|\s)(?:(?:SỐ|SO|MÃ|MA)\s+)?(?:LỆNH|LENH|CONTAINER|CONT)(?:\s*[:#]\s*|(?=\s|$))/g;

export type ParsedContainerOrder = {
  /** Mã lệnh, null khi chỉ dán số cont */
  order: string | null;
  /** Các số cont khác nhau trong đoạn dán (một ô chỉ nhận một) */
  conts: string[];
};

export function cleanContainerOrder(v: string): string {
  return v
    .normalize("NFC")
    .toUpperCase()
    .replace(/[\s|;,]+/g, " ")
    .replace(/^[\s:/\-.]+|[\s:/\-.]+$/g, "");
}

/** "7D9A21<tab>CXDU2283488" -> lệnh 7D9A21, cont CXDU2283488. Thứ tự hai phần không quan trọng. */
export function parseContainerOrder(text: string): ParsedContainerOrder {
  const conts: string[] = [];
  const rest = text
    .normalize("NFC")
    .toUpperCase()
    .replace(CONT, (_, a: string, b: string, c: string) => {
      const no = a + b + c;
      if (!conts.includes(no)) conts.push(no);
      return " ";
    })
    .replace(LABEL, " ");
  return { order: cleanContainerOrder(rest) || null, conts };
}

/** Cấu hình cột đã lưu từ trước khi có cột Lệnh lấy cont: chèn ngay sau Số cont thay vì nằm cuối bảng */
export function withContainerOrderColumn(order: string[]): string[] {
  const i = order.indexOf("container_no");
  if (i < 0 || order.includes("container_order_no")) return order;
  return [...order.slice(0, i + 1), "container_order_no", ...order.slice(i + 1)];
}

/** Bỏ mã chuyến khỏi phần lệnh khi người dùng dán kèm mã chuyến */
export function withoutToken(order: string | null, token: string): string | null {
  return order ? cleanContainerOrder(order.split(" ").filter((t) => t !== token).join(" ")) || null : null;
}

/** Số ký tự khác nhau giữa hai số cont (gõ sai, thiếu, thừa, đảo hai ký tự liền nhau tính là 1) */
export function containerDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

const TO_DIGIT: Record<string, string> = { O: "0", Q: "0", D: "0", I: "1", L: "1", Z: "2", S: "5", G: "6", B: "8" };
const TO_LETTER: Record<string, string> = { "0": "O", "1": "I", "2": "Z", "5": "S", "6": "G", "8": "B" };
const asDigit = (ch: string) => TO_DIGIT[ch] ?? ch;

/**
 * Chữ đọc từ ảnh: bộ đọc hay nhầm O/0, S/5, B/8. Cụm 11 ký tự mà đổi về 4 chữ + 7 số thì đúng chữ số kiểm tra
 * là số cont, sửa lại; còn lại (mã lệnh) giữ nguyên vì không có gì để đối chiếu.
 */
export function fixOcrOrderText(text: string): string {
  return text
    .split("\n")
    .map((line) =>
      line
        .split(/\s+/)
        .filter((t) => /[A-Z0-9]/.test(t))
        .map((t) => {
          // Một số bị đọc thành hai ký tự giống nhau ("5" thành "S5"): thử bỏ bớt một trong hai
          const tries = t.length === 11 ? [t] : t.length === 12 ? [...t].flatMap((ch, i) => (i > 0 && asDigit(ch) === asDigit(t[i - 1]) ? [t.slice(0, i) + t.slice(i + 1)] : [])) : [];
          const valid = new Set(tries.map((x) => [...x].map((ch, i) => (i < 4 ? (TO_LETTER[ch] ?? ch) : asDigit(ch))).join("")).filter(isValidContainerNo));
          return valid.size === 1 ? [...valid][0] : t;
        })
        .join(" "),
    )
    .filter(Boolean)
    .join("\n");
}
