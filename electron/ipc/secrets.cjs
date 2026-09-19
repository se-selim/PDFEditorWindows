// API keys encrypted with Electron safeStorage (DPAPI on Windows, Keychain on
// macOS). Stored per provider in userData/secrets.json as base64 ciphertext.
const { ipcMain, safeStorage, app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

function file() { return path.join(app.getPath('userData'), 'secrets.json'); }

function load() {
  try { return JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { return {}; }
}
function save(obj) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(obj, null, 2), { mode: 0o600 });
}

function encryptionAvailable() {
  try { return safeStorage.isEncryptionAvailable(); } catch { return false; }
}

function get(name) {
  const store = load();
  const entry = store[name];
  if (!entry) return '';
  try {
    if (entry.enc && encryptionAvailable()) return safeStorage.decryptString(Buffer.from(entry.value, 'base64'));
    if (!entry.enc) return Buffer.from(entry.value, 'base64').toString('utf8');
  } catch {}
  return '';
}

function set(name, value) {
  const store = load();
  if (!value) { delete store[name]; save(store); return true; }
  if (encryptionAvailable()) store[name] = { enc: true, value: safeStorage.encryptString(value).toString('base64') };
  else store[name] = { enc: false, value: Buffer.from(value, 'utf8').toString('base64') };
  save(store);
  return true;
}

function register() {
  ipcMain.handle('secrets:get', async (_e, name) => get(name));
  ipcMain.handle('secrets:set', async (_e, name, value) => set(name, value));
  ipcMain.handle('secrets:has', async (_e, name) => !!load()[name]);
  ipcMain.handle('secrets:encrypted', async () => encryptionAvailable());
}

module.exports = { register, get, set };
