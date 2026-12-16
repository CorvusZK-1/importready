// AI shopping readiness check: reads the RAW uploaded file (not core.js products, which drops
// Shopify variant rows that have a blank Title) and reports what Shopify Catalog asks of products.
// Pure ES module: no DOM, no network. Never throws: returns { available: false, reason } instead.
//
// Rules (sources: help.shopify.com/en/manual/shopify-catalog/requirements and /optimizing-products):
//  HARD (Shopify Catalog): title present; at least 1 image URL (http/https) on any row of the product;
//        a price greater than 0 on at least one row of the product.
//  RISK: no product category AND no product type -> may be classified "Uncategorized" (a risk, not a certainty).
//  NICE (not inclusion requirements): title "very short or vague" (fewer than 10 characters, a single
//        word, or no letters at all); description missing or under 50 characters of plain text;
//        vendor/brand missing; neither SKU nor barcode on any row of the product.
import { readFileBytes } from "./reader.js";
import { detectHeaderRow, pickSheet, looksLikeUrl, escapeReportCell, toCsv, FIELD_ALIASES, normHeader } from "./core.js";

export const AI_ISSUES = {
  "no-title":    { level: "hard", label: "No product title", fix: "Add a product title. Shopify Catalog requires every product to have a title." },
  "no-image":    { level: "hard", label: "No product image", fix: "Add at least one image URL that starts with http:// or https://. Shopify Catalog requires at least 1 product image." },
  "no-price":    { level: "hard", label: "No price above 0", fix: "Add a price greater than 0. Free products aren't included in Shopify Catalog." },
  "category":    { level: "risk", label: "No product category or type", fix: "Fill in the product category or product type so Shopify can classify the product. Products classified as \"Uncategorized\" aren't allowed in Shopify Catalog." },
  "short-title": { level: "nice", label: "Title very short or vague", fix: "Use a clearer, more descriptive title (at least 10 characters and more than one word, naming what the product is)." },
  "description": { level: "nice", label: "Description missing or very short", fix: "Add a clear, accurate, detailed description (at least 50 characters of text)." },
  "vendor":      { level: "nice", label: "No vendor / brand", fix: "Add the vendor or brand name." },
  "identifier":  { level: "nice", label: "No SKU or barcode", fix: "Add a SKU or a barcode (GTIN, UPC, EAN or ISBN) so the product can be matched." },
};

// Column aliases come from core.js FIELD_ALIASES (the table the main check's mapping uses), so the two
// cannot drift apart. Only AI-only fields and extras are listed here. Headers are matched with core's
// normHeader, exactly like core's mapColumns.
const EXTRA = {
  description: ["body (html)"],
  category: ["product category"],
  variantImage: ["variant image url", "variant image"],
  price: ["variant price"],
  parent: ["parent", "parent sku", "parent id"],
  id: ["id"],
  barcode: ["variant barcodes", "variant barcode", "barcode", "barcodes", "gtin", "upc", "ean", "isbn"],
};
const ALIASES = {};
for (const f of ["title", "handle", "description", "vendor", "category", "type", "image", "variantImage", "price", "sku", "parent", "id", "barcode"]) {
  // core's "type" list also holds "product category"; here that is the separate category field.
  const base = (FIELD_ALIASES[f] || []).filter((a) => !(f === "type" && a === "product category"));
  ALIASES[f] = [...new Set([...base, ...(EXTRA[f] || [])].map(normHeader))];
}

const norm = (v) => String(v ?? "").toLowerCase().replace(/\s+/g, " ").trim();
const cellText = (v) => {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
};

// WooCommerce "Type" values describe the kind of listing (simple, variable...), not a product type.
const WOO_KINDS = new Set(["simple", "variable", "variation", "grouped", "external", "subscription", "variable subscription", "bundle"]);

function mapColumns(headers, skip) {
  const norms = headers.map(normHeader);
  const m = {};
  for (const [field, list] of Object.entries(ALIASES)) {
    const i = norms.findIndex((n, k) => k !== skip && list.includes(n));
    if (i >= 0) m[field] = i;
  }
  return m;
}

// True when the text holds a number above 0 (handles $, USD, 1,299.00 and 19,99).
function positivePrice(v) {
  const raw = cellText(v);
  if (!raw) return false;
  const body = raw.replace(/usd|us\$|cad|aud|gbp|eur|[€£$]/gi, "").replace(/\s/g, "");
  if (!/^[0-9]+(?:[.,][0-9]+)*$/.test(body)) return false;
  return /[1-9]/.test(body);
}

const plainText = (html) => html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/&[a-z]+;|&#\d+;/gi, " ").replace(/\s+/g, " ").trim();

function shortTitle(title) {
  if (title.length < 10) return true;
  if (title.split(/\s+/).length < 2) return true;
  return !/\p{L}/u.test(title);
}

export function analyzeRows(rows) {
  const headerIdx = detectHeaderRow(rows);
  const headers = rows[headerIdx].map(cellText);
  let col = mapColumns(headers);
  let wooKindCol = -1;
  if (col.type !== undefined && normHeader(headers[col.type]) === "type") {
    const vals = [];
    for (let i = headerIdx + 1; i < rows.length; i++) { const v = norm(cellText((rows[i] || [])[col.type])); if (v) vals.push(v); }
    if (vals.length && vals.every((v) => WOO_KINDS.has(v))) { wooKindCol = col.type; col = mapColumns(headers, wooKindCol); }
  }
  if (col.title === undefined) return { available: false, reason: "No product name column was found (for example \"Title\" or \"Item name\"), so products could not be told apart." };
  const get = (row, f) => (col[f] === undefined ? "" : cellText(row[col[f]]));
  const hasHandle = col.handle !== undefined;

  const products = [];
  const byKey = new Map();
  const byHandle = new Map(); // handle -> { list: products, byTitle: Map, last: product }
  const bySku = new Map();
  const byId = new Map();
  const pending = []; // WooCommerce variation rows, attached to their parent once all rows are read
  const parentKey = (v) => norm(v).replace(/^id:\s*/, "");
  let current = null;
  const newProduct = (rowNo, title, handle) => {
    const p = { title, handle, row: rowNo, rows: [] };
    products.push(p);
    return p;
  };
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i] || [];
    if (!row.some((c) => cellText(c) !== "")) continue; // completely empty rows are ignored
    const rowNo = i + 1;
    const title = get(row, "title");
    const handle = hasHandle ? get(row, "handle").toLowerCase() : "";
    const parent = get(row, "parent");
    const kind = wooKindCol >= 0 ? norm(cellText(row[wooKindCol])) : "";
    if (!handle && parent && (kind === "variation" || !title)) {
      pending.push({ row, rowNo, title, parent, fallback: current });
      continue;
    }
    let p;
    if (hasHandle && handle) {
      let h = byHandle.get(handle);
      if (!h) { h = { list: [], byTitle: new Map(), last: null }; byHandle.set(handle, h); }
      if (title) {
        const tk = title.toLowerCase();
        p = h.byTitle.get(tk);
        if (!p) {
          // Earlier blank-title rows of this handle belong to its first titled product.
          const blank = h.list.length === 1 && !h.list[0].title ? h.list[0] : null;
          p = blank || newProduct(rowNo, title, handle);
          if (!blank) h.list.push(p);
          p.title = title;
          h.byTitle.set(tk, p);
        }
        h.last = p;
      } else {
        p = h.last || h.list[0];
        if (!p) { p = newProduct(rowNo, "", handle); h.list.push(p); }
      }
    } else if (title) {
      const key = "t:" + title.toLowerCase();
      p = byKey.get(key);
      if (!p) { p = newProduct(rowNo, title, ""); byKey.set(key, p); }
    } else if (current) {
      p = current; // blank title, no handle: variant row following a product
    } else {
      p = newProduct(rowNo, "", ""); // nothing to attach to
    }
    if (!p.title && title) p.title = title;
    p.rows.push(row);
    current = p;
    const sku = get(row, "sku"), id = get(row, "id");
    if (sku && !bySku.has(norm(sku))) bySku.set(norm(sku), p);
    if (id && !byId.has(norm(id))) byId.set(norm(id), p);
  }
  for (const v of pending) {
    const k = parentKey(v.parent);
    let p = bySku.get(k) || byId.get(k) || null;
    if (!p) p = v.title ? newProduct(v.rowNo, v.title, "") : (v.fallback || newProduct(v.rowNo, "", ""));
    p.rows.push(v.row);
  }
  if (!products.length) return { available: false, reason: "No product rows were found below the header row." };

  const catColumns = col.category !== undefined || col.type !== undefined;
  const anyIn = (p, f) => p.rows.some((r) => get(r, f) !== "");
  const perProduct = [];
  const buckets = Object.fromEntries(Object.keys(AI_ISSUES).map((id) => [id, []]));
  let ready = 0;
  for (const p of products) {
    const issues = [];
    if (!p.title) issues.push("no-title");
    else if (shortTitle(p.title)) issues.push("short-title");
    if (!p.rows.some((r) => [get(r, "image"), get(r, "variantImage")].some((v) => looksLikeUrl(v)))) issues.push("no-image");
    if (!p.rows.some((r) => positivePrice(r[col.price]))) issues.push("no-price");
    if (catColumns && !anyIn(p, "category") && !anyIn(p, "type")) issues.push("category");
    if (col.description !== undefined) {
      let best = 0;
      for (const r of p.rows) best = Math.max(best, plainText(get(r, "description")).length);
      if (best < 50) issues.push("description");
    }
    if (col.vendor !== undefined && !anyIn(p, "vendor")) issues.push("vendor");
    if ((col.sku !== undefined || col.barcode !== undefined) && !anyIn(p, "sku") && !anyIn(p, "barcode")) issues.push("identifier");
    const entry = { title: p.title, row: p.row, handle: p.handle };
    perProduct.push({ ...entry, issues });
    for (const id of issues) buckets[id].push(entry);
    if (!issues.some((id) => AI_ISSUES[id].level === "hard" || AI_ISSUES[id].level === "risk")) ready++;
  }

  const group = (level) => Object.entries(AI_ISSUES)
    .filter(([, d]) => d.level === level)
    .map(([id, d]) => ({ id, label: d.label, fix: d.fix, products: buckets[id] }));

  const fileNotes = [];
  if (col.image === undefined && col.variantImage === undefined) fileNotes.push("No image column was found, so every product counts as having no image.");
  if (col.price === undefined) fileNotes.push("No price column was found, so every product counts as having no price.");
  if (!catColumns) fileNotes.push("No product category or product type column was found, so the category check was skipped. Shopify may classify products as \"Uncategorized\" if it cannot tell what they are.");
  if (col.description === undefined) fileNotes.push("No description column was found, so descriptions were not checked.");
  if (col.vendor === undefined) fileNotes.push("No vendor or brand column was found, so vendors were not checked.");
  if (col.sku === undefined && col.barcode === undefined) fileNotes.push("No SKU or barcode column was found, so identifiers were not checked.");
  fileNotes.push("A file cannot show whether products are published to the online store, visible to search engines, or not Unlisted, or whether your store meets Shopify's store-level requirements (plan, password page, account standing, policies).");

  return {
    available: true,
    format: hasHandle ? "shopify" : "supplier",
    productsTotal: products.length,
    productsReady: ready,
    score: Math.round((ready / products.length) * 100),
    hard: group("hard"),
    risk: group("risk"),
    nice: group("nice"),
    fileNotes,
    perProduct,
  };
}

// Read the raw file and analyse it. XLSX is the SheetJS object (only needed for .xlsx files).
export function analyzeAiReadiness(XLSX, fileName, u8) {
  try {
    const { sheets } = readFileBytes(XLSX, String(fileName || ""), u8);
    if (!sheets || !sheets.length) return { available: false, reason: "The file has no sheets or rows." };
    const chosen = sheets.length === 1 ? sheets[0] : pickSheet(sheets);
    if (!chosen || !chosen.rows || !chosen.rows.length) return { available: false, reason: "The file has no rows." };
    return analyzeRows(chosen.rows);
  } catch (e) {
    const reason = e && e.message ? String(e.message) : "";
    return { available: false, reason: reason || "This file could not be read for the AI shopping check." };
  }
}

export const AI_CSV_HEADERS = ["level", "issue", "row", "product", "fix"];
export function aiReadinessToCsv(report) {
  const out = [];
  const add = (level, issue, row, product, fix) => out.push({
    level: escapeReportCell(String(level)), issue: escapeReportCell(String(issue)), row: escapeReportCell(String(row)),
    product: escapeReportCell(String(product)), fix: escapeReportCell(String(fix)),
  });
  if (report && report.available) {
    for (const [level, groups] of [["hard", report.hard], ["risk", report.risk], ["nice", report.nice]]) {
      for (const g of groups) for (const p of g.products) add(level, g.label, p.row, p.title || "(no title)", g.fix);
    }
    for (const n of report.fileNotes) add("note", n, "", "", "");
  }
  return toCsv(AI_CSV_HEADERS, out);
}
