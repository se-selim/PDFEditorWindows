// Small JSON settings + recent-files store in userData.
const { ipcMain, app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

function file(name) { return path.join(app.getPath('userData'), `${name}.json`); }
function read(name, fallback) { try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return fallback; } }
function write(name, value) { fs.mkdirSync(path.dirname(file(name)), { recursive: true }); fs.writeFileSync(file(name), JSON.stringify(value, null, 2)); }

const MAX_RECENTS = 12;
function recents() { return read('recents', []).filter((p) => { try { return fs.existsSync(p); } catch { return false; } }); }
function addRecent(p) {
  const list = [p, ...recents().filter((x) => x !== p)].slice(0, MAX_RECENTS);
  write('recents', list);
  try { app.addRecentDocument(p); } catch {}
  return list;
}

function register(onRecentsChanged) {
  ipcMain.handle('settings:get', async () => read('settings', {}));
  ipcMain.handle('settings:set', async (_e, patch) => { const s = { ...read('settings', {}), ...patch }; write('settings', s); return s; });
  ipcMain.handle('recents:get', async () => recents());
  ipcMain.handle('recents:add', async (_e, p) => { const l = addRecent(p); onRecentsChanged?.(l); return l; });
  ipcMain.handle('recents:clear', async () => { write('recents', []); try { app.clearRecentDocuments(); } catch {} onRecentsChanged?.([]); return []; });
  ipcMain.handle('app:info', async () => ({
    version: app.getVersion(), platform: process.platform, arch: process.arch, electron: process.versions.electron, chrome: process.versions.chrome,
    userData: app.getPath('userData'), packaged: app.isPackaged,
    supportUrl: require('../../package.json').storeSupportUrl || 'https://se-selim.github.io/PDFEditorApp/',
    privacyPolicyUrl: require('../../package.json').storePrivacyPolicyUrl || null,
  }));
}

module.exports = { register, read, write, recents, addRecent };
