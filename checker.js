// Free "Check my file" report. Pure functions: no DOM, no network, no file reads.
// Built only from the output of the existing detection (result.changes, mapping, warnings, products).
// Nothing here produces an import file.
import { escapeReportCell, toCsv } from "./core.js";

const G = {
  price: "shopify-validation-failed-price-cant-be-blank.html",
  zero: "shopify-import-default-title-zero-price.html",
  sku: "woocommerce-product-with-this-sku-already-exists.html",
  handle: "shopify-ignored-line-handle-exists-or-no-product-data.html",
  image: "shopify-image-url-errors-getaddrinfo-download.html",
  options: "shopify-validation-failed-options-are-not-unique.html",
  encoding: "shopify-illegal-quoting-or-encoding.html",
};
const guide = (href, label) => ({ href, label });

// Columns whose absence folds the per-row "missing X" changes into one file-level notice.
// optional: true means the notice is informational rather than "attention".
const COLUMN_NOTICES = {
  title: { label: "product title", mapKeys: ["title"], severity: "attention",
    detail: "No product title column was found. This usually means the wrong sheet or header row was picked, so check that the right sheet is first and that the header row is the one with the column names." },
  price: { label: "price", mapKeys: ["price"], severity: "attention",
    detail: "No price column was found, so price is left blank on every row." },
  sku: { label: "SKU", mapKeys: ["sku"], severity: "info",
    detail: "No SKU column was found, so SKU is left blank on every row." },
  qty: { label: "quantity", mapKeys: ["qty"], severity: "info",
    detail: "No quantity column was found, so quantity is left blank on every row." },
  weight: { label: "weight", mapKeys: ["weight"], severity: "info",
    detail: "No weight column was found, so weight is left blank on every row." },
  image: { label: "image URL", mapKeys: ["image"], severity: "info",
    detail: "No image column was found, so image URL is left blank on every row." },
  options: { label: "option", mapKeys: ["color", "size", "options_combined"], severity: "info",
    detail: "No color, size or combined option column was found. Rows that share a product name cannot be told apart as variants." },
};

// Each rule: first match wins. test(change) -> boolean. foldKey: column notice that absorbs it when that column is absent.
const rule = (id, kind, title, explain, test, extra = {}) => ({ id, kind, title, explain, test, guide: null, ...extra });
const msg = (re) => (c) => re.test(c.message);
const fm = (field, re) => (c) => c.field === field && re.test(c.message);

const RULES = [
  rule("formula", "decision", "Cells that look like formulas",
    "These cells start with = + - or @. They are kept as written. Upload the import file straight to your store; opening it in Excel first could run them as formulas.",
    msg(/run as a formula/)),
  rule("missing-title", "decision", "Rows with no product title (left out)",
    "A product title is required, so these rows would not be imported. Add the title in your spreadsheet.",
    fm("title", /no product title/), { foldKey: "title", guide: guide(G.handle, "Shopify: ignored line, handle exists or no product data") }),
  rule("blank-sku", "decision", "Blank SKU",
    "These rows have no SKU. The store may reject them or assign its own ID. SKUs are never invented.",
    fm("sku", /^Blank SKU/), { foldKey: "sku" }),
  rule("repeated-sku", "decision", "Repeated SKU (row left out)",
    "The same SKU appears on an earlier row with different values. The first row is kept and these rows are left out. SKUs are never renamed. If this column is really a style number shared by sizes and colors, give each variant its own SKU.",
    fm("sku", /^SKU also appears/), { guide: guide(G.sku, "WooCommerce: product with this SKU already exists") }),
  rule("price-missing", "decision", "Price missing or unreadable",
    "These rows have a blank price, or one that cannot be read without guessing. The price is left blank and nothing is invented.",
    fm("price", /^(missing price|could not parse price|ambiguous price|mixed currency)/),
    { foldKey: "price", guide: guide(G.price, "Shopify: price can't be blank") }),
  rule("price-zero", "decision", "Price is 0.00",
    "These products would be free. Confirm that is intended.",
    fm("price", /Price is 0\.00/), { guide: guide(G.zero, "Shopify: Default Title and $0.00 price") }),
  rule("price-currency", "decision", "Price marked in another currency",
    "The currency mark was removed and the amount kept, with no conversion. Confirm the amount is right for your store's currency.",
    fm("price", /^Price was marked/)),
  rule("price-decimals", "decision", "Price has more than 2 decimals",
    "These prices would be rounded to cents. Confirm the rounded value.",
    fm("price", /more than 2 decimals/)),
  rule("price-format", "auto", "Price format tidied",
    "Decimal commas, $ signs and USD labels are cleaned up, and plain numbers like 10 are written as 10.00. No currency conversion is done.",
    fm("price", /^(Decimal comma|Dollar sign)/)),
  rule("qty-problem", "decision", "Quantity blank or unreadable",
    "Quantity is left blank rather than assuming zero.",
    fm("qty", /^(missing quantity|could not parse quantity|fractional quantity)/), { foldKey: "qty" }),
  rule("qty-tidied", "auto", "Quantity tidied to a whole number",
    "The quantity was read and written as a whole number.", fm("qty", /normalized/)),
  rule("weight-capacity", "decision", "Weight looks like a capacity in the title",
    "The weight matches an oz amount in the title. It was treated as weight; confirm it.",
    fm("weight", /looks the same as a capacity/)),
  rule("weight-no-unit", "decision", "Weight has no unit",
    "The weight was treated as grams. Confirm the unit.",
    fm("weight", /had no unit/)),
  rule("weight-problem", "decision", "Weight blank or unreadable",
    "Weight is left blank where it could not be read.",
    fm("weight", /^(missing weight|could not parse weight|unsupported weight unit)/), { foldKey: "weight" }),
  rule("weight-converted", "auto", "Weight converted to grams",
    "Weights in kg, lb or oz were converted to grams, or rounded to whole grams.", (c) => c.field === "weight"),
  rule("image-not-url", "decision", "Image is not an http(s) address",
    "These image values are not public http(s) web addresses and would be left out. This check does not open the links, so it cannot tell whether a valid-looking link loads.",
    (c) => c.field === "image" && /not a public http/.test(c.message),
    { guide: guide(G.image, "Shopify: image URL errors") }),
  rule("image-missing", "decision", "Missing image URL",
    "These rows have no image URL. This check does not open links, so it only sees blanks and values that are not http(s) addresses.",
    fm("image", /^Missing product image/), { foldKey: "image", guide: guide(G.image, "Shopify: image URL errors") }),
  rule("option-missing", "decision", "Variant missing an option value (row left out)",
    "Shopify needs a value for every option on every variant. These rows are left out rather than guessed.",
    fm("options", /^This variant has no value for/), { guide: guide(G.options, "Shopify: option values are not unique") }),
  rule("option-duplicate", "decision", "Duplicate option combination (row left out)",
    "Another row of the same product has the same option values, so these rows would overwrite or collide with it.",
    fm("options", /^Same option combination/), { guide: guide(G.options, "Shopify: option values are not unique") }),
  rule("option-same-name", "decision", "Same product name, no option to tell them apart (row left out)",
    "These rows share a product name with an earlier row but have no size, color or other option that differs.",
    fm("options", /^Same product name as row/), { guide: guide(G.options, "Shopify: option values are not unique") }),
  rule("options-too-many", "decision", "More than three option dimensions",
    "Shopify allows three options per product. Only the first three would be kept.",
    fm("options", /^More than three option/), { guide: guide(G.options, "Shopify: option values are not unique") }),
  rule("options-split", "auto", "Combined size/color cell split",
    "A cell like \"Navy / M\" is split into separate Color and Size options.", fm("options", /^Combined size\/color/)),
  rule("dup-rows", "auto", "Exact duplicate rows removed",
    "These rows are identical to an earlier row. SKUs are not renamed.", fm("row", /^Duplicate of source row/)),
  rule("handle-collision", "auto", "Handle collision resolved",
    "Different products would have shared one URL handle, so a suffix would be added.",
    fm("handle", /collision/), { guide: guide(G.handle, "Shopify: ignored line, handle exists or no product data") }),
  rule("handle-generated", "auto", "URL handle generated from the title",
    "The file has no handle column, so a handle would be built from each product title.",
    fm("handle", /^Handle generated/), { guide: guide(G.handle, "Shopify: ignored line, handle exists or no product data") }),
  rule("casing", "auto", "Title or vendor casing tidied",
    "Names typed in all capitals or all lowercase would be title-cased. Mixed-case names are kept.",
    (c) => (c.field === "title" || c.field === "vendor") && /casing/.test(c.message)),
];

const SEVERITY_KIND = { attention: "decision", fix: "auto", info: "info" };
const KIND_ORDER = { decision: 0, auto: 1, info: 2 };

function pluralise(n, one, many) { return `${n} ${n === 1 ? one : many}`; }

function warningNotice(w, i) {
  const text = String(w);
  if (/not UTF-8|windows-1252|cp1252/i.test(text)) {
    return { id: "encoding", severity: "info", title: "File is not UTF-8 (read as Windows-1252)",
      detail: "The file was saved in an older text encoding (Windows-1252), not UTF-8. It was read that way so accents and symbols should show correctly. A fixed import file would be written as UTF-8, which stores expect. Original note: " + text,
      guide: guide(G.encoding, "Shopify: illegal quoting or encoding") };
  }
  if (/UTF-16/i.test(text)) {
    return { id: "encoding", severity: "info", title: "File is saved as UTF-16",
      detail: "The file was saved as UTF-16 and was read as UTF-16. A fixed import file would be written as UTF-8, which stores expect. Original note: " + text,
      guide: guide(G.encoding, "Shopify: illegal quoting or encoding") };
  }
  if (/only the first .*(rows|columns|sheets)/i.test(text)) {
    return { id: "truncated", severity: "attention", title: "Part of the file was not read",
      detail: text + " Rows or columns beyond the limit are not covered by this check." };
  }
  if (/formula cell/i.test(text)) {
    return { id: "formula-cells-skipped", severity: "attention", title: "Formula cells with no saved value were skipped",
      detail: text };
  }
  return { id: "warning-" + i, severity: "info", title: "Note about reading the file", detail: text };
}

export function buildCheck(result, { warnings } = {}) {
  const changes = Array.isArray(result.changes) ? result.changes : [];
  const mapping = result.mapping || {};
  const products = Array.isArray(result.products) ? result.products : [];
  const warns = warnings ?? result.warnings ?? [];

  // File-level notices from missing columns.
  const fileLevel = [];
  const missingCols = new Set();
  for (const [key, spec] of Object.entries(COLUMN_NOTICES)) {
    if (!spec.mapKeys.some((k) => k in mapping)) {
      missingCols.add(key);
      fileLevel.push({ id: "no-" + key + "-column", severity: spec.severity, title: `No ${spec.label} column`, detail: spec.detail });
    }
  }
  for (const [i, w] of warns.entries()) fileLevel.push(warningNotice(w, i));

  // Sort every change into exactly one group (or fold it into a "no X column" notice).
  const buckets = new Map();
  let folded = 0;
  for (const c of changes) {
    const r = RULES.find((x) => x.test(c));
    // The detection also emits "Missing product image URL" for a value it already reported as not an http(s) address; count that row once.
    if (c.field === "image" && /^Missing product image/.test(c.message) && c.original) { folded++; continue; }
    if (r && r.foldKey && missingCols.has(r.foldKey) && !c.original) { folded++; continue; }
    const key = r ? r.id : "other";
    if (!buckets.has(key)) {
      buckets.set(key, r
        ? { id: r.id, kind: r.kind, title: r.title, explain: r.explain, guide: r.guide, rows: [] }
        : { id: "other", kind: SEVERITY_KIND[c.severity] || "info", title: "Other", explain: "Other items found while reading the file.", guide: null, rows: [] });
    }
    buckets.get(key).rows.push({
      row: c.sourceRow ?? null, sku: c.sku || "", original: c.original ?? "", new: c.new ?? "", message: c.message,
    });
  }
  const groups = [...buckets.values()];

  // Derived info (reads result.products only).
  const defaultTitle = [];
  let blankPriceVariants = 0, variants = 0;
  for (const p of products) {
    const vs = p.variants || [];
    variants += vs.length;
    for (const v of vs) if (v.price === null || v.price === undefined || v.price === "") blankPriceVariants++;
    if (vs.length === 1 && !Object.keys(vs[0].options || {}).length) {
      defaultTitle.push({ row: vs[0].sourceRow ?? null, sku: vs[0].sku || "", original: "", new: "", message: "Single variant with no options." });
    }
  }
  if (defaultTitle.length) {
    groups.push({ id: "default-title", kind: "info", derived: true,
      title: "Single-variant products (Shopify shows \"Default Title\")",
      explain: "A product with one variant and no options appears in Shopify with one variant called \"Default Title\". That is normal for a single-variant product.",
      rows: defaultTitle, guide: guide(G.zero, "Shopify: Default Title and $0.00 price") });
  }
  if (blankPriceVariants && !missingCols.has("price")) {
    fileLevel.push({ id: "blank-price-variants", severity: "info",
      title: `${pluralise(blankPriceVariants, "variant has", "variants have")} a blank price`,
      detail: "Variants with a blank price could be imported at $0.00 or rejected by the store, depending on the platform. Add the prices before importing." });
  }

  for (const g of groups) g.count = g.rows.length;
  groups.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || b.count - a.count);

  const sum = (kind) => groups.filter((g) => g.kind === kind && !g.derived).reduce((n, g) => n + g.count, 0);
  const needDecision = sum("decision");
  const autoFixed = sum("auto");
  const acceptedVariants = Number.isFinite(result.acceptedVariants) ? result.acceptedVariants : variants;

  let verdict;
  if (acceptedVariants === 0) verdict = "unreadable";
  else if (groups.some((g) => g.kind === "decision") || fileLevel.some((f) => f.severity === "attention")) verdict = "needs-decision";
  else if (groups.some((g) => g.kind === "auto")) verdict = "fixes-only";
  else verdict = "clean";

  return {
    totals: {
      sourceRows: result.sourceRows || 0, products: products.length, variants: acceptedVariants,
      needDecision, autoFixed, leftOut: result.quarantined || 0, duplicatesRemoved: result.duplicatesRemoved || 0,
    },
    verdict, fileLevel, groups,
    foldedChanges: folded,
  };
}

export const PROBLEM_LIST_HEADERS = ["kind", "issue", "row", "sku", "original", "new", "message"];

const cellOf = (v) => escapeReportCell(v === null || v === undefined ? "" : String(v));

// Rows for the free problem-list CSV. Every cell goes through escapeReportCell.
export function checkToCsvRows(check) {
  const out = [];
  for (const f of check.fileLevel) {
    out.push({ kind: cellOf("file"), issue: cellOf(f.title), row: "", sku: "", original: "", new: "", message: cellOf(f.detail) });
  }
  for (const g of check.groups) {
    const kind = g.kind === "decision" ? "needs your decision" : g.kind === "auto" ? "fixed automatically" : "info";
    for (const r of g.rows) {
      out.push({ kind: cellOf(kind), issue: cellOf(g.title), row: cellOf(r.row), sku: cellOf(r.sku),
        original: cellOf(r.original), new: cellOf(r.new), message: cellOf(r.message) });
    }
  }
  return out;
}

export function checkToCsv(check) {
  return toCsv(PROBLEM_LIST_HEADERS, checkToCsvRows(check));
}
