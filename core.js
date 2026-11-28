// ImportReady core: a faithful JavaScript port of importready.py (the tested Python CLI).
// Pure functions, no DOM, no network. Runs in the browser and in Node (for tests).

export const SCHEMA_DATE = "2026-11-19";

// Errors whose message is written for the merchant and safe to show as-is.
export class UserFacingError extends Error {}
export const SCHEMA_SOURCE = "https://help.shopify.com/en/manual/products/import-export/using-csv";

export const SHOPIFY_HEADERS_CURRENT = [
  "Title", "URL handle", "Description", "Vendor", "Product category", "Type", "Tags",
  "Published on online store", "Status", "SKU", "Option1 name", "Option1 value",
  "Option2 name", "Option2 value", "Option3 name", "Option3 value", "Price", "Charge tax",
  "Inventory tracker", "Inventory quantity", "Continue selling when out of stock",
  "Weight value (grams)", "Weight unit for display", "Requires shipping", "Fulfillment service",
  "Product image URL", "Image position", "Image alt text", "Variant image URL", "Gift card",
];

export const SHOPIFY_HEADERS_CLASSIC = [
  "Handle", "Title", "Body (HTML)", "Vendor", "Product Category", "Type", "Tags", "Published",
  "Option1 Name", "Option1 Value", "Option2 Name", "Option2 Value", "Option3 Name", "Option3 Value",
  "Variant SKU", "Variant Grams", "Variant Inventory Tracker", "Variant Inventory Qty",
  "Variant Inventory Policy", "Variant Fulfillment Service", "Variant Price",
  "Variant Requires Shipping", "Variant Taxable", "Image Src", "Image Position", "Image Alt Text",
  "Variant Image", "Gift Card", "Status",
];

const CLASSIC_FIELD_MAP = {
  "Title": "Title", "URL handle": "Handle", "Description": "Body (HTML)", "Vendor": "Vendor",
  "Product category": "Product Category", "Type": "Type", "Tags": "Tags",
  "Published on online store": "Published", "Status": "Status", "SKU": "Variant SKU",
  "Option1 name": "Option1 Name", "Option1 value": "Option1 Value", "Option2 name": "Option2 Name",
  "Option2 value": "Option2 Value", "Option3 name": "Option3 Name", "Option3 value": "Option3 Value",
  "Price": "Variant Price", "Charge tax": "Variant Taxable", "Inventory tracker": "Variant Inventory Tracker",
  "Inventory quantity": "Variant Inventory Qty", "Continue selling when out of stock": "Variant Inventory Policy",
  "Weight value (grams)": "Variant Grams", "Requires shipping": "Variant Requires Shipping",
  "Fulfillment service": "Variant Fulfillment Service", "Product image URL": "Image Src",
  "Image position": "Image Position", "Image alt text": "Image Alt Text", "Variant image URL": "Variant Image",
  "Gift card": "Gift Card",
};

export const WOO_HEADERS = [
  "Type", "SKU", "Name", "Published", "Is featured?", "Visibility in catalog",
  "Short description", "Description", "Tax status", "In stock?", "Stock",
  "Backorders allowed?", "Sold individually?", "Weight (kg)",
  "Allow customer reviews?", "Regular price", "Categories", "Tags", "Images",
  "Parent", "Position",
  "Attribute 1 name", "Attribute 1 value(s)", "Attribute 1 visible", "Attribute 1 global", "Attribute 1 default",
  "Attribute 2 name", "Attribute 2 value(s)", "Attribute 2 visible", "Attribute 2 global", "Attribute 2 default",
  "Attribute 3 name", "Attribute 3 value(s)", "Attribute 3 visible", "Attribute 3 global", "Attribute 3 default",
];

export const FIELD_ALIASES = {
  title: ["title", "item name", "product name", "name", "product", "item", "item title", "product title"],
  sku: ["sku", "sku #", "sku#", "item sku", "variant sku", "item number", "item no", "item #", "style number",
    "style no", "code", "product code", "article", "article number"],
  price: ["price", "price usd", "retail", "retail price", "unit price", "sale price", "list price", "msrp", "regular price"],
  qty: ["qty", "qty on hand", "quantity", "stock", "inventory", "inventory qty", "qty onhand", "on hand",
    "qty available", "available", "units"],
  weight: ["wt", "weight", "weight g", "weight grams", "weight kg", "weight lb", "weight lbs", "weight oz", "weight kgs", "net weight", "item weight",
    "shipping weight"],
  description: ["description", "desc", "body", "body html", "details", "product description", "long description"],
  vendor: ["vendor", "brand", "supplier", "manufacturer", "maker", "brands"],
  image: ["image url", "image src", "product image url", "image", "images", "pic", "pics", "photo", "photos",
    "picture", "image link", "img", "img url"],
  handle: ["handle", "url handle", "product handle", "slug", "url slug"],
  type: ["type", "product type", "category", "product category", "item type", "categories"],
  tags: ["tags", "tag", "keywords"],
  color: ["color", "colour", "option1", "option 1"],
  size: ["size", "option2", "option 2"],
  material: ["material", "fabric"],
  options_combined: ["color / size", "colour / size", "size / color", "size / colour", "size/color", "color/size",
    "colour/size", "size/colour", "color size", "size color", "options", "variant", "variants", "option",
    "variant options", "attributes"],
};
const ALL_ALIASES = new Set(Object.values(FIELD_ALIASES).flat());

const SIZE_WORDS = {
  xxs: "XXS", xs: "XS", s: "S", m: "M", l: "L", xl: "XL", xxl: "XXL", "2xl": "XXL", "3xl": "XXXL",
  xxxl: "XXXL", os: "One Size", small: "S", medium: "M", large: "L", "extra small": "XS", "x-small": "XS",
  "x small": "XS", "extra large": "XL", "x-large": "XL", "x large": "XL", "one size": "One Size",
  onesize: "One Size", "one-size": "One Size", osfa: "One Size",
};
const MATERIAL_WORDS = new Set(["stainless", "steel", "cotton", "wool", "leather", "plastic", "ceramic", "glass",
  "wood", "linen", "silk", "polyester", "nylon", "canvas", "metal", "aluminum", "aluminium", "brass", "rubber",
  "fleece", "denim"]);

const LB_TO_G = 453.59237, OZ_TO_G = 28.349523125, KG_TO_G = 1000.0;
const UNIT_RE = /^\s*([0-9]+(?:[.][0-9]+)?)\s*(lb|lbs|pound|pounds|oz|ounce|ounces|kg|kgs|kilogram|kilograms|g|gram|grams)?\s*$/i;
const QTY_RE = /^\s*([0-9]+(?:[.][0-9]+)?)\s*(?:pcs?|pieces?|units?|ea|each)?\s*$/i;
const SIZE_TAIL_RE = /^(.*?)(?:\s*[-/]\s*|\s+)(xxl|xl|xs|s|m|l|xxxs|xxs|small|medium|large|one size|onesize)\s*$/i;

// Python's round(): ties go to the even integer.
export function roundHalfEven(x) {
  const f = Math.floor(x);
  const diff = x - f;
  if (diff > 0.5) return f + 1;
  if (diff < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

// Python-style str() for cell values (floats that are whole print without .0).
export function s(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    if (Number.isInteger(value)) return String(value);
    return String(value).trim();
  }
  if (typeof value === "boolean") return value ? "True" : "False";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).trim();
}

export function normHeader(value) {
  let text = s(value).toLowerCase();
  text = text.replace(/#/g, " # ");
  text = text.replace(/[_.]+/g, " ");
  text = text.replace(/[()[\]{}]/g, " ");
  return text.replace(/\s+/g, " ").trim();
}

// Python's str.islower(): at least one cased letter and no uppercase letters.
function pyIsLower(text) {
  return text === text.toLowerCase() && text !== text.toUpperCase();
}

function pyTitleToken(token) {
  return token ? token.slice(0, 1).toUpperCase() + token.slice(1).toLowerCase() : token;
}

const UNIT_SUFFIXES = ["oz", "lb", "lbs", "g", "kg", "ml", "mm", "cm", "in", "ft", "pk", "pc", "pcs", "ct", "st", "nd", "rd", "th"];
const UNIT_TOKEN_RE = new RegExp(`^(\\d+)(${UNIT_SUFFIXES.join("|")})$`);
const ACRONYMS = new Set(["usb", "led", "lcd", "hdmi", "uv", "usa", "ac", "dc", "gps", "rgb", "pvc", "bpa", "spf", "id", "tv",
  "pc", "cd", "dvd", "mp3", "aa", "aaa", "eu", "uk", "us", "diy", "xl", "xxl", "xs", "xxs", "xxxl"]);

// Title-case only names typed in ALL CAPS or all lowercase; keep mixed-case names (iPhone, USB-C) as written.
export function titleCaseName(text) {
  const raw = s(text);
  if (!raw) return "";
  const letters = [...raw].filter((c) => c.toLowerCase() !== c.toUpperCase());
  const uniform = letters.length > 0 && (letters.every((c) => c === c.toUpperCase()) || letters.every((c) => c === c.toLowerCase()));
  if (!uniform) return raw.split(/\s+/).filter(Boolean).join(" ");
  const parts = [];
  raw.split(/\s+/).filter(Boolean).forEach((token, i) => {
    const low = token.toLowerCase();
    let m = low.match(UNIT_TOKEN_RE);
    if (m) { parts.push(m[1] + m[2]); return; }
    m = low.match(/^(\d+)([a-z]{1,3})$/);
    if (m) { parts.push(m[1] + m[2].toUpperCase()); return; }
    if (["oz", "lb", "lbs", "g", "kg", "ml", "mm", "cm"].includes(low)) { parts.push(low); return; }
    if (ACRONYMS.has(low)) { parts.push(token.toUpperCase()); return; }
    if (["and", "or", "of", "the", "for", "with", "a", "an"].includes(low) && i > 0) { parts.push(low); return; }
    parts.push(pyTitleToken(token));
  });
  return parts.join(" ");
}

export function makeHandle(title) {
  let slug = titleCaseName(title).toLowerCase();
  slug = slug.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug.replace(/-{2,}/g, "-");
}

const pyRepr = (v) => (v.includes("'") && !v.includes('"') ? `"${v}"` : `'${v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`);

const CURRENCY_MARK_RE = /usd|us\$|cad|aud|gbp|eur|€|£|\$/gi;

// Parse a price without converting currencies. Accepts US style (1,299.00) and European style
// (1.299,00 / 19,99). Values whose separator could mean either thousands or decimals
// (e.g. "€1,299" or "€1.299") are flagged, never guessed. Mirrors importready.parse_price_detail.
export function parsePriceDetail(value) {
  const out = { price: null, error: null, currency: null, decimalComma: false, decimals: 0 };
  const raw = s(value);
  if (raw === "") { out.error = "missing price"; return out; }
  const marks = new Set();
  for (const m of raw.matchAll(CURRENCY_MARK_RE)) {
    const u = m[0].toUpperCase();
    marks.add({ "$": "USD", "US$": "USD", "€": "EUR", "£": "GBP" }[u] || u);
  }
  if (marks.size > 1) { out.error = `mixed currency marks in price ${pyRepr(raw)}`; return out; }
  const currency = marks.size ? [...marks][0] : null;
  out.currency = currency;
  let body = raw.replace(CURRENCY_MARK_RE, "").replace(/\u00a0/g, " ").trim();
  // A space is only accepted as a thousands separator ("1 299,00"); "12 50" stays unparsed.
  if (/^[0-9]{1,3}(?: [0-9]{3})+(?:[.,][0-9]+)?$/.test(body)) body = body.replace(/ /g, "");
  const foreign = currency !== null && currency !== "USD";
  const ambiguous = (what) => `ambiguous price ${pyRepr(raw)}: the ${what} could be a thousands separator or a ${what === "dot" ? "decimal point" : "decimal comma"}; not guessed`;
  let number = null;
  if (/^[0-9]+$/.test(body)) number = body;
  else if (/^[0-9]+\.[0-9]+$/.test(body)) {
    if (foreign && /^[0-9]{1,3}\.[0-9]{3}$/.test(body)) { out.error = ambiguous("dot"); return out; }
    number = body;
  } else if (/^[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?$/.test(body)) {
    if (foreign && !body.includes(".")) { out.error = ambiguous("comma"); return out; }
    number = body.replace(/,/g, "");
  } else if (/^[0-9]+,[0-9]{1,2}$/.test(body)) {
    number = body.replace(",", "."); out.decimalComma = true;
  } else if (/^[0-9]{1,3}(?:\.[0-9]{3})+,[0-9]+$/.test(body)) {
    number = body.replace(/\./g, "").replace(",", "."); out.decimalComma = true;
  } else if (/^[0-9]{1,3}(?:\.[0-9]{3}){2,}$/.test(body)) {
    number = body.replace(/\./g, "");
  } else if (/^[0-9]+,[0-9]{3,}$/.test(body)) {
    out.error = ambiguous("comma"); return out;
  }
  if (number === null) { out.error = `could not parse price ${pyRepr(raw)}`; return out; }
  out.decimals = number.includes(".") ? number.split(".")[1].length : 0;
  out.price = roundMoneyHalfUp(number);
  return out;
}

export function parsePrice(value) {
  const d = parsePriceDetail(value);
  return [d.price, d.error];
}

// Decimal-string rounding to cents, half-up (matches Python Decimal ROUND_HALF_UP; avoids float drift).
export function roundMoneyHalfUp(numStr) {
  const [intPart, frac = ""] = numStr.split(".");
  const cents = BigInt(intPart || "0") * 100n + BigInt((frac + "00").slice(0, 2));
  const up = (frac[2] || "0") >= "5" ? 1n : 0n;
  const total = cents + up;
  const whole = total / 100n, rem = total % 100n;
  return `${whole}.${rem.toString().padStart(2, "0")}`;
}

export function parseQty(value) {
  const raw = s(value);
  if (raw === "") return [null, "missing quantity"];
  const match = raw.match(QTY_RE);
  if (!match) return [null, `could not parse quantity ${pyRepr(raw)}`];
  const number = parseFloat(match[1]);
  if (!Number.isInteger(number)) return [null, `fractional quantity ${pyRepr(raw)} not assumed`];
  return [number, null];
}

function pyFloatStr(x) {
  return Number.isInteger(x) ? x.toFixed(1) : String(x);
}

export function parseWeightToGrams(value) {
  const raw = s(value);
  if (raw === "") return [null, "missing weight", ""];
  const match = raw.match(UNIT_RE);
  if (!match) return [null, `could not parse weight ${pyRepr(raw)}`, ""];
  const amount = parseFloat(match[1]);
  const unit = (match[2] || "").toLowerCase();
  if (["", "g", "gram", "grams"].includes(unit)) {
    const grams = roundHalfEven(amount);
    let note = unit ? "" : "weight had no unit; treated as grams";
    if (amount !== grams) note = (note ? note + "; " : "") + `rounded ${pyFloatStr(amount)} to ${grams} g`;
    return [grams, null, note];
  }
  let factor = null;
  if (["kg", "kgs", "kilogram", "kilograms"].includes(unit)) factor = KG_TO_G;
  else if (["oz", "ounce", "ounces"].includes(unit)) factor = OZ_TO_G;
  else if (["lb", "lbs", "pound", "pounds"].includes(unit)) factor = LB_TO_G;
  if (factor === null) return [null, `unsupported weight unit in ${pyRepr(raw)}`, ""];
  const grams = roundHalfEven(amount * factor);
  return [grams, null, `converted ${raw} to ${grams} g`];
}

export function normalizeSize(token) {
  const key = s(token).toLowerCase().replace(/\s+/g, " ");
  return Object.prototype.hasOwnProperty.call(SIZE_WORDS, key) ? SIZE_WORDS[key] : null;
}

function classifyOptionToken(token) {
  const raw = s(token);
  const sized = normalizeSize(raw);
  if (sized) return ["Size", sized];
  const low = raw.toLowerCase().replace(/\s+/g, " ");
  if (MATERIAL_WORDS.has(low)) return ["Material", titleCaseName(raw)];
  return ["Color", titleCaseName(raw)];
}

function splitOnce(str, sep) {
  const i = str.indexOf(sep);
  return i < 0 ? [str] : [str.slice(0, i), str.slice(i + sep.length)];
}

export function splitCombinedOptions(value) {
  const raw = s(value);
  if (!raw) return {};
  let parts = [];
  for (const sep of [" / ", "/", " - ", " – ", ", "]) {
    if (raw.includes(sep)) {
      parts = splitOnce(raw, sep).map((p) => p.trim());
      if (parts.every(Boolean)) break;
      parts = [];
    }
  }
  if (!parts.length) {
    const m = raw.match(SIZE_TAIL_RE);
    if (m && m[1].trim()) parts = [m[1].trim(), m[2].trim()];
  }
  if (parts.length === 2) {
    const [n1, v1] = classifyOptionToken(parts[0]);
    let [n2, v2] = classifyOptionToken(parts[1]);
    if (n1 === n2) n2 = "Style";
    return { [n1]: v1, [n2]: v2 };
  }
  const [name, val] = classifyOptionToken(raw);
  return { [name]: val };
}

export function looksLikeUrl(value) {
  try {
    const u = new URL(value);
    return (u.protocol === "http:" || u.protocol === "https:") && !!u.host;
  } catch {
    return false;
  }
}

export function escapeReportCell(value) {
  if (value && ["=", "+", "-", "@", "\t", "\r", "\n"].includes(value[0])) {
    if (/^-\s*[0-9.,]+$/.test(value)) return value;
    return "'" + value;
  }
  return value;
}

export function formulaLike(value) {
  if (!value) return false;
  if (["=", "+", "@"].includes(value[0])) return true;
  return value[0] === "-" && !/^-\s*[0-9.,]+$/.test(value);
}

export function headerWeightUnit(headers, mapping) {
  const idx = mapping.weight;
  if (idx === undefined || idx >= headers.length) return "";
  const words = new Set(normHeader(headers[idx]).split(" "));
  const any = (list) => list.some((w) => words.has(w));
  if (any(["kg", "kgs", "kilogram", "kilograms"])) return "kg";
  if (any(["lb", "lbs", "pound", "pounds"])) return "lb";
  if (any(["oz", "ounce", "ounces"])) return "oz";
  if (any(["g", "gram", "grams"])) return "g";
  return "";
}

function scoreHeaderRow(cells) {
  const norms = cells.filter((c) => s(c)).map(normHeader);
  if (!norms.length) return 0;
  let score = norms.filter((n) => ALL_ALIASES.has(n)).length;
  for (const key of ["sku", "price", "title", "item name", "product name"]) if (norms.includes(key)) score += 2;
  return score;
}

export function detectHeaderRow(rows) {
  let bestI = 0, best = -1;
  rows.slice(0, 40).forEach((row, i) => {
    const score = scoreHeaderRow(row);
    if (score > best) { best = score; bestI = i; }
  });
  if (best < 3) {
    throw new UserFacingError("Could not find a product header row. The file needs columns such as a product name, SKU and price.");
  }
  return bestI;
}

export function pickSheet(sheets) {
  // sheets: [{name, rows}] -> chosen {name, rows}
  let bestName = null, best = -1;
  for (const sh of sheets) {
    if (["instructions", "readme", "notes", "cover"].includes(sh.name.toLowerCase())) continue;
    const preview = sh.rows.slice(0, 26);
    let score;
    try { score = scoreHeaderRow(preview[detectHeaderRow(preview)]); } catch { score = -1; }
    if (score > best) { best = score; bestName = sh.name; }
  }
  if (bestName === null || best < 3) return sheets[0];
  return sheets.find((x) => x.name === bestName);
}

export function mapColumns(headers) {
  const mapping = {};
  const norms = headers.map(normHeader);
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    for (let i = 0; i < norms.length; i++) {
      if (aliases.includes(norms[i])) { mapping[field] = i; break; }
    }
  }
  if (!("title" in mapping)) {
    throw new UserFacingError("Could not find a product name column (for example 'Item name' or 'Title').");
  }
  return mapping;
}

const cell = (row, mapping, f) => {
  const idx = mapping[f];
  if (idx === undefined || idx >= row.length) return "";
  return s(row[idx]);
};

const change = (severity, sourceRow, sku, field, original, newv, message) =>
  ({ severity, sourceRow, sku, field, original, new: newv, message });

const sortedOptsKey = (o) => JSON.stringify(Object.entries(o).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));

export function convertRows(rows, mapping, headerRowIndex, defaults = {}) {
  const changes = [];
  const variants = [];
  const seen = new Map();
  const skuFirst = new Map();
  let duplicatesRemoved = 0, quarantined = 0, sourceCount = 0;

  for (let r = headerRowIndex + 1; r < rows.length; r++) {
    const row = rows[r];
    const sourceRow = r + 1;
    if (!row.some((c) => s(c))) continue;
    sourceCount++;
    const g = (f) => cell(row, mapping, f);
    const rawTitle = g("title"), rawSku = g("sku"), rawPrice = g("price"), rawQty = g("qty");
    const rawWeight = g("weight"), rawDesc = g("description"), rawVendor = g("vendor"), rawImage = g("image");
    const rawHandle = g("handle"), rawType = g("type"), rawTags = g("tags"), rawColor = g("color");
    const rawSize = g("size"), rawMaterial = g("material"), rawCombined = g("options_combined");

    if (!rawTitle) {
      quarantined++;
      changes.push(change("attention", sourceRow, rawSku, "title", rawTitle, "", "Row has no product title and was left out. Title is required."));
      continue;
    }
    const title = titleCaseName(rawTitle);
    if (title !== rawTitle) changes.push(change("fix", sourceRow, rawSku, "title", rawTitle, title, "Title casing normalized."));

    const sku = rawSku;
    if (!sku) changes.push(change("attention", sourceRow, "", "sku", "", "", "Blank SKU. Row is included, but the store may reject or auto-assign an ID."));

    const pd = parsePriceDetail(rawPrice);
    const price = pd.price, priceErr = pd.error;
    const foreign = pd.currency !== null && pd.currency !== "USD";
    if (priceErr) changes.push(change("attention", sourceRow, sku, "price", rawPrice, "", priceErr + ". Price was left blank; nothing was invented."));
    else {
      if (foreign) changes.push(change("attention", sourceRow, sku, "price", rawPrice, price || "",
        `Price was marked ${pd.currency}. The currency mark was removed and the amount kept as ${price}, but no currency conversion was done. Please confirm it is right for your store's currency.`));
      if (pd.decimalComma) changes.push(change("fix", sourceRow, sku, "price", rawPrice, price || "", "Decimal comma read as a decimal point (European number format)."));
      if (!foreign && !pd.decimalComma && rawPrice !== price) changes.push(change("fix", sourceRow, sku, "price", rawPrice, price || "", "Dollar sign / USD label removed. No currency conversion was done."));
    }
    if (price !== null) {
      if (pd.decimals > 2) changes.push(change("attention", sourceRow, sku, "price", rawPrice, price, "Price had more than 2 decimals and was rounded. Please confirm."));
      if (price === "0.00") changes.push(change("attention", sourceRow, sku, "price", rawPrice, price, "Price is 0.00, so the product would be free. Please confirm."));
    }

    const [qty, qtyErr] = parseQty(rawQty);
    if (qtyErr) changes.push(change("attention", sourceRow, sku, "qty", rawQty, "", qtyErr + ". Quantity was left blank; zero was not assumed."));
    else if (s(rawQty) !== String(qty)) changes.push(change("fix", sourceRow, sku, "qty", rawQty, String(qty), "Quantity normalized to a whole number."));

    const headerUnit = headerWeightUnit(rows[headerRowIndex], mapping);
    let weightForParse = rawWeight, unitFromHeader = false;
    if (headerUnit && rawWeight && /^\s*[0-9]+(?:[.][0-9]+)?\s*$/.test(rawWeight)) {
      weightForParse = `${rawWeight.trim()} ${headerUnit}`;
      unitFromHeader = true;
    }
    let [grams, weightErr, weightNote] = parseWeightToGrams(weightForParse);
    if (unitFromHeader && weightNote) weightNote += ` (unit ${headerUnit} taken from the column header)`;
    if (weightErr) changes.push(change("attention", sourceRow, sku, "weight", rawWeight, "", weightErr + ". Weight was left blank."));
    else if (weightNote) {
      const noUnit = weightNote.includes("had no unit");
      changes.push(change(noUnit ? "attention" : "fix", sourceRow, sku, "weight", rawWeight, grams !== null ? String(grams) : "", weightNote + (noUnit ? ". Please confirm the unit." : ".")));
    }

    if (grams !== null && /\b\d+\s*oz\b/i.test(rawTitle) && /\b\d+\s*oz\b/i.test(rawWeight)) {
      changes.push(change("attention", sourceRow, sku, "weight", rawWeight, String(grams), "Weight looks the same as a capacity in the title (oz). Treated as weight; please confirm."));
    }

    for (const [fname, fval] of [["title", rawTitle], ["sku", rawSku], ["vendor", rawVendor], ["description", rawDesc], ["tags", rawTags], ["type", rawType], ["options", rawCombined], ["color", rawColor], ["size", rawSize], ["material", rawMaterial]]) {
      if (formulaLike(fval)) changes.push(change("attention", sourceRow, rawSku, fname, fval, fval, "Starts with a character spreadsheet apps may run as a formula. Kept as-is in the import file; be careful opening that file in Excel."));
    }

    // Brand and type names are only re-cased when typed all lowercase; IBM, H&M and NorthLine stay as written.
    const vendor = rawVendor ? (pyIsLower(rawVendor) ? titleCaseName(rawVendor) : rawVendor) : s(defaults.vendor || "");
    if (rawVendor && vendor !== rawVendor) changes.push(change("fix", sourceRow, sku, "vendor", rawVendor, vendor, "Vendor name casing normalized."));

    const description = rawDesc;
    const productType = pyIsLower(rawType) ? titleCaseName(rawType) : rawType;
    const tags = rawTags;

    let image = rawImage;
    if (image && !looksLikeUrl(image)) {
      changes.push(change("attention", sourceRow, sku, "image", image, "", "Image value is not a public http(s) URL and was left out. No image was invented."));
      image = "";
    }
    if (!image) changes.push(change("attention", sourceRow, sku, "image", rawImage, "", "Missing product image URL."));

    const options = {};
    if (rawCombined) {
      Object.assign(options, splitCombinedOptions(rawCombined));
      const pretty = Object.entries(options).map(([k, v]) => `${k}=${v}`).join(", ");
      if (pretty && pretty !== rawCombined) changes.push(change("fix", sourceRow, sku, "options", rawCombined, pretty, "Combined size/color cell split into separate options."));
    }
    if (rawColor) options.Color = titleCaseName(rawColor);
    if (rawSize) options.Size = normalizeSize(rawSize) || titleCaseName(rawSize);
    if (rawMaterial) options.Material = titleCaseName(rawMaterial);

    const handle = rawHandle ? makeHandle(rawHandle) : makeHandle(title);
    if (!rawHandle) changes.push(change("fix", sourceRow, sku, "handle", "", handle, "Handle generated from the product title."));

    const rec = { sourceRow, sku, title, handle, description, vendor, productType, tags, price, qty, grams,
      weightOriginal: rawWeight, options, image, suppliedHandle: rawHandle };

    const fp = JSON.stringify([rec.sku.toLowerCase(), rec.title.toLowerCase(), rec.price, rec.qty, rec.grams, sortedOptsKey(rec.options), rec.image, rec.description, rec.vendor, rec.tags, rec.productType]);
    if (seen.has(fp)) {
      duplicatesRemoved++;
      changes.push(change("fix", sourceRow, sku, "row", "", "", `Duplicate of source row ${seen.get(fp)} was removed. SKU was not renamed.`));
      continue;
    }
    seen.set(fp, sourceRow);

    const skuKey = sku.toLowerCase();
    if (sku && skuFirst.has(skuKey)) {
      // Exact duplicates were already removed above, so any repeat of a SKU differs somewhere.
      const prior = skuFirst.get(skuKey);
      changes.push(change("attention", sourceRow, sku, "sku", sku, sku, `SKU also appears on source row ${prior.sourceRow} with different values. The first row was kept; this row was left out. SKU was not renamed.`));
      quarantined++;
      continue;
    }
    if (sku && !skuFirst.has(skuKey)) skuFirst.set(skuKey, rec);
    variants.push(rec);
  }

  const products = groupProducts(variants, changes);
  quarantined += changes.filter((c) => c.message.startsWith("Same option combination as SKU") || c.message.startsWith("Same product name as row")).length;
  // A variant missing several option values gets one message per value but is one row left out.
  quarantined += new Set(changes.filter((c) => c.message.startsWith("This variant has no value for")).map((c) => c.sourceRow)).size;
  return {
    products, changes, sourceRows: sourceCount,
    acceptedVariants: products.reduce((n, p) => n + p.variants.length, 0),
    duplicatesRemoved, quarantined, mapping: {}, sheet: "", headerRow: headerRowIndex + 1, warnings: [],
  };
}

function groupProducts(variants, changes) {
  const groups = new Map();
  for (const rec of variants) {
    if (!groups.has(rec.handle)) groups.set(rec.handle, []);
    groups.get(rec.handle).push(rec);
  }
  const products = [];
  const used = new Set();
  for (const [key, family] of groups) {
    let handle = key || "product";
    const base = handle;
    const titles = new Set(family.map((v) => v.title.toLowerCase()));
    if (titles.size > 1) {
      const byTitle = new Map();
      for (const v of family) {
        const k = v.title.toLowerCase();
        if (!byTitle.has(k)) byTitle.set(k, []);
        byTitle.get(k).push(v);
      }
      let n = 2;
      for (const items of byTitle.values()) {
        let h = items[0].handle;
        if (used.has(h)) {
          h = `${base}-${n}`; n++;
          for (const it of items) it.handle = h;
          changes.push(change("fix", items[0].sourceRow, items[0].sku, "handle", base, h, "Handle collision between different product titles; a suffix was added."));
        }
        used.add(h);
        const product = productFromFamily(h, items, changes);
        if (product.variants.length) products.push(product);
      }
      continue;
    }
    if (used.has(handle)) {
      handle = `${base}-2`;
      for (const it of family) it.handle = handle;
      changes.push(change("fix", family[0].sourceRow, family[0].sku, "handle", base, handle, "Handle collision; a suffix was added."));
    }
    used.add(handle);
    const product = productFromFamily(handle, family, changes);
    if (product.variants.length) products.push(product);
  }
  return products;
}

function pyDictStr(pairs) {
  return "{" + pairs.map(([k, v]) => `${pyRepr(k)}: ${pyRepr(v)}`).join(", ") + "}";
}

function productFromFamily(handle, family, changes) {
  const first = family[0];
  let names = [];
  for (const v of family) for (const n of Object.keys(v.options)) if (!names.includes(n)) names.push(n);
  if (names.length > 3) {
    changes.push(change("attention", first.sourceRow, first.sku, "options", names.join(","), "",
      "More than three option dimensions were found. Shopify allows three; extra names need a decision. Only the first three were written."));
    names = names.slice(0, 3);
    for (const v of family) v.options = Object.fromEntries(Object.entries(v.options).filter(([k]) => names.includes(k)));
  }
  const missing = new Set();
  for (const v of family) {
    for (const n of names) {
      if (!v.options[n]) {
        changes.push(change("attention", v.sourceRow, v.sku, "options", "", "", `This variant has no value for ${n}, and Shopify needs one on every variant. It was left out rather than guessed; add the value and run the file again.`));
        missing.add(v);
      }
    }
    v.handle = handle;
  }
  const seenOpts = new Map();
  const kept = [];
  for (const v of family) {
    if (missing.has(v)) continue;
    const tup = names.map((n) => [n, v.options[n] || ""]);
    const key = JSON.stringify(tup);
    if (seenOpts.has(key)) {
      const p = seenOpts.get(key);
      const msg = names.length
        ? `Same option combination as SKU ${p.sku} (row ${p.sourceRow}). This row was left out rather than overwriting the first.`
        : `Same product name as row ${p.sourceRow} with no size, color or other option to tell them apart. This row was left out rather than overwriting the first.`;
      changes.push(change("attention", v.sourceRow, v.sku, "options", pyDictStr(tup), "", msg));
      continue;
    }
    seenOpts.set(key, v);
    kept.push(v);
  }
  return { handle, title: first.title, description: first.description, vendor: first.vendor,
    productType: first.productType, tags: first.tags, variants: kept };
}

const boolUpper = (b) => (b ? "TRUE" : "FALSE");

export function shopifyRows(result, defaults = {}) {
  const status = String(defaults.status ?? "draft");
  const published = !!defaults.published;
  const rows = [];
  for (const product of result.products) {
    let names = [];
    for (const v of product.variants) for (const n of Object.keys(v.options)) if (!names.includes(n)) names.push(n);
    const simple = product.variants.length === 1 && !names.length;
    // Note: we do not mutate the shared result (the Python CLI does); Title/Default Title is local here.
    const optsOf = (v) => (simple ? { Title: "Default Title" } : v.options);
    if (simple) names = ["Title"];
    const positions = new Map();
    let nextPos = 1;
    const emitted = new Set();
    product.variants.forEach((variant, i) => {
      if (variant.image && !positions.has(variant.image)) positions.set(variant.image, nextPos++);
      const row = Object.fromEntries(SHOPIFY_HEADERS_CURRENT.map((h) => [h, ""]));
      row["URL handle"] = product.handle;
      if (i === 0) {
        row.Title = product.title;
        row.Description = product.description;
        row.Vendor = product.vendor;
        row.Type = product.productType;
        row.Tags = product.tags;
        row["Published on online store"] = boolUpper(published);
        row.Status = status;
        row["Gift card"] = "FALSE";
        names.slice(0, 3).forEach((n, k) => { row[`Option${k + 1} name`] = n; });
      }
      row.SKU = variant.sku;
      const opts = optsOf(variant);
      names.slice(0, 3).forEach((n, k) => { row[`Option${k + 1} value`] = opts[n] || ""; });
      row.Price = variant.price || "";
      row["Charge tax"] = "TRUE";
      row["Inventory tracker"] = "shopify";
      row["Inventory quantity"] = variant.qty === null ? "" : String(variant.qty);
      row["Continue selling when out of stock"] = "DENY";
      row["Weight value (grams)"] = variant.grams === null ? "" : String(variant.grams);
      row["Weight unit for display"] = "g";
      row["Requires shipping"] = "TRUE";
      row["Fulfillment service"] = "manual";
      if (variant.image) {
        if (!emitted.has(variant.image)) {
          row["Product image URL"] = variant.image;
          row["Image position"] = String(positions.get(variant.image));
          const opt = names.length ? opts[names[0]] || "" : "";
          row["Image alt text"] = `${product.title} ${opt}`.trim();
          emitted.add(variant.image);
        }
        row["Variant image URL"] = variant.image;
      }
      rows.push(row);
    });
  }
  return rows;
}

export function toClassicRow(current) {
  const classic = Object.fromEntries(SHOPIFY_HEADERS_CLASSIC.map((h) => [h, ""]));
  for (const [name, value] of Object.entries(current)) {
    const cn = CLASSIC_FIELD_MAP[name];
    if (!cn) continue;
    classic[cn] = name === "Continue selling when out of stock" ? (value.toUpperCase() === "DENY" ? "deny" : "continue") : value;
  }
  return classic;
}

const unique = (vals) => vals.filter((v, i) => v && vals.indexOf(v) === i);

export function gramsToKg(grams) {
  if (grams === null || grams === undefined) return "";
  return (grams / 1000).toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
}

// WooCommerce only auto-maps "Weight (<store unit>)", so the column and values follow the store's unit.
export const WOO_WEIGHT_UNITS = { kg: 1000, g: 1, lbs: 453.59237, oz: 28.349523125 };
export function gramsToUnit(grams, unit) {
  if (grams === null || grams === undefined) return "";
  if (unit === "kg") return gramsToKg(grams);
  // Grams are whole numbers, so 2 decimals avoids noise like 1 lb -> 454 g -> 1.001 lb.
  if (unit === "g") return String(grams);
  return (grams / WOO_WEIGHT_UNITS[unit]).toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}
export function wooHeaders(unit = "kg") {
  return WOO_HEADERS.map((h) => (h === "Weight (kg)" ? `Weight (${unit})` : h));
}

export function wooRows(result, defaults = {}) {
  const published = String(defaults.woocommerce_published ?? -1);
  const unit = defaults.weightUnit || "kg";
  const wKey = `Weight (${unit})`;
  const rows = [];
  let position = 0;
  for (const product of result.products) {
    const names = [];
    for (const v of product.variants) for (const n of Object.keys(v.options)) if (!names.includes(n) && n !== "Title") names.push(n);
    const variable = product.variants.length > 1;
    const images = [];
    for (const v of product.variants) if (v.image && !images.includes(v.image)) images.push(v.image);
    const blank = () => Object.fromEntries(WOO_HEADERS.map((h) => [h, ""]));
    if (!variable) {
      const v = product.variants[0];
      position++;
      const row = Object.assign(blank(), {
        "Type": "simple", "SKU": v.sku, "Name": product.title, "Published": published, "Is featured?": "0",
        "Visibility in catalog": "visible", "Description": product.description, "Tax status": "taxable",
        "In stock?": (v.qty || 0) > 0 ? "1" : "0", "Stock": v.qty === null ? "" : String(v.qty),
        "Backorders allowed?": "0", "Sold individually?": "0", [wKey]: gramsToUnit(v.grams, unit),
        "Allow customer reviews?": "1", "Regular price": v.price || "", "Tags": product.tags, "Images": v.image,
        "Position": String(position),
      });
      names.slice(0, 3).forEach((n, k) => {
        row[`Attribute ${k + 1} name`] = n;
        row[`Attribute ${k + 1} value(s)`] = v.options[n] || "";
        row[`Attribute ${k + 1} visible`] = "1";
        row[`Attribute ${k + 1} global`] = "0";
      });
      rows.push(row);
      continue;
    }
    let parentSku = product.handle;
    if (product.variants.some((v) => v.sku && v.sku === parentSku)) parentSku = `${product.handle}-parent`;
    position++;
    const valueLists = Object.fromEntries(names.map((n) => [n, unique(product.variants.map((v) => v.options[n] || ""))]));
    const parent = Object.assign(blank(), {
      "Type": "variable", "SKU": parentSku, "Name": product.title, "Published": published, "Is featured?": "0",
      "Visibility in catalog": "visible", "Description": product.description, "Tax status": "taxable",
      "In stock?": product.variants.some((v) => (v.qty || 0) > 0) ? "1" : "0", "Backorders allowed?": "0",
      "Sold individually?": "0", "Allow customer reviews?": "1", "Tags": product.tags, "Images": images.join(", "),
      "Position": String(position),
    });
    names.slice(0, 3).forEach((n, k) => {
      parent[`Attribute ${k + 1} name`] = n;
      parent[`Attribute ${k + 1} value(s)`] = valueLists[n].join(", ");
      parent[`Attribute ${k + 1} visible`] = "1";
      parent[`Attribute ${k + 1} global`] = "0";
      parent[`Attribute ${k + 1} default`] = valueLists[n][0] || "";
    });
    rows.push(parent);
    for (const v of product.variants) {
      position++;
      const bits = names.filter((n) => v.options[n]).map((n) => v.options[n]);
      const row = Object.assign(blank(), {
        "Type": "variation", "SKU": v.sku, "Name": product.title + (bits.length ? " - " + bits.join(", ") : ""),
        "Published": published, "Visibility in catalog": "visible", "Tax status": "taxable",
        "In stock?": (v.qty || 0) > 0 ? "1" : "0", "Stock": v.qty === null ? "" : String(v.qty),
        "Backorders allowed?": "0", [wKey]: gramsToUnit(v.grams, unit), "Regular price": v.price || "",
        "Images": v.image, "Parent": parentSku, "Position": String(position),
      });
      names.slice(0, 3).forEach((n, k) => {
        row[`Attribute ${k + 1} name`] = n;
        row[`Attribute ${k + 1} value(s)`] = v.options[n] || "";
      });
      rows.push(row);
    }
  }
  return rows;
}

// ---------- CSV reading / writing ----------

export function decodeBytes(bytes) {
  const warnings = [];
  let u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if ((u8[0] === 0xff && u8[1] === 0xfe) || (u8[0] === 0xfe && u8[1] === 0xff)) {
    const le = u8[0] === 0xff;
    warnings.push("File was saved as UTF-16; it was read as UTF-16.");
    return { text: new TextDecoder(le ? "utf-16le" : "utf-16be").decode(u8.subarray(2)), warnings };
  }
  if (u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) u8 = u8.subarray(3);
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(u8), warnings };
  } catch {
    warnings.push("File was not UTF-8; decoded as Windows-1252 (cp1252).");
    return { text: new TextDecoder("windows-1252").decode(u8), warnings };
  }
}

export function parseCsv(text, delimiter) {
  const rows = [];
  let row = [], field = "", i = 0, inQuotes = false;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += ch; i++; continue;
    }
    if (ch === '"' && field === "") { inQuotes = true; i++; continue; }
    if (ch === delimiter) { row.push(field); field = ""; i++; continue; }
    if (ch === "\r" || ch === "\n") {
      row.push(field); rows.push(row); row = []; field = "";
      if (ch === "\r" && text[i + 1] === "\n") i++;
      i++; continue;
    }
    field += ch; i++;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export function sniffDelimiter(text) {
  const lines = text.split(/\r\n|\n|\r/).slice(0, 30).filter((l) => l.trim());
  let best = ",", bestScore = 0;
  for (const d of [",", ";", "\t", "|"]) {
    const counts = lines.map((l) => {
      let c = 0, q = false;
      for (const ch of l) { if (ch === '"') q = !q; else if (ch === d && !q) c++; }
      return c;
    });
    const nonzero = counts.filter((c) => c > 0);
    if (!nonzero.length) continue;
    // Score: how many lines share the most common non-zero count, weighted by that count.
    const freq = new Map();
    for (const c of nonzero) freq.set(c, (freq.get(c) || 0) + 1);
    const [mode, times] = [...freq.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
    const score = times * 100 + mode;
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

export function readCsvBytes(bytes) {
  const { text, warnings } = decodeBytes(bytes);
  const delimiter = sniffDelimiter(text);
  return { rows: parseCsv(text, delimiter), warnings, delimiter };
}

export function toCsv(headers, rows) {
  const q = (v) => {
    const str = v === null || v === undefined ? "" : String(v);
    return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  return [headers.map(q).join(","), ...rows.map((r) => headers.map((h) => q(r[h] ?? "")).join(","))].join("\n") + "\n";
}

export const REPORT_HEADERS = ["severity", "source_row", "sku", "field", "original", "new", "message"];
export function reportRows(result) {
  return result.changes.map((c) => ({
    severity: c.severity, source_row: c.sourceRow === null ? "" : String(c.sourceRow),
    sku: escapeReportCell(c.sku), field: c.field, original: escapeReportCell(c.original),
    new: escapeReportCell(c.new), message: escapeReportCell(c.message),
  }));
}

export function validateShopifyRows(headers, rows) {
  const errors = [];
  const expected = headers === SHOPIFY_HEADERS_CLASSIC ? SHOPIFY_HEADERS_CLASSIC : SHOPIFY_HEADERS_CURRENT;
  const classic = expected === SHOPIFY_HEADERS_CLASSIC;
  const hc = classic ? "Handle" : "URL handle", pc = classic ? "Variant Price" : "Price";
  const o = classic ? ["Option1 Value", "Option2 Value", "Option3 Value"] : ["Option1 value", "Option2 value", "Option3 value"];
  const withTitle = new Set(), all = new Set(), seen = new Map();
  rows.forEach((row, idx) => {
    const line = idx + 2;
    const h = (row[hc] || "").trim();
    all.add(h);
    if (!h) errors.push(`Line ${line}: missing handle.`);
    if ((row.Title || "").trim()) withTitle.add(h);
    const p = (row[pc] || "").trim();
    if (p && !/^[0-9]+(?:\.[0-9]+)?$/.test(p)) errors.push(`Line ${line}: price has unexpected characters: ${p}`);
    const key = JSON.stringify([h, o.map((k) => row[k] || "")]);
    if (seen.has(key)) errors.push(`Line ${line}: duplicate option combination for handle ${h} (also ${seen.get(key)}).`);
    else seen.set(key, `line ${line}`);
  });
  for (const h of [...all].sort()) if (h && !withTitle.has(h)) errors.push(`Handle '${h}' has no Title row.`);
  return errors;
}

// ---------- Free-tier limit ----------
// Keeps whole products only, up to `limit` variants. Never cuts a product's variants in half.
// Returns the products left out so the report can list them.
export function limitProducts(result, limit) {
  if (!limit || result.acceptedVariants <= limit) {
    return { result, limited: false, keptVariants: result.acceptedVariants, omitted: [] };
  }
  const products = [], omitted = [];
  let n = 0, full = false;
  for (const p of result.products) {
    if (!full && n + p.variants.length <= limit) { products.push(p); n += p.variants.length; }
    else { full = true; omitted.push(p); }
  }
  return { result: { ...result, products, acceptedVariants: n }, limited: true, keptVariants: n, omitted };
}

// ---------- Top-level ----------
// sheets: [{name, rows}] (one entry for CSV). Returns the conversion result plus outputs.
export function convertSheets(sheets, { platform = "shopify", headersMode = "current", defaults = {} } = {}, warnings = []) {
  if (!sheets.length) throw new UserFacingError("The file has no sheets or rows.");
  const chosen = sheets.length === 1 ? sheets[0] : pickSheet(sheets);
  const rows = chosen.rows;
  const headerIdx = detectHeaderRow(rows);
  const headers = rows[headerIdx];
  const mapping = mapColumns(headers);
  const result = convertRows(rows, mapping, headerIdx, defaults);
  result.sheet = chosen.name;
  result.warnings = warnings;
  result.mapping = Object.fromEntries(Object.entries(mapping).map(([f, i]) => [f, s(headers[i])]));
  result.mappingIndex = { ...mapping };
  result.headerCells = Array.from(headers, (h) => s(h));
  return result;
}

export function buildOutputs(result, { platform = "shopify", headersMode = "current", defaults = {} } = {}) {
  if (platform === "woocommerce") {
    return { headers: wooHeaders(defaults.weightUnit || "kg"), rows: wooRows(result, defaults), errors: [] };
  }
  const current = shopifyRows(result, defaults);
  const headers = headersMode === "classic" ? SHOPIFY_HEADERS_CLASSIC : SHOPIFY_HEADERS_CURRENT;
  const rows = headersMode === "classic" ? current.map(toClassicRow) : current;
  return { headers, rows, errors: validateShopifyRows(headers, rows) };
}
