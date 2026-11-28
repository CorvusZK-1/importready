// Read + convert one file. Used inside the Web Worker (worker.js) and, as a fallback, on the page itself.
import { readFileBytes } from "./reader.js";
import { convertSheets } from "./core.js";

export function processFile(XLSX, name, u8) {
  const { sheets, warnings } = readFileBytes(XLSX, name, u8);
  const result = convertSheets(sheets, {}, warnings);
  result.sheet = result.sheet || name;
  return result;
}
