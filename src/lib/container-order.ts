// Lệnh lấy cont (shipments.container_order_no, SQL 9069): tách "mã lệnh + số cont" người dùng dán vào một ô.
// Dùng chung cho máy chủ và trình duyệt nên KHÔNG đặt "use client" / "server-only" ở đây.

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
