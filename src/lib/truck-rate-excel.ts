/**
 * Đọc / xuất file Excel bảng giá xe tải theo mẫu BANG_GIA_NOI_BO.xlsx (chạy trên trình duyệt, exceljs tải khi cần).
 */
import { isZoneCard, parseRateSheet, parseZoneSheet, type Grid, type GridCell, type ParsedCard, type TruckRateCard } from "@/lib/truck-rate";

type CellLike = { value: unknown };
type SheetLike = {
  name: string;
  rowCount: number;
  columnCount: number;
  getRow: (r: number) => { getCell: (c: number) => CellLike };
};

function cellValue(v: unknown): GridCell {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" || typeof v === "string") return v;
  if (v instanceof Date) return null;
  if (typeof v === "object") {
    const o = v as {
      formula?: string;
      sharedFormula?: string;
      result?: unknown;
      richText?: { text: string }[];
      text?: string;
    };
    if (o.richText) return o.richText.map((t) => t.text).join("");
    if (o.formula !== undefined || o.sharedFormula !== undefined) {
      const res = o.result;
      if (typeof res === "number" || typeof res === "string") return res;
      return o.formula ? { formula: o.formula } : null;
    }
    if (typeof o.text === "string") return o.text;
  }
  return null;
}

export function sheetToGrid(ws: SheetLike): Grid {
  const grid: Grid = [];
  const cols = Math.min(ws.columnCount, 60);
  for (let r = 1; r <= Math.min(ws.rowCount, 500); r++) {
    const row = ws.getRow(r);
    const out: GridCell[] = [];
    for (let c = 1; c <= cols; c++) out.push(cellValue(row.getCell(c).value));
    grid.push(out);
  }
  return grid;
}

/**
 * Đọc file: mọi sheet có bảng giá (mẫu km × tấn "Từ (KM)", hoặc báo giá theo khu vực giao "Giá tiền/tấn").
 * File có nhiều sheet thì trả về nhiều bảng giá để người dùng chọn.
 */
export async function readRateWorkbook(buf: ArrayBuffer, fileName: string, today: string): Promise<(ParsedCard & { sheet: string })[]> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const out: (ParsedCard & { sheet: string })[] = [];
  let lastErr: unknown = null;
  for (const ws of wb.worksheets) {
    const grid = sheetToGrid(ws as unknown as SheetLike);
    for (const parse of [parseRateSheet, parseZoneSheet]) {
      try {
        out.push({
          ...parse(grid, { sheetName: ws.name, fileName, today }),
          sheet: ws.name.trim(),
        });
        break;
      } catch (e) {
        lastErr = e;
      }
    }
  }
  if (!out.length) throw lastErr instanceof Error ? lastErr : new Error("File không có bảng giá theo mẫu.");
  return out;
}

/** Xuất file Excel cùng bố cục với file mẫu (nhập lại được) */
export async function downloadRateWorkbook(card: TruckRateCard) {
  if (isZoneCard(card)) return downloadZoneWorkbook(card);
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = "GHA-TMS";
  const ws = wb.addWorksheet("BẢNG GIÁ XE TẢI");
  const thin = { style: "thin" as const };
  const border = { top: thin, bottom: thin, left: thin, right: thin };
  const headFill = {
    type: "pattern" as const,
    pattern: "solid" as const,
    fgColor: { argb: "FFDCE6F2" },
  };
  const money = "#,##0";
  const nw = card.weight_bands.length;

  ws.addRow([card.name]).font = { bold: true, size: 13 };
  const h = ws.addRow(["Từ (KM)", "Đến (KM)", "Khoảng cách", ...card.weight_bands.map((b) => b.label)]);
  h.font = { bold: true };
  h.eachCell(
    (c) => (
      (c.fill = headFill),
      (c.border = border),
      (c.alignment = {
        wrapText: true,
        vertical: "middle",
        horizontal: "center",
      })
    ),
  );
  card.distance_bands.forEach((b, i) => {
    const row = ws.addRow([b.from_km, b.to_km, b.label, ...card.weight_bands.map((_, j) => card.prices[i]?.[j] ?? null)]);
    row.eachCell({ includeEmpty: true }, (c, col) => {
      if (col > 3 + nw) return;
      c.border = border;
      if (col > 3) c.numFmt = money;
    });
  });

  ws.addRow([]);
  ws.addRow([]);
  const lh = ws.addRow(["Từ  (Tấn)", "Đến (Tấn)", "Trọng tải", "Phí bốc xếp"]);
  lh.font = { bold: true };
  lh.eachCell((c) => ((c.fill = headFill), (c.border = border)));
  for (const b of card.weight_bands) {
    const row = ws.addRow([b.from_ton, b.to_ton, b.label, b.loading_fee ?? null]);
    row.eachCell({ includeEmpty: true }, (c, col) => {
      if (col > 4) return;
      c.border = border;
      if (col === 4) c.numFmt = money;
    });
  }

  ws.addRow([]);
  ws.addRow([]);
  const fh = ws.addRow(["Từ (VNĐ)", "Đến (VNĐ)", "Hỗ trợ dầu"]);
  fh.font = { bold: true };
  fh.eachCell((c) => ((c.fill = headFill), (c.border = border)));
  for (const b of card.fuel_bands) {
    const row = ws.addRow([b.from_price, b.to_price, b.factor]);
    row.eachCell({ includeEmpty: true }, (c, col) => {
      if (col > 3) return;
      c.border = border;
      c.numFmt = col === 3 ? "0.00" : money;
    });
  }

  ws.getColumn(1).width = 11;
  ws.getColumn(2).width = 11;
  ws.getColumn(3).width = 18;
  for (let j = 0; j < Math.max(nw, 1); j++) ws.getColumn(4 + j).width = 15;

  const buf = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(
    new Blob([buf], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `${(card.code || "Bang-gia-xe-tai").replace(/[^\w-]+/g, "_")}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Xuất bảng giá theo khu vực cùng bố cục báo giá (nhập lại được) */
async function downloadZoneWorkbook(card: TruckRateCard) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet((card.code || "Bang gia").slice(0, 31));
  const money = "#,##0";
  const border = {
    top: { style: "thin" as const },
    left: { style: "thin" as const },
    bottom: { style: "thin" as const },
    right: { style: "thin" as const },
  };
  const headFill = {
    type: "pattern" as const,
    pattern: "solid" as const,
    fgColor: { argb: "FFE2EFDA" },
  };
  const bands = card.fuel_bands;
  const pctOf = (f: number) => Math.round((f - 1) * 10000) / 100;
  ws.addRow([card.name]).font = { bold: true, size: 14 };
  ws.addRow([]);
  const label = (b: (typeof bands)[number], i: number) =>
    i === 0 ? `Từ ${b.from_price.toLocaleString("de-DE")}` : `Từ ${b.from_price.toLocaleString("de-DE")} - ${b.to_price.toLocaleString("de-DE")}`;
  const r1 = ws.addRow([null, null, null, "Giá dầu", ...bands.flatMap((b, i) => (i === 0 ? [label(b, i)] : [label(b, i), `Giá sau ${pctOf(b.factor)}%`]))]);
  const r2 = ws.addRow([null, null, null, "% tăng", ...bands.flatMap((b, i) => (i === 0 ? ["Mốc chuẩn"] : [`${pctOf(b.factor)}%`, null]))]);
  const h = ws.addRow(["STT", "I: Địa điểm lấy hàng", "II: Địa điểm giao hàng", "Đơn vị tính", "Giá tiền/ tấn (VNĐ)"]);
  for (const r of [r1, r2, h]) r.eachCell((c) => ((c.fill = headFill), (c.border = border), (c.font = { bold: true })));
  let last = "";
  (card.zone_rates ?? []).forEach((z, i) => {
    const base = z.price;
    const row = ws.addRow([
      i + 1,
      z.pickup && z.pickup !== last ? z.pickup : null,
      z.destination,
      "Tấn",
      base,
      ...bands.slice(1).flatMap((b) => (base === null ? [null, null] : [Math.round(base * (b.factor - 1)), Math.round(base * b.factor)])),
    ]);
    last = z.pickup;
    row.eachCell({ includeEmpty: true }, (c, col) => {
      c.border = border;
      if (col >= 5) c.numFmt = money;
    });
  });
  ws.addRow([]);
  ws.addRow([null, "Ghi Chú;"]);
  for (const line of (card.notes ?? "").split("\n").filter((t) => t.trim().startsWith("-"))) ws.addRow([null, line]);
  if (card.min_tons && !(card.notes ?? "").includes("tấn sẽ tính")) ws.addRow([null, `- Các đơn hàng nhỏ hơn ${card.min_tons} tấn sẽ tính tiền thành ${card.min_tons} tấn.`]);
  const [y, m, d] = card.effective_from.split("-");
  ws.addRow([null, `TPHCM ngày ${d} tháng ${m} năm ${y}`]);
  ws.getColumn(1).width = 6;
  ws.getColumn(2).width = 20;
  ws.getColumn(3).width = 50;
  ws.getColumn(4).width = 10;
  for (let c = 5; c < 6 + bands.length * 2; c++) ws.getColumn(c).width = 14;
  const buf = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(
    new Blob([buf], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `${(card.code || "Bang-gia-xe-tai").replace(/[^\w-]+/g, "_")}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
