"use client";
/**
 * Đọc ảnh chụp "mã lệnh | số cont" ngay trong trình duyệt (Tesseract, ảnh không gửi đi đâu, không lưu).
 * Chỉ đọc chữ hoa, chữ số, dấu gạch nên dùng bộ đọc riêng với ocr-image.ts (bảng Excel tiếng Việt).
 */
import { fixOcrOrderText } from "@/lib/container-order";
import { findGridLines, type OcrWord } from "@/lib/ocr-table";

type TWorker = Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>>;
let workerP: Promise<TWorker> | null = null;

async function getWorker(): Promise<TWorker> {
  workerP ??= (async () => {
    const T = await import("tesseract.js");
    const w = await T.createWorker("eng", T.OEM.LSTM_ONLY);
    await w.setParameters({
      tessedit_pageseg_mode: T.PSM.SPARSE_TEXT,
      tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-",
      user_defined_dpi: "300",
    });
    return w;
  })().catch((e) => {
    workerP = null;
    throw e;
  });
  return workerP;
}

/** Ảnh trong bộ nhớ tạm khi dán; có chữ kèm theo (chép từ Excel, web) thì trả về null để dán chữ */
export function pastedImage(d: DataTransfer): File | null {
  if (d.getData("text").trim()) return null;
  return [...d.items].find((i) => i.kind === "file" && i.type.startsWith("image/"))?.getAsFile() ?? null;
}

/** Ảnh -> mỗi hàng một dòng "mã lệnh số cont" (đã sửa chữ/số hay nhầm trong số cont theo chữ số kiểm tra) */
export async function ocrContainerOrder(file: Blob): Promise<string> {
  const bmp = await createImageBitmap(file);
  const s = Math.max(1, Math.min(4, 1600 / Math.max(1, bmp.width)));
  const w = Math.round(bmp.width * s);
  const h = Math.round(bmp.height * s);
  const canvas = document.createElement("canvas");
  // Chừa lề trắng: chữ sát mép ảnh cắt hay bị bỏ sót
  const m = 40;
  canvas.width = w + 2 * m;
  canvas.height = h + 2 * m;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, m, m, w, h);
  const img = ctx.getImageData(m, m, w, h);
  const gray = new Uint8ClampedArray(w * h);
  for (let i = 0; i < w * h; i++) gray[i] = Math.round(0.299 * img.data[i * 4] + 0.587 * img.data[i * 4 + 1] + 0.114 * img.data[i * 4 + 2]);
  // Xóa đường kẻ ô và nền xám để bộ đọc không nhầm thành chữ
  const lines = findGridLines(gray, w, h);
  const pad = Math.ceil(s) + 1;
  for (const x of lines.xs) for (let dx = -pad; dx <= pad; dx++) if (x + dx >= 0 && x + dx < w) for (let y = 0; y < h; y++) gray[y * w + x + dx] = 255;
  for (const y of lines.ys) for (let dy = -pad; dy <= pad; dy++) if (y + dy >= 0 && y + dy < h) for (let x = 0; x < w; x++) gray[(y + dy) * w + x] = 255;
  for (let i = 0; i < w * h; i++) {
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = gray[i] > 170 ? 255 : gray[i];
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, m, m);

  const worker = await getWorker();
  const { data } = await worker.recognize(canvas, {}, { blocks: true });
  const words: OcrWord[] = [];
  for (const b of data.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) for (const wd of l.words) words.push({ text: wd.text, conf: wd.confidence, ...wd.bbox });
  // Gom chữ cùng hàng (tâm chữ lệch chưa tới nửa chiều cao)
  words.sort((a, b) => a.y0 + a.y1 - b.y0 - b.y1);
  const rows: OcrWord[][] = [];
  for (const wd of words) {
    const row = rows.at(-1);
    const ref = row?.[0];
    if (ref && Math.abs(wd.y0 + wd.y1 - ref.y0 - ref.y1) / 2 < Math.max(ref.y1 - ref.y0, wd.y1 - wd.y0) / 2) row!.push(wd);
    else rows.push([wd]);
  }
  return fixOcrOrderText(rows.map((r) => r.sort((a, b) => a.x0 - b.x0).map((x) => x.text).join(" ")).join("\n"));
}
