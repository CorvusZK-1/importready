import "./chrome.js";
import { fillContact } from "./chrome.js";
import { CONFIG } from "./config.js";
import { buildOutputs, toCsv, REPORT_HEADERS, reportRows, limitProducts, SCHEMA_DATE, UserFacingError } from "./core.js";
import { processFile } from "./pipeline.js";
import { isUnlocked, unlockWithKey, revalidateStored, removeStoredKey, loadStored, REVALIDATE_EVERY_MS, shouldRevalidateOnFocus } from "./license.js";

// A file that takes longer than this to read is stopped, so a hostile or damaged file can't freeze the page.
const READ_TIMEOUT_MS = CONFIG.READ_TIMEOUT_MS || 20000;

// Reads and converts in a Web Worker with a time limit. Falls back to the page itself only if
// workers can't start at all (for example when the page is opened straight from disk).
function processInWorker(name, buf) {
  return new Promise((resolve, reject) => {
    let worker;
    try { worker = new Worker("worker.js"); } catch { resolve(null); return; }
    let started = false;
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new UserFacingError(`This file took more than ${READ_TIMEOUT_MS / 1000} seconds to read, so it was stopped to keep your browser responsive. It may be very large or damaged. Try saving it again as .csv, or split it into smaller files.`));
    }, READ_TIMEOUT_MS);
    const done = () => { clearTimeout(timer); worker.terminate(); };
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.ready) { started = true; worker.postMessage({ name, buf }, [buf]); return; }
      done();
      if (m.ok) resolve(m.result);
      else if (m.init) resolve(null);
      else reject(m.userFacing ? new UserFacingError(m.message) : new Error(m.message));
    };
    worker.onerror = (e) => {
      e.preventDefault(); done();
      // Before the file was sent: workers can't load here, so read on the page. After: the file crashed the reader.
      if (!started) resolve(null);
      else reject(new UserFacingError("This file could not be read safely. It may be very large or damaged. Try saving it again as .csv, or split it into smaller files."));
    };
  });
}

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v);
  }
  for (const k of kids) n.append(k);
  return n;
};

let file = null;
let busy = false;
let platform = "shopify";
let lastBlobUrls = [];

const FIELD_LABELS = { title: "Product name", sku: "SKU", price: "Price", qty: "Quantity", weight: "Weight",
  description: "Description", vendor: "Vendor / brand", image: "Image URL", handle: "Handle", type: "Product type",
  tags: "Tags", color: "Color", size: "Size", material: "Material", options_combined: "Combined options" };

function setFile(f) {
  if (busy) return;
  file = f || null;
  $("file-name").textContent = file ? file.name : "";
  $("drop").classList.toggle("has-file", !!file);
  $("drop-title").textContent = file ? "File ready" : "Drop your supplier file here";
  $("go").disabled = !file;
  $("results").hidden = true;
  $("error").hidden = true;
}

function setPlatform(p) {
  platform = p;
  for (const b of document.querySelectorAll("[data-platform]")) b.setAttribute("aria-pressed", String(b.dataset.platform === p));
  $("woo-unit-row").hidden = p !== "woocommerce";
  $("go").textContent = p === "woocommerce" ? "Make my WooCommerce file" : "Make my Shopify file";
  $("results").hidden = true;
}

function safeBase(name) {
  return (name.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60)) || "products";
}

// bom: the report gets a UTF-8 byte-order mark so Excel shows accents correctly. The import file does not,
// because store importers expect plain UTF-8.
function downloadLink(label, filename, text, primary, bom = false) {
  const blob = new Blob(bom ? ["\uFEFF", text] : [text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  lastBlobUrls.push(url);
  return el("a", { class: primary ? "btn btn-primary btn-big" : "btn btn-secondary", href: url, download: filename, text: label });
}

const MISSING_COLUMN_TEXT = { qty: "quantity", weight: "weight", image: "image URL", price: "price", sku: "SKU" };
const MAPPING_FIELD = { qty: "qty", weight: "weight", image: "image", price: "price", sku: "sku" };
const sentence = (t) => t.charAt(0).toUpperCase() + t.slice(1);

function groupChanges(changes, severity, mapping = {}) {
  const groups = new Map();
  for (const c of changes.filter((x) => x.severity === severity)) {
    const key = c.message.replace(/'[^']*'|"[^"]*"/g, "…");
    if (!groups.has(key)) groups.set(key, { message: sentence(c.message), items: [] });
    groups.get(key).items.push(c);
  }
  const out = [...groups.values()];
  for (const g of out) {
    const f = g.items[0].field;
    if (MISSING_COLUMN_TEXT[f] && !(MAPPING_FIELD[f] in mapping) && g.items.every((c) => c.field === f && !c.original)) {
      g.message = `No ${MISSING_COLUMN_TEXT[f]} column was found, so ${MISSING_COLUMN_TEXT[f]} was left blank on these rows.`;
    }
  }
  return out.sort((a, b) => b.items.length - a.items.length);
}

function renderGroups(container, groups, emptyText) {
  container.replaceChildren();
  if (!groups.length) { container.append(el("p", { class: "muted", text: emptyText })); return; }
  for (const g of groups) {
    const rowsList = g.items.slice(0, 12).map((c) => {
      const bits = [`Row ${c.sourceRow ?? "—"}`];
      if (c.sku) bits.push(`SKU ${c.sku}`);
      if (c.original) bits.push(`“${c.original.slice(0, 60)}”`);
      if (c.new && c.new !== c.original) bits.push(`→ “${c.new.slice(0, 60)}”`);
      return el("li", { text: bits.join(" · ") });
    });
    const more = g.items.length > 12 ? [el("li", { class: "muted", text: `…and ${g.items.length - 12} more in the report file` })] : [];
    const generic = g.items.length > 1 ? g.message.replace(/'[^']*'/g, "the value") : g.message;
    container.append(el("details", { class: "group" },
      el("summary", {}, el("span", { class: "count", text: String(g.items.length) }), el("span", { text: generic })),
      el("ul", {}, ...rowsList, ...more)));
  }
}

// Matches by column position, so two columns with the same header text are handled correctly.
function ignoredColumns(result) {
  const used = new Set(Object.values(result.mappingIndex || {}));
  return (result.headerCells || []).filter((h, i) => h && !used.has(i));
}

function paymentUrl() {
  try {
    const u = new URL(CONFIG.PAYMENT_URL);
    return u.protocol === "https:" ? u.href : "";
  } catch { return ""; }
}

function dfyPaymentUrl() {
  try {
    const u = new URL(CONFIG.DFY_PAYMENT_URL);
    return u.protocol === "https:" ? u.href : "";
  } catch { return ""; }
}

async function run() {
  if (!file || busy) return;
  const current = file; // the file this run works on, even if the user picks another meanwhile
  const platformNow = platform;
  const weightUnitNow = $("woo-unit").value;
  busy = true;
  for (const b of document.querySelectorAll("[data-platform]")) b.disabled = true;
  $("woo-unit").disabled = true;
  const go = $("go");
  go.disabled = true; go.classList.add("busy");
  $("drop").classList.add("busy"); $("drop").setAttribute("aria-disabled", "true");
  go.setAttribute("aria-busy", "true");
  $("error").hidden = true; $("results").hidden = true;
  lastBlobUrls.forEach((u) => URL.revokeObjectURL(u)); lastBlobUrls = [];
  await new Promise((r) => setTimeout(r, 30)); // let the spinner paint
  try {
    const buf = await current.arrayBuffer();
    let result = await processInWorker(current.name, buf.slice(0));
    if (!result) result = processFile(window.XLSX, current.name, new Uint8Array(buf));
    if (result.acceptedVariants === 0) throw new UserFacingError("No products could be written. Every row was missing a product name or was left out. Check the report below the button after fixing the file.");
    const defaults = { weightUnit: weightUnitNow };
    const total = result.acceptedVariants;
    let freeResult = result, limited = false, keptVariants = total, omitted = [];
    if (!isUnlocked()) {
      ({ result: freeResult, limited, keptVariants, omitted } = limitProducts(result, CONFIG.FREE_VARIANT_LIMIT));
    }
    const out = buildOutputs(freeResult, { platform: platformNow, defaults });
    let reportChanges = result.changes;
    if (limited) {
      const head = { severity: "info", sourceRow: null, sku: "", field: "file", original: "", new: "",
        message: `Free version: the import file contains ${keptVariants} of ${total} variants (whole products only). The products listed as "Not in the free file" were left out. This report covers every row.` };
      const left = omitted.map((p) => ({ severity: "info", sourceRow: p.variants[0].sourceRow, sku: p.variants[0].sku, field: "file",
        original: p.title, new: "", message: `Not in the free file: product "${p.handle}" (${p.variants.length} variant${p.variants.length === 1 ? "" : "s"}, source rows ${p.variants.map((v) => v.sourceRow).join(", ")}).` }));
      reportChanges = [head, ...left, ...result.changes];
    }
    showResults({ result, out, limited, keptVariants, total, reportChanges, current, platformNow });
  } catch (e) {
    const msg = e instanceof UserFacingError ? e.message : "Something went wrong reading this file. Try saving it again as .csv or .xlsx.";
    $("error-text").textContent = msg;
    $("error").hidden = false;
    if (!(e instanceof UserFacingError)) console.error(e);
  } finally {
    busy = false;
    go.disabled = !file; go.classList.remove("busy");
    $("drop").classList.remove("busy"); $("drop").removeAttribute("aria-disabled");
    go.removeAttribute("aria-busy");
    for (const b of document.querySelectorAll("[data-platform]")) b.disabled = false;
    $("woo-unit").disabled = false;
  }
}

function showResults({ result, out, limited, keptVariants, total, reportChanges, current, platformNow }) {
  const attention = result.changes.filter((c) => c.severity === "attention");
  const fixes = result.changes.filter((c) => c.severity === "fix");
  const pName = platformNow === "woocommerce" ? "WooCommerce" : "Shopify";
  const counts = `${total} variant${total === 1 ? "" : "s"} in ${result.products.length} product${result.products.length === 1 ? "" : "s"}`;
  $("summary").textContent = !limited ? `${counts} ${total === 1 ? "is" : "are"} ready for ${pName}.`
    : keptVariants > 0 ? `${counts} checked. The free ${pName} file has ${keptVariants} of them.` : `${counts} checked for ${pName}.`;
  $("summary-sub").textContent = attention.length
    ? `${attention.length} item${attention.length === 1 ? "" : "s"} need${attention.length === 1 ? "s" : ""} your decision. No prices, SKUs or quantities were invented.`
    : "Nothing needs your decision.";
  const stats = [["Rows read", result.sourceRows], ["Products", result.products.length], ["Variants", total],
    ["Duplicates removed", result.duplicatesRemoved], ["Rows left out", result.quarantined], ["Fixes made", fixes.length]];
  $("stats").replaceChildren(...stats.map(([k, v]) => el("div", { class: "stat" }, el("b", { text: String(v) }), el("span", { text: k }))));

  const base = safeBase(current.name);
  const downloads = $("downloads");
  const reportLink = downloadLink("Download the changes report", `${base}-changes-report.csv`,
    toCsv(REPORT_HEADERS, reportRows({ changes: reportChanges })), !keptVariants, true);
  if (keptVariants > 0) {
    downloads.replaceChildren(
      downloadLink(limited ? `Download free file (${keptVariants} of ${total} variants)` : `Download ${pName} import file`,
        `${base}-${platformNow}-import.csv`, toCsv(out.headers, out.rows), true),
      reportLink);
  } else {
    downloads.replaceChildren(reportLink);
  }

  const lim = $("limit");
  lim.hidden = !limited;
  if (limited) {
    const limitN = CONFIG.FREE_VARIANT_LIMIT;
    $("limit-text").textContent = keptVariants > 0
      ? `The free file includes the first ${keptVariants} variants, keeping whole products together. The report lists the products left out. The on-screen checks cover all ${total}.`
      : `The first product alone has more than ${limitN} variants, so the free version can't include it without cutting it in half. No import file was made. The report still covers every row.`;
    const unlock = $("unlock");
    unlock.replaceChildren();
    const pay = paymentUrl();
    unlock.append(el("p", { class: "muted", text: "Already subscribed? Enter your license key under Pricing, then run the file again." }));
    if (pay) {
      unlock.append(el("a", { class: "btn btn-primary", href: pay, rel: "noopener noreferrer", target: "_blank",
        text: `Subscribe${CONFIG.PRICE_LABEL ? " — " + CONFIG.PRICE_LABEL : ""}` }));
    } else {
      unlock.append(el("p", { class: "muted", text: `Full-file unlock is not on sale yet. For now, split a large file at product boundaries (keep all rows of one product together), ${limitN} variants or fewer per part.` }));
    }
  }

  renderGroups($("attention"), groupChanges(result.changes, "attention", result.mapping), "Nothing needs your decision.");
  renderGroups($("fixes"), groupChanges(result.changes, "fix", result.mapping), "No changes were needed.");
  $("fixes-count").textContent = String(fixes.length);

  const mapList = Object.entries(result.mapping).map(([f, h]) => el("li", {}, el("b", { text: FIELD_LABELS[f] || f }), document.createTextNode(` ← “${h}”`)));
  const ignored = ignoredColumns(result);
  $("mapping").replaceChildren(el("ul", {}, ...mapList),
    el("p", { class: "muted", text: ignored.length ? `Not used: ${ignored.map((h) => `“${h}”`).join(", ")}` : "Every column was used." }),
    el("p", { class: "muted", text: `Sheet: ${result.sheet}. Header found on row ${result.headerRow}.` }));
  const warnList = [...result.warnings];
  const formulaCount = result.changes.filter((c) => /run as a formula/.test(c.message)).length;
  const skuRepeats = result.changes.filter((c) => /^SKU also appears/.test(c.message)).length;
  if (skuRepeats) warnList.push(`${skuRepeats} row${skuRepeats === 1 ? " was" : "s were"} left out because ${skuRepeats === 1 ? "its" : "their"} SKU repeats an earlier row. If your “SKU” column is really a style or model number shared by all sizes and colors, rename that column (for example to “Style group”, which is not read as a SKU) and run the file again.`);
  if (formulaCount) warnList.push(`${formulaCount} cell${formulaCount === 1 ? "" : "s"} start with = + - or @. They are kept as-is in the import file. Upload that file straight to your store; opening it in Excel first could run them as formulas.`);
  const warn = $("warnings");
  warn.replaceChildren(...warnList.map((w) => el("li", { text: w })));
  warn.hidden = !warnList.length;
  $("results").hidden = false;
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  $("results").scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  $("summary").focus({ preventScroll: true });
}

function init() {
  $("schema-date").textContent = SCHEMA_DATE;
  const freeN = String(CONFIG.FREE_VARIANT_LIMIT);
  for (const n of document.querySelectorAll("#free-limit, #free-limit-2, [data-free-limit]")) n.textContent = freeN;
  $("price-label").textContent = CONFIG.PRICE_LABEL || "Not on sale yet";
  const pay = paymentUrl();
  $("not-yet").hidden = !!pay;
  const sub = $("subscribe");
  const note = $("checkout-note");
  if (sub) {
    if (pay) {
      sub.href = pay;
      sub.textContent = "Subscribe — " + (CONFIG.PRICE_LABEL || "");
      sub.hidden = false;
    } else {
      sub.removeAttribute("href");
      sub.textContent = "";
      sub.hidden = true;
    }
  }
  if (note) note.hidden = !pay;
  const dfyBuy = $("dfy-buy"), dfySoon = $("dfy-soon"), dfyNote = $("dfy-note");
  if (dfyBuy && dfySoon && dfyNote) {
    const dfyUrl = dfyPaymentUrl();
    if (dfyUrl) {
      dfyBuy.href = dfyUrl;
      dfyBuy.hidden = false;
      dfySoon.hidden = true;
      dfyNote.textContent = "Secure checkout by Polar.";
    } else {
      dfyBuy.removeAttribute("href");
      dfyBuy.hidden = true;
      dfySoon.hidden = false;
      dfyNote.textContent = "Checkout is not open yet.";
    }
  }
  const thanks = $("purchase-thanks");
  if (thanks) {
    const qs = new URLSearchParams(location.search);
    if (qs.get("purchased") === "1") {
      thanks.textContent = "Thanks. Your license key is in the Polar receipt email. Enter it under Pricing to unlock the full file on this browser.";
      thanks.hidden = false;
    } else if (qs.get("dfy") === "1") {
      const mail = document.createElement("span");
      mail.setAttribute("data-contact", "");
      thanks.replaceChildren("Thanks for your $49 order. Email your supplier file to ", mail, " and tell us Shopify, WooCommerce, or both. We'll email your cleaned file back within 2 business days after we receive your file.");
      fillContact();
      thanks.hidden = false;
    } else {
      thanks.textContent = "";
      thanks.hidden = true;
    }
  }
  const input = $("file");
  input.addEventListener("change", () => setFile(input.files[0]));
  const drop = $("drop");
  drop.addEventListener("click", (e) => { if (!busy && e.target !== input) input.click(); });
  drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (!busy) input.click(); } });
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => { if (e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]); });
  for (const b of document.querySelectorAll("[data-platform]")) b.addEventListener("click", () => setPlatform(b.dataset.platform));
  $("go").addEventListener("click", run);
  setPlatform("shopify");
  setFile(null);
  bindLicense();
}
function setLicenseStatus(result) {
  const status = $("license-status");
  const clear = $("license-clear");
  if (status) status.textContent = (result && result.message) || "";
  if (clear) clear.hidden = !loadStored();
}
function bindLicense() {
  const save = $("license-save");
  const input = $("license-key");
  const clear = $("license-clear");
  const apply = async (fn) => {
    if (save) save.disabled = true;
    if (clear) clear.disabled = true;
    try {
      const result = await fn();
      setLicenseStatus(result);
      return result;
    } finally {
      if (save) save.disabled = false;
      if (clear) clear.disabled = false;
    }
  };
  if (save && input) {
    save.addEventListener("click", () => {
      apply(async () => {
        const result = await unlockWithKey(input.value);
        if (result.ok && file) run();
        return result;
      });
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); save.click(); }
    });
  }
  if (clear) clear.addEventListener("click", () => apply(removeStoredKey));
  const stored = loadStored();
  if (input && stored) input.value = stored.key;
  if (clear) clear.hidden = !stored;
  apply(revalidateStored);
  setInterval(() => { if (loadStored()) revalidateStored().then(setLicenseStatus); }, REVALIDATE_EVERY_MS);
  window.addEventListener("focus", () => { if (shouldRevalidateOnFocus()) revalidateStored().then(setLicenseStatus); });
}
init();
