import { CONFIG } from "./config.js";
import { UserFacingError } from "./core.js";
import { processFile } from "./pipeline.js";
import { buildCheck, checkToCsv } from "./checker.js";
import { analyzeAiReadiness, aiReadinessToCsv } from "./ai-readiness.js";
import "./chrome.js";

const MAX_AI_ROWS_SHOWN = 100;

const READ_TIMEOUT_MS = CONFIG.READ_TIMEOUT_MS || 20000;
const MAX_ROWS_SHOWN = 300;

// Same worker runner as app.js: time-limited read, falling back to the page only if workers cannot start.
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
let lastBlobUrls = [];

function httpsUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" ? u.href : "";
  } catch { return ""; }
}

function buyLink(cls, text, href) {
  return el("a", { class: cls, href, target: "_blank", rel: "noopener noreferrer", text });
}

function setFile(f) {
  if (busy) return;
  file = f || null;
  $("check-file-name").textContent = file ? file.name : "";
  $("check-drop").classList.toggle("has-file", !!file);
  $("check-drop-title").textContent = file ? "File ready" : "Drop your supplier file here";
  $("check-go").disabled = !file;
  $("check-results").hidden = true;
  hideAiSection();
  $("check-error").hidden = true;
  $("check-status").textContent = "";
}

function safeBase(name) {
  return (name.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60)) || "file";
}

function renderGroups(container, groups) {
  container.replaceChildren();
  for (const g of groups) {
    const shown = g.rows.slice(0, MAX_ROWS_SHOWN);
    const items = shown.map((r) => {
      const bits = [`Row ${r.row ?? "—"}`];
      if (r.sku) bits.push(`SKU ${r.sku}`);
      if (r.original) bits.push(`“${r.original.slice(0, 60)}”`);
      if (r.new && r.new !== r.original) bits.push(`→ “${r.new.slice(0, 60)}”`);
      return el("li", { text: bits.join(" · ") });
    });
    if (g.rows.length > shown.length) {
      items.push(el("li", { class: "muted", text: `…and ${g.rows.length - shown.length} more in the problem list CSV` }));
    }
    const body = [el("p", { class: "muted", text: g.explain })];
    if (g.guide) body.push(el("p", {}, el("a", { href: g.guide.href, text: g.guide.label })));
    if (items.length) body.push(el("ul", {}, ...items));
    container.append(el("details", { class: `group check-group check-${g.kind}` },
      el("summary", {}, el("span", { class: "count", text: String(g.count) }), el("span", { text: g.title })),
      ...body));
  }
}

function renderAiGroup(kind, heading, groups) {
  const wrap = el("div", { class: "ai-level" }, el("h3", { class: "ai-heading", text: heading }));
  for (const g of groups) {
    const shown = g.products.slice(0, MAX_AI_ROWS_SHOWN);
    const items = shown.map((p) => el("li", { text: `Row ${p.row} · ${p.title ? p.title.slice(0, 80) : "(no title)"}` }));
    if (g.products.length > shown.length) items.push(el("li", { class: "muted", text: `…and ${g.products.length - shown.length} more in the AI readiness CSV` }));
    const body = [el("p", { class: "ai-fix", text: g.fix })];
    if (items.length) body.push(el("ul", {}, ...items));
    wrap.append(el("details", { class: `group ai-group ai-${kind}${g.products.length ? "" : " ai-zero"}` },
      el("summary", {}, el("span", { class: "count", text: String(g.products.length) }), el("span", { text: g.label })),
      ...body));
  }
  return wrap;
}

function hideAiSection() {
  const box = $("ai-ready");
  if (!box) return;
  box.hidden = true;
  box.replaceChildren();
}

function renderAiSection(report, current) {
  const box = $("ai-ready");
  if (!box) return;
  box.replaceChildren();
  box.append(el("h2", { id: "ai-ready-title", text: "AI shopping ready (ChatGPT / Shopify Catalog)" }));
  if (!report || !report.available) {
    box.append(el("p", { class: "muted", text: `The AI shopping check was not run for this file. ${report && report.reason ? report.reason : ""}`.trim() }));
    box.hidden = false;
    return;
  }
  box.append(
    el("p", { class: "muted", text: "Shopify can list products in AI shopping channels such as ChatGPT through Shopify Catalog. Catalog needs each product to have a title, at least one image and a price above 0, and it does not allow products it classifies as “Uncategorized”. This section checks those basics in your file, plus a few optional details that help AI match products." }),
    el("p", { class: "ai-score", text: `${report.productsReady} of ${report.productsTotal} ${report.productsTotal === 1 ? 'product' : 'products'} ${report.productsReady === 1 ? 'has' : 'have'} the basics Shopify Catalog requires and a category or type (${report.score}%).` }),
    el("p", { class: "ai-disclaimer", text: "This checks the file only. It does not guarantee that any product will appear in ChatGPT or in any AI answer." }),
    renderAiGroup("hard", "Hard requirements (Shopify Catalog)", report.hard),
    renderAiGroup("risk", "Category risk (a risk, not a certainty)", report.risk),
    renderAiGroup("nice", "Nice-to-haves (not inclusion requirements)", report.nice));
  if (report.fileNotes.length) {
    box.append(el("h3", { class: "ai-heading", text: "Notes about this file" }),
      el("ul", { class: "ai-notes" }, ...report.fileNotes.map((n) => el("li", { text: n }))));
  }
  const blob = new Blob(["﻿", aiReadinessToCsv(report)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  lastBlobUrls.push(url);
  box.append(el("div", { class: "ai-links" },
    el("a", { class: "btn btn-secondary", href: url, download: `${safeBase(current.name)}-ai-readiness.csv`, text: "Download the AI readiness list (CSV)" }),
    buyLink("", "Shopify Catalog requirements", "https://help.shopify.com/en/manual/shopify-catalog/requirements"),
    el("a", { href: "chatgpt-shopping-guide.html", text: "How to get your Shopify products into ChatGPT shopping" })));
  box.hidden = false;
}

function renderCta(check) {
  const box = $("check-cta");
  box.replaceChildren();
  const t = check.totals;
  const hasWork = check.verdict === "fixes-only" || check.verdict === "needs-decision";
  if (hasWork) {
    box.append(el("h3", { text: "What ImportReady can do with this file" }),
      el("p", { text: `${t.autoFixed} change${t.autoFixed === 1 ? "" : "s"} ImportReady fixes automatically, and ${t.needDecision} item${t.needDecision === 1 ? "" : "s"} that need your decision. Prices, SKUs and quantities are never invented.` }));
  } else if (check.verdict === "clean") {
    box.append(el("h3", { text: "No problems found" }),
      el("p", { text: "Nothing needs fixing or a decision. That is not a guarantee a store import will succeed, so import a few products first. The main tool can still make the Shopify or WooCommerce import file." }));
  } else {
    box.append(el("h3", { text: "No products could be read" }),
      el("p", { text: "Fix the items above and run the check again." }));
  }
  const row = el("div", { class: "check-ctas" });
  row.append(el("a", { class: "btn btn-secondary", href: "index.html", text: "Make the fixed file in the main tool" }));
  const pay = httpsUrl(CONFIG.PAYMENT_URL);
  if (pay) row.append(buyLink("btn btn-primary", "Get the full file — " + CONFIG.PRICE_LABEL, pay));
  const dfy = httpsUrl(CONFIG.DFY_PAYMENT_URL);
  if (dfy) row.append(buyLink("btn btn-secondary", "Get it done for $49", dfy));
  box.append(row);
  if (dfy) box.append(el("p", { class: "fine", text: "The $49 done-for-you service receives your file by email. This free check never uploads it." }));
}

function showResults(check, current) {
  const t = check.totals;
  const headline = {
    clean: "No problems found.",
    "fixes-only": "Nothing needs your decision; some tidying would be done automatically.",
    "needs-decision": `${t.needDecision + check.fileLevel.filter((f) => f.severity === "attention").length} item${(t.needDecision + check.fileLevel.filter((f) => f.severity === "attention").length) === 1 ? "" : "s"} need your decision.`,
    unreadable: "No products could be read from this file.",
  }[check.verdict];
  $("check-summary").textContent = headline;
  $("check-summary-sub").textContent = "This check reads the file only. It cannot see your store or test your image links.";
  const stats = [["Rows read", t.sourceRows], ["Products", t.products], ["Variants", t.variants],
    ["Need your decision", t.needDecision], ["ImportReady fixes automatically", t.autoFixed], ["Rows left out", t.leftOut]];
  $("check-stats").replaceChildren(...stats.map(([k, v]) => el("div", { class: "stat" }, el("b", { text: String(v) }), el("span", { text: k }))));

  lastBlobUrls.forEach((u) => URL.revokeObjectURL(u)); lastBlobUrls = [];
  // Free problem list only. No import file is ever made on this page.
  const blob = new Blob(["﻿", checkToCsv(check)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  lastBlobUrls.push(url);
  $("check-downloads").replaceChildren(el("a", { class: "btn btn-secondary", href: url, download: `${safeBase(current.name)}-problem-list.csv`, text: "Download the problem list (CSV)" }));

  const notices = $("check-notices");
  notices.replaceChildren(...check.fileLevel.map((f) => {
    const li = el("li", {}, el("b", { text: f.title + ". " }), document.createTextNode(f.detail));
    if (f.guide) li.append(document.createTextNode(" "), el("a", { href: f.guide.href, text: f.guide.label }));
    return li;
  }));
  notices.hidden = !check.fileLevel.length;

  renderGroups($("check-groups"), check.groups);
  renderCta(check);
  $("check-results").hidden = false;
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  $("check-results").scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  $("check-summary").focus({ preventScroll: true });
}

async function run() {
  if (!file || busy) return;
  const current = file;
  busy = true;
  const go = $("check-go");
  go.disabled = true; go.classList.add("busy"); go.setAttribute("aria-busy", "true");
  $("check-drop").classList.add("busy"); $("check-drop").setAttribute("aria-disabled", "true");
  $("check-error").hidden = true; $("check-results").hidden = true; hideAiSection();
  $("check-status").textContent = "Checking your file…";
  await new Promise((r) => setTimeout(r, 30));
  try {
    const buf = await current.arrayBuffer();
    let result = await processInWorker(current.name, buf.slice(0));
    if (!result) result = processFile(window.XLSX, current.name, new Uint8Array(buf));
    const check = buildCheck(result);
    showResults(check, current);
    // Second pass over the same bytes, in this page only. Never allowed to break the results above.
    try {
      renderAiSection(analyzeAiReadiness(window.XLSX, current.name, new Uint8Array(buf)), current);
    } catch (err) {
      hideAiSection();
      console.error(err);
    }
    $("check-status").textContent = "Check finished.";
  } catch (e) {
    const message = e instanceof UserFacingError ? e.message : "Something went wrong reading this file. Try saving it again as .csv or .xlsx.";
    $("check-error-text").textContent = message;
    $("check-error").hidden = false;
    $("check-status").textContent = "";
    if (!(e instanceof UserFacingError)) console.error(e);
  } finally {
    busy = false;
    go.disabled = !file; go.classList.remove("busy"); go.removeAttribute("aria-busy");
    $("check-drop").classList.remove("busy"); $("check-drop").removeAttribute("aria-disabled");
  }
}

function init() {
  const pay = httpsUrl(CONFIG.PAYMENT_URL);
  const buy = $("check-buy");
  if (pay) { buy.href = pay; buy.textContent = "Get the full file — " + CONFIG.PRICE_LABEL; buy.hidden = false; } else { buy.hidden = true; }
  const dfy = httpsUrl(CONFIG.DFY_PAYMENT_URL);
  const dfyBtn = $("check-dfy");
  if (dfy) { dfyBtn.href = dfy; dfyBtn.hidden = false; } else { dfyBtn.hidden = true; }

  const input = $("check-file");
  input.addEventListener("change", () => setFile(input.files[0]));
  const drop = $("check-drop");
  drop.addEventListener("click", (e) => { if (!busy && e.target !== input) input.click(); });
  drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (!busy) input.click(); } });
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => { if (e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]); });
  $("check-go").addEventListener("click", run);
  setFile(null);
}
init();
