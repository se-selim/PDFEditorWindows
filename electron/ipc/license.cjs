// Offline licensing. Identical wire format to the macOS app so one key unlocks
// both:   PDFED1.<base64url(payload JSON)>.<base64url(Ed25519 signature)>
// The signature covers the payload bytes exactly as transmitted; never
// re-encode the payload before verifying.
const { ipcMain, app } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const KEY_PREFIX = 'PDFED1';
// Development key — scripts/check-release.mjs refuses to build an installer
// while this value is still embedded. Replace with the production public key.
const PUBLIC_KEY_BASE64 = '2Yc47vi4Siks7yBYJgOga84QkQVbZXPUmeZa7qYBq14=';
const DEV_PUBLIC_KEY = '2Yc47vi4Siks7yBYJgOga84QkQVbZXPUmeZa7qYBq14=';
const TRIAL_DAYS = 7;

function appMajorVersion() { return parseInt(String(app.getVersion()).split('.')[0], 10) || 1; }

function b64urlDecode(s) {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

function ed25519PublicKey(rawBase64) {
  const raw = Buffer.from(rawBase64, 'base64');
  if (raw.length !== 32) throw new Error('bad public key');
  const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw]);
  return crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' });
}

const ERRORS = {
  malformed: "That doesn't look like a licence key. Paste the whole key from your purchase email, including the “PDFED1.” prefix.",
  badSignature: "This licence key isn't valid. Check it was pasted completely and wasn't edited — if it still fails, contact support with your order number.",
};

function verify(key, { publicKeyBase64 = PUBLIC_KEY_BASE64, majorVersion = appMajorVersion() } = {}) {
  const compact = String(key || '').replace(/\s+/g, '');
  const parts = compact.split('.');
  if (parts.length !== 3 || parts[0] !== KEY_PREFIX) return { ok: false, code: 'malformed', error: ERRORS.malformed };
  let payload, sig;
  try { payload = b64urlDecode(parts[1]); sig = b64urlDecode(parts[2]); } catch { return { ok: false, code: 'malformed', error: ERRORS.malformed }; }
  if (!payload.length || sig.length !== 64) return { ok: false, code: 'malformed', error: ERRORS.malformed };
  let pub;
  try { pub = ed25519PublicKey(publicKeyBase64); } catch { return { ok: false, code: 'badSignature', error: ERRORS.badSignature }; }
  let valid = false;
  try { valid = crypto.verify(null, payload, pub, sig); } catch { valid = false; }
  if (!valid) return { ok: false, code: 'badSignature', error: ERRORS.badSignature };
  let json;
  try { json = JSON.parse(payload.toString('utf8')); } catch { return { ok: false, code: 'malformed', error: ERRORS.malformed }; }
  if (typeof json.email !== 'string' || typeof json.order_id !== 'string' || json.tier !== 'pro') return { ok: false, code: 'malformed', error: ERRORS.malformed };
  const license = {
    email: json.email, orderId: json.order_id, tier: json.tier,
    issuedAt: (Number(json.issued_at) || 0) * 1000,
    maxMajorVersion: Number(json.max_major_version) || 1,
    seats: Number(json.seats) || 1,
  };
  if (license.maxMajorVersion < majorVersion) {
    return { ok: false, code: 'versionNotCovered', license,
      error: `This licence covers SKPdfEditor ${license.maxMajorVersion}.x, but this is version ${majorVersion}.x. An upgrade is required for this version.` };
  }
  return { ok: true, license };
}

// ── persistence ────────────────────────────────────────────────────────────
function stateFile() { return path.join(app.getPath('userData'), 'entitlement.json'); }
function loadState() { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return {}; } }
function saveState(s) { fs.mkdirSync(path.dirname(stateFile()), { recursive: true }); fs.writeFileSync(stateFile(), JSON.stringify(s, null, 2)); }

// Trial: starts on first Pro use, not on install. The clock-tamper guard uses
// the latest time the app has ever seen so setting the system clock back
// cannot extend a trial.
function trialInfo(state, now = Date.now()) {
  const t = state.trial;
  if (!t) return { started: false, active: false, daysRemaining: 0, expiresAt: null };
  const effectiveNow = Math.max(now, t.last_seen_at * 1000);
  const expiresAt = t.started_at * 1000 + TRIAL_DAYS * 86400000;
  const remainingMs = expiresAt - effectiveNow;
  return {
    started: true, active: remainingMs > 0, expiresAt,
    daysRemaining: remainingMs > 0 ? Math.max(1, Math.ceil(remainingMs / 86400000)) : 0,
  };
}

function touchTrial() {
  const state = loadState();
  if (!state.trial) return;
  const nowSec = Math.floor(Date.now() / 1000);
  if (nowSec - state.trial.last_seen_at >= 3600) { state.trial.last_seen_at = Math.max(nowSec, state.trial.last_seen_at); saveState(state); }
}

function status() {
  const state = loadState();
  const debug = !app.isPackaged ? process.env.PDFEDITOR_DEBUG_ENTITLEMENT : undefined; // development only
  let license = null, licenseError = null;
  if (state.licenseKey) {
    const r = verify(state.licenseKey);
    if (r.ok) license = r.license; else licenseError = r.error;
  }
  let trial = trialInfo(state);
  if (debug === 'trial') trial = { started: true, active: true, daysRemaining: 3, expiresAt: Date.now() + 3 * 86400000 };
  if (debug === 'expired') trial = { started: true, active: false, daysRemaining: 0, expiresAt: Date.now() - 1 };
  if (debug === 'free') { trial = { started: false, active: false, daysRemaining: 0, expiresAt: null }; license = null; }
  if (debug === 'pro' && !license) license = { email: 'debug@example.com', orderId: 'DEBUG', tier: 'pro', issuedAt: Date.now(), maxMajorVersion: 99, seats: 2 };
  // SKPdfEditor is free for everyone: every tool is unlocked, no licence or trial needed.
  const isPro = true;
  return {
    isPro, source: 'free',
    license, licenseError, trial, appVersion: app.getVersion(), usingDevKey: PUBLIC_KEY_BASE64 === DEV_PUBLIC_KEY,
  };
}

function register() {
  ipcMain.handle('license:status', async () => status());
  ipcMain.handle('license:verify', async (_e, key) => verify(key));
  ipcMain.handle('license:activate', async (_e, key) => {
    const r = verify(key);
    if (!r.ok) return r;
    const state = loadState();
    state.licenseKey = String(key).replace(/\s+/g, '');
    saveState(state);
    return { ok: true, license: r.license, status: status() };
  });
  ipcMain.handle('license:deactivate', async () => { const s = loadState(); delete s.licenseKey; saveState(s); return status(); });
  ipcMain.handle('license:startTrial', async () => {
    const state = loadState();
    if (!state.trial) {
      const now = Math.floor(Date.now() / 1000);
      state.trial = { started_at: now, last_seen_at: now };
      saveState(state);
    }
    return status();
  });
  ipcMain.handle('license:touch', async () => { touchTrial(); return status(); });
}

module.exports = { register, verify, status, PUBLIC_KEY_BASE64, DEV_PUBLIC_KEY };
