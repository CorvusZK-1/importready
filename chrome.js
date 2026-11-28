// Shared header, contact email, and phone menu. Reads CONTACT_EMAIL from config.js so
// one change updates the main page and every legal page. Nothing here is sent anywhere.
import { CONFIG } from "./config.js";

// Must match the @media max-width in styles.css. Raised from 560px so the seven
// header links do not wrap inside the 60px bar on mid-size screens.
export const MENU_BREAKPOINT_PX = 720;

const EMAIL_SHAPE = /^[^\s@<>"]+@[^\s@<>"]+$/;

export function contactEmail() {
  const email = String(CONFIG.CONTACT_EMAIL || "").trim();
  if (!email || !EMAIL_SHAPE.test(email)) return "";
  return email;
}

export function fillContact() {
  const email = contactEmail();
  for (const n of document.querySelectorAll("[data-contact]")) {
    n.replaceChildren();
    if (email) {
      const a = document.createElement("a");
      a.href = "mailto:" + email;
      a.textContent = email;
      n.append(a);
    } else {
      n.textContent = "A support email will be added here before checkout opens.";
    }
  }
}

export function fillConfigLabels() {
  const freeN = String(CONFIG.FREE_VARIANT_LIMIT);
  for (const n of document.querySelectorAll("#free-limit, #free-limit-2, [data-free-limit]")) n.textContent = freeN;
  const price = CONFIG.PRICE_LABEL || "Not on sale yet";
  for (const n of document.querySelectorAll("#price-label, [data-price-label]")) n.textContent = price;
}

export function initMenu() {
  const btn = document.getElementById("menu-btn");
  const nav = document.getElementById("site-menu");
  if (!btn || !nav) return;

  const setOpen = (open) => {
    btn.setAttribute("aria-expanded", String(open));
    nav.classList.toggle("is-open", open);
  };

  // Fixed label; aria-expanded carries open/closed state for screen readers.
  btn.setAttribute("aria-label", "Menu");

  btn.addEventListener("click", () => setOpen(btn.getAttribute("aria-expanded") !== "true"));
  nav.addEventListener("click", (e) => {
    if (e.target.closest("a")) setOpen(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (btn.getAttribute("aria-expanded") !== "true") return;
    setOpen(false);
    btn.focus();
  });
  document.addEventListener("pointerdown", (e) => {
    if (btn.getAttribute("aria-expanded") !== "true") return;
    if (btn.contains(e.target) || nav.contains(e.target)) return;
    setOpen(false);
  });
  window.addEventListener("resize", () => {
    if (window.innerWidth > MENU_BREAKPOINT_PX) setOpen(false);
  });
}

fillContact();
fillConfigLabels();
initMenu();
