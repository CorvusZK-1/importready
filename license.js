// License-key unlock for the paid full-file plan.
// Only the key (plus public org/benefit ids, an activation id, and a generic
// device label) is sent to Polar. Spreadsheet file data is never sent.
// No Polar access token belongs here.
import { CONFIG } from "./config.js";

export const LICENSE_STORAGE_KEY = "importready.license";
export const VALIDATE_URL = "https://api.polar.sh/v1/customer-portal/license-keys/validate";
export const ACTIVATE_URL = "https://api.polar.sh/v1/customer-portal/license-keys/activate";
export const DEACTIVATE_URL = "https://api.polar.sh/v1/customer-portal/license-keys/deactivate";
export const REVALIDATE_EVERY_MS = 6 * 60 * 60 * 1000;
export const NETWORK_GRACE_MS = 24 * 60 * 60 * 1000;

// Injectable for tests. In the browser these point at the real APIs.
export const licenseIO = {
  storage: typeof localStorage !== "undefined" ? localStorage : null,
  fetch: typeof fetch === "function" ? fetch.bind(globalThis) : null,
  now: () => Date.now(),
  userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
};

const MSG = {
  empty: "Paste the license key from your Polar receipt email.",
  valid: "Full file unlocked on this browser. You can use it on up to 3 devices.",
  sessionOnly: "Full file unlocked for this visit only. This browser couldn't save your key, so you'll need to enter it again next time.",
  invalid: "That license key is not valid, or the subscription was cancelled.",
  limit: "This key is already in use on the maximum number of devices (3). Remove a device from the link in your Polar receipt email, then try again.",
  revoked: "This license key can't be used. It may have been cancelled or expired.",
  network: "We couldn't reach Polar to check this license key. Check your connection and try again.",
  networkKept: "We couldn't reach Polar to recheck your license. You can still use the full file for now; we'll try again later.",
  networkLocked: "We couldn't reach Polar to check your license. Connect to the internet and try again.",
  removed: "License key removed from this browser. The free limit applies again.",
  removedPortal: "License key removed from this browser. The free limit applies again. If this device still appears in your Polar portal, remove it there.",
};

let unlocked = false;
let generation = 0;
let inFlight = false;
const listeners = new Set();

export function isUnlocked() { return unlocked; }
export function isLicenseRequestOpen() { return inFlight; }

export function onLicenseChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit() {
  for (const fn of listeners) {
    try { fn(unlocked); } catch { /* ignore listener errors */ }
  }
}

function setUnlocked(value) {
  if (unlocked === value) return;
  unlocked = value;
  emit();
}

export function orgConfig() {
  const organizationId = String(CONFIG.ORGANIZATION_ID || "").trim();
  const benefitId = String(CONFIG.LICENSE_BENEFIT_ID || "").trim();
  return { organizationId, benefitId };
}

export function normalizeKey(value) {
  return String(value || "").trim();
}

// Coarse label only (browser + OS). No device fingerprint.
export function deviceLabel() {
  const ua = String(licenseIO.userAgent || "");
  let browser = "This browser";
  if (/Edg\//.test(ua)) browser = "Edge";
  else if (/Chrome\//.test(ua) || /CriOS\//.test(ua)) browser = "Chrome";
  else if (/Firefox\//.test(ua) || /FxiOS\//.test(ua)) browser = "Firefox";
  else if (/Safari\//.test(ua)) browser = "Safari";
  let os = "";
  if (/iPhone|iPad|iPod/.test(ua)) os = "iOS";
  else if (/Android/.test(ua)) os = "Android";
  else if (/Mac OS X/.test(ua)) os = "macOS";
  else if (/Windows/.test(ua)) os = "Windows";
  else if (/Linux/.test(ua)) os = "Linux";
  return os ? browser + " on " + os : browser;
}

// Polar documents a 200 with status "granted" as valid. Subscription keys
// have no expires_at and are revoked instead, so we do not compare dates.
export function isGranted(body) {
  return !!(body && body.status === "granted");
}

export function loadStored() {
  const storage = licenseIO.storage;
  if (!storage) return null;
  try {
    const raw = storage.getItem(LICENSE_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    const key = normalizeKey(data && data.key);
    const activationId = data && data.activationId ? String(data.activationId) : "";
    const lastValidatedAt = Number(data && data.lastValidatedAt) || 0;
    if (!key) return null;
    return { key, activationId, lastValidatedAt };
  } catch {
    return null;
  }
}

export function saveStored(data) {
  const storage = licenseIO.storage;
  if (!storage) return { ok: false };
  try {
    storage.setItem(LICENSE_STORAGE_KEY, JSON.stringify({
      key: normalizeKey(data.key),
      activationId: data.activationId ? String(data.activationId) : "",
      lastValidatedAt: Number(data.lastValidatedAt) || 0,
    }));
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

export function clearStored() {
  const storage = licenseIO.storage;
  if (!storage) return;
  try { storage.removeItem(LICENSE_STORAGE_KEY); } catch { /* ignore */ }
}

function persistIfCurrent(gen, data) {
  if (gen !== generation) return { ok: false, stale: true };
  return saveStored(data);
}

function sameStoredKey(key) {
  const stored = loadStored();
  return !!(stored && stored.key === normalizeKey(key));
}

// Only drop a stored key when the failing key is the one we stored.
function failCurrentKey(key, result) {
  if (sameStoredKey(key) || !loadStored()) {
    if (sameStoredKey(key) || !loadStored()) clearStored();
    setUnlocked(false);
    return result;
  }
  return { ...result, unlocked: isUnlocked() };
}

function networkResult(stored) {
  const fresh = stored && stored.lastValidatedAt && (licenseIO.now() - stored.lastValidatedAt <= NETWORK_GRACE_MS);
  if (fresh) {
    setUnlocked(true);
    return { ok: false, unlocked: true, reason: "network", message: MSG.networkKept };
  }
  setUnlocked(false);
  return { ok: false, unlocked: false, reason: "network", message: stored ? MSG.networkLocked : MSG.network };
}

function isRetryableStatus(status) {
  return status === 429 || status >= 500 || status === 0;
}

async function polarPost(url, payload) {
  const fetchFn = licenseIO.fetch;
  if (!fetchFn) throw Object.assign(new Error("network"), { kind: "network" });
  let res;
  try {
    res = await fetchFn(url, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "Polar-Version": "2026-10",
      },
      body: JSON.stringify(payload),
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
    });
  } catch {
    throw Object.assign(new Error("network"), { kind: "network" });
  }
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  if (isRetryableStatus(res.status)) throw Object.assign(new Error("network"), { kind: "network" });
  return { status: res.status, body };
}

function validatePayload(key, activationId) {
  const { organizationId, benefitId } = orgConfig();
  const payload = { key, organization_id: organizationId };
  if (benefitId) payload.benefit_id = benefitId;
  if (activationId) payload.activation_id = activationId;
  return payload;
}

export async function activateKey(key) {
  const { organizationId } = orgConfig();
  return polarPost(ACTIVATE_URL, {
    key,
    organization_id: organizationId,
    label: deviceLabel(),
  });
}

export async function validateKey(key, activationId) {
  return polarPost(VALIDATE_URL, validatePayload(key, activationId));
}

async function deactivateQuietly(key, activationId) {
  if (!key || !activationId) return { ok: false };
  const { organizationId } = orgConfig();
  try {
    const res = await polarPost(DEACTIVATE_URL, {
      key,
      organization_id: organizationId,
      activation_id: activationId,
    });
    return { ok: res.status === 204 || res.status === 200 };
  } catch {
    return { ok: false };
  }
}

function activationLimitReached(status, body) {
  if (status !== 403) return false;
  const detail = JSON.stringify(body || {}).toLowerCase();
  return /limit|maximum/.test(detail) || /activation limit/.test(detail);
}

function grantedResult(gen, key, activationId) {
  const saved = persistIfCurrent(gen, { key, activationId, lastValidatedAt: licenseIO.now() });
  if (gen !== generation) {
    return { ok: false, unlocked: isUnlocked(), reason: "stale", message: "" };
  }
  setUnlocked(true);
  if (!saved.ok) return { ok: true, unlocked: true, reason: "valid", message: MSG.sessionOnly, persisted: false };
  return { ok: true, unlocked: true, reason: "valid", message: MSG.valid, persisted: true };
}

async function validateExisting(gen, key, activationId) {
  const check = await validateKey(key, activationId);
  if (check.status === 200 && isGranted(check.body)) return grantedResult(gen, key, activationId);
  if (check.status === 200) return failCurrentKey(key, { ok: false, unlocked: false, reason: "revoked", message: MSG.revoked });
  if (check.status === 404) return { ok: false, unlocked: isUnlocked(), reason: "missing-activation", message: MSG.invalid };
  if (check.status === 403) {
    const reason = activationLimitReached(check.status, check.body) ? "limit" : "revoked";
    return failCurrentKey(key, { ok: false, unlocked: false, reason, message: reason === "limit" ? MSG.limit : MSG.revoked });
  }
  throw Object.assign(new Error("network"), { kind: "network" });
}

async function activateThenValidate(gen, key) {
  const act = await activateKey(key);
  if (act.status === 404) return failCurrentKey(key, { ok: false, unlocked: false, reason: "invalid", message: MSG.invalid });
  if (act.status === 403) {
    const reason = activationLimitReached(act.status, act.body) ? "limit" : "revoked";
    return failCurrentKey(key, { ok: false, unlocked: false, reason, message: reason === "limit" ? MSG.limit : MSG.revoked });
  }
  if (act.status !== 200 || !act.body || !act.body.id) {
    throw Object.assign(new Error("network"), { kind: "network" });
  }
  const activationId = String(act.body.id);
  // Persist the new activation immediately so a drop during validate does not burn a second slot on retry.
  persistIfCurrent(gen, { key, activationId, lastValidatedAt: 0 });
  const check = await validateKey(key, activationId);
  if (check.status === 200 && isGranted(check.body)) return grantedResult(gen, key, activationId);
  if (check.status === 200 || check.status === 404 || check.status === 403) {
    await deactivateQuietly(key, activationId);
    const reason = check.status === 403 && activationLimitReached(check.status, check.body) ? "limit" : (check.status === 200 ? "revoked" : "invalid");
    return failCurrentKey(key, { ok: false, unlocked: false, reason, message: reason === "limit" ? MSG.limit : (reason === "revoked" ? MSG.revoked : MSG.invalid) });
  }
  throw Object.assign(new Error("network"), { kind: "network" });
}

export async function unlockWithKey(key) {
  const trimmed = normalizeKey(key);
  if (!trimmed) return { ok: false, unlocked: isUnlocked(), reason: "empty", message: MSG.empty };
  const { organizationId } = orgConfig();
  if (!organizationId) return { ok: false, unlocked: isUnlocked(), reason: "network", message: MSG.network };

  const gen = generation;
  const previous = loadStored();
  try {
    if (previous && previous.key === trimmed && previous.activationId) {
      const existing = await validateExisting(gen, trimmed, previous.activationId);
      if (existing.reason !== "missing-activation") return existing;
      // Activation was removed in the Polar portal; try a fresh one below.
    } else if (previous && previous.key !== trimmed && previous.activationId) {
      await deactivateQuietly(previous.key, previous.activationId);
    }
    return await activateThenValidate(gen, trimmed);
  } catch (err) {
    if (err && err.kind === "network") {
      if (previous && previous.key === trimmed) return networkResult(previous);
      return { ok: false, unlocked: isUnlocked(), reason: "network", message: MSG.network };
    }
    throw err;
  }
}

export async function revalidateStored() {
  const stored = loadStored();
  if (!stored) {
    setUnlocked(false);
    return { ok: false, unlocked: false, reason: "empty", message: "" };
  }
  try {
    return await unlockWithKey(stored.key);
  } catch (err) {
    if (err && err.kind === "network") return networkResult(stored);
    throw err;
  }
}

export function shouldRevalidateOnFocus() {
  if (inFlight) return false;
  const stored = loadStored();
  if (!stored) return false;
  return licenseIO.now() - (stored.lastValidatedAt || 0) >= REVALIDATE_EVERY_MS;
}

export async function removeStoredKey() {
  generation += 1;
  const stored = loadStored();
  let deactivated = true;
  if (stored && stored.activationId) {
    const res = await deactivateQuietly(stored.key, stored.activationId);
    deactivated = res.ok;
  }
  clearStored();
  setUnlocked(false);
  return {
    ok: true,
    unlocked: false,
    reason: "removed",
    message: deactivated ? MSG.removed : MSG.removedPortal,
  };
}

export const LICENSE_MESSAGES = MSG;

// For tests only: drop stored state and lock without calling Polar.
export function resetLicenseState() {
  generation += 1;
  inFlight = false;
  clearStored();
  setUnlocked(false);
}
