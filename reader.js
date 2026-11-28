// File reading: CSV (via core) or XLSX (via the vendored SheetJS build passed in as `XLSX`).
// Safety limits keep a phone tab from freezing on huge or hostile files.
import { readCsvBytes, UserFacingError, pickSheet } from "./core.js";
export { UserFacingError };

export const LIMITS = {
  maxFileBytes: 15 * 1024 * 1024,      // 15 MB on disk
  maxUnzippedBytes: 60 * 1024 * 1024,  // declared uncompressed total inside an .xlsx (best-effort: sizes are self-declared)
  maxZipEntries: 2000,
  maxSheets: 30,
  maxRows: 20000,
  maxCols: 200,
};


// Read the zip central directory and refuse zip bombs before handing the file to SheetJS.
export function checkZip(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new UserFacingError("This .xlsx file looks damaged. Try opening it in Excel or Google Sheets and saving it again.");
  const entries = dv.getUint16(eocd + 10, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  if (entries > LIMITS.maxZipEntries) throw new UserFacingError("This spreadsheet has too many internal parts to open safely.");
  let p = cdOffset, total = 0;
  for (let k = 0; k < entries; k++) {
    if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) throw new UserFacingError("This .xlsx file looks damaged. Try saving it again.");
    const comp = dv.getUint32(p + 20, true);
    const uncomp = dv.getUint32(p + 24, true);
    if (comp === 0xffffffff || uncomp === 0xffffffff) throw new UserFacingError("This spreadsheet is too large to open safely in the browser.");
    total += uncomp;
    if (total > LIMITS.maxUnzippedBytes) throw new UserFacingError("This spreadsheet expands to more than 60 MB, which is too large to open safely in the browser. Split it into smaller files.");
    if (comp > 0 && uncomp / comp > 200 && uncomp > 1024 * 1024) throw new UserFacingError("This spreadsheet is compressed in a suspicious way and was not opened.");
    p += 46 + dv.getUint16(p + 28, true) + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
}

function cellValue(c) {
  if (!c) return null;
  if (c.t === "z") return null;
  if (c.t === "e") return null;
  if (c.t === "n") {
    // Keep what the supplier sees when the number display carries meaning (leading zeros, huge SKUs).
    if (typeof c.w === "string" && (/^0\d/.test(c.w.trim()) || Math.abs(c.v) > Number.MAX_SAFE_INTEGER)) return c.w.trim();
    return c.v;
  }
  if (c.t === "b") return c.v;
  if (c.t === "d") return c.v;
  return c.v === undefined ? null : c.v;
}

function sheetRows(XLSX, ws, name, maxRows, warnings) {
  if (!ws || !ws["!ref"]) return [];
  const range = XLSX.utils.decode_range(ws["!ref"]);
  const full = ws["!fullref"] ? XLSX.utils.decode_range(ws["!fullref"]) : range;
  const lastCol = Math.min(range.e.c, range.s.c + LIMITS.maxCols - 1);
  const lastRow = Math.min(range.e.r, maxRows - 1);
  const data = ws["!data"] || [];
  const rows = [];
  let skippedFormula = 0;
  for (let r = 0; r <= lastRow; r++) {
    const src = data[r] || [];
    const row = [];
    for (let c = 0; c <= lastCol; c++) {
      const cell = src[c];
      if (cell && cell.f && cell.v === undefined) { skippedFormula++; row.push(null); continue; }
      row.push(cellValue(cell));
    }
    rows.push(row);
  }
  if (warnings) {
    if (full.e.c > lastCol) warnings.push(`Sheet ${name}: only the first ${LIMITS.maxCols} columns were read.`);
    if (full.e.r > lastRow) warnings.push(`Sheet ${name}: only the first ${LIMITS.maxRows} rows were read. Split the file and run each part.`);
    if (skippedFormula) warnings.push(`Sheet ${name}: ${skippedFormula} formula cell(s) had no saved value and were skipped. Formulas are never run.`);
  }
  return rows;
}

export function readXlsx(XLSX, u8) {
  checkZip(u8);
  const warnings = [];
  let wb;
  try {
    wb = XLSX.read(u8, { type: "array", dense: true, sheetRows: LIMITS.maxRows + 1, cellFormula: true, cellHTML: false, cellStyles: false, bookVBA: false });
  } catch (e) {
    throw new UserFacingError("Could not read this spreadsheet. Try saving it again as .xlsx or .csv.");
  }
  const names = wb.SheetNames.slice(0, LIMITS.maxSheets);
  if (wb.SheetNames.length > names.length) warnings.push(`Only the first ${LIMITS.maxSheets} sheets were looked at.`);
  // Pick the product sheet from a small preview, then read only that sheet in full.
  const previews = names.map((name) => ({ name, rows: sheetRows(XLSX, wb.Sheets[name], name, 26, null) }));
  const chosen = previews.length === 1 ? previews[0] : pickSheet(previews);
  if (!chosen) throw new UserFacingError("This spreadsheet has no sheets.");
  const rows = sheetRows(XLSX, wb.Sheets[chosen.name], chosen.name, LIMITS.maxRows + 1, warnings);
  return { sheets: [{ name: chosen.name, rows }], warnings };
}

export function readFileBytes(XLSX, fileName, u8) {
  if (u8.length > LIMITS.maxFileBytes) throw new UserFacingError("This file is larger than 15 MB. Split it into smaller files and run each one.");
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".xlsx")) return readXlsx(XLSX, u8);
  if (lower.endsWith(".csv") || lower.endsWith(".txt") || lower.endsWith(".tsv")) {
    const { rows, warnings } = readCsvBytes(u8);
    if (rows.length > LIMITS.maxRows + 1) {
      warnings.push(`Only the first ${LIMITS.maxRows} rows were read.`);
      rows.length = LIMITS.maxRows + 1;
    }
    let cut = false;
    for (const r of rows) if (r.length > LIMITS.maxCols) { r.length = LIMITS.maxCols; cut = true; }
    if (cut) warnings.push(`Only the first ${LIMITS.maxCols} columns were read.`);
    return { sheets: [{ name: fileName, rows }], warnings };
  }
  if (lower.endsWith(".xlsm") || lower.endsWith(".xls") || lower.endsWith(".ods") || lower.endsWith(".numbers")) {
    throw new UserFacingError("Please save this file as .xlsx (Excel Workbook) or .csv first. Macro and older Excel files are not opened.");
  }
  throw new UserFacingError("Please use a .csv or .xlsx file.");
}
