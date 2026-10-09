// Windows Explorer right-click commands.
//
//   PDFs:                    "Combine with SKPdfEditor"
//   images, Office, text:    "Convert to PDF with SKPdfEditor"
//
// The commands live under HKCU\Software\Classes\SystemFileAssociations, so
// they need no administrator rights and never take over the file type from
// whichever program opens it. The installer writes the same keys (see
// build/installer.nsh); this module lets a portable or development copy add
// and remove them from Preferences, and turns the resulting launches into
// actions.
const { ipcMain, app } = require('electron');
const { execFile } = require('node:child_process');
const { isStorePackage } = require('../distribution.cjs');

const ROOT = 'HKCU\\Software\\Classes\\SystemFileAssociations';
const CONVERTIBLE = ['.jpg', '.jpeg', '.png', '.bmp', '.gif', '.tif', '.tiff', '.webp', '.docx', '.doc', '.xlsx', '.xls', '.pptx', '.ppt', '.odt', '.ods', '.odp', '.rtf', '.txt', '.md', '.html', '.htm'];
const VERBS = [
  { key: 'PDFEditor.Combine', label: 'Combine with SKPdfEditor', action: 'combine', exts: ['.pdf'] },
  { key: 'PDFEditor.ToPdf', label: 'Convert to PDF with SKPdfEditor', action: 'convert', exts: CONVERTIBLE },
];

const reg = (args) => new Promise((resolve, reject) => {
  execFile('reg.exe', args, { windowsHide: true }, (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve(stdout)));
});

/** The command line Explorer runs: the app (plus its folder in development) and the action. */
function commandFor(action) {
  const exe = `"${process.execPath}"`;
  const appArg = app.isPackaged ? '' : ` "${app.getAppPath()}"`;
  return `${exe}${appArg} --shell=${action} "%1"`;
}

async function register() {
  if (isStorePackage()) throw new Error('Explorer right-click registration is unavailable in the Store edition. Use Open with SKPdfEditor instead.');
  if (process.platform !== 'win32') throw new Error('Explorer integration is only available on Windows.');
  for (const v of VERBS) {
    for (const ext of v.exts) {
      const key = `${ROOT}\\${ext}\\shell\\${v.key}`;
      await reg(['add', key, '/v', 'MUIVerb', '/d', v.label, '/f']);
      await reg(['add', key, '/v', 'Icon', '/d', `"${process.execPath}",0`, '/f']);
      // one launch for the whole selection instead of one per file, where Explorer supports it
      await reg(['add', key, '/v', 'MultiSelectModel', '/d', 'Player', '/f']);
      await reg(['add', `${key}\\command`, '/ve', '/d', commandFor(v.action), '/f']);
    }
  }
  return status();
}

async function unregister() {
  if (isStorePackage()) throw new Error('Explorer right-click registration is managed separately from the Store edition.');
  for (const v of VERBS) {
    for (const ext of v.exts) {
      try { await reg(['delete', `${ROOT}\\${ext}\\shell\\${v.key}`, '/f']); } catch { /* not there */ }
    }
  }
  return status();
}

async function status() {
  if (isStorePackage()) return { supported: false, installed: false, managedByStore: true };
  if (process.platform !== 'win32') return { supported: false, installed: false };
  try {
    const out = await reg(['query', `${ROOT}\\.pdf\\shell\\PDFEditor.Combine\\command`, '/ve']);
    const current = /REG_SZ\s+(.+)$/m.exec(out)?.[1]?.trim() || '';
    return { supported: true, installed: true, pointsHere: current === commandFor('combine') };
  } catch { return { supported: true, installed: false }; }
}

// ── launches from Explorer ───────────────────────────────────────────────────
//
// Explorer may start one process per selected file. The app is single-
// instance, so every launch reaches the first process; paths arriving within
// a moment of each other for the same action are gathered into one batch.

const pending = new Map();                  // action → { paths: Set, timer }

/** { action, paths } from a command line, or null when it is not a shell launch. */
function parseShellArgs(argv) {
  const flag = argv.find((a) => /^--shell=(combine|convert)$/.test(a));
  if (!flag) return null;
  const action = flag.split('=')[1];
  const paths = argv.slice(argv.indexOf(flag) + 1).filter((a) => !a.startsWith('--'));
  return { action, paths };
}

function queue(parsed, deliver) {
  if (!parsed?.paths.length) return;
  let entry = pending.get(parsed.action);
  if (!entry) { entry = { paths: new Set() }; pending.set(parsed.action, entry); }
  parsed.paths.forEach((p) => entry.paths.add(p));
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    pending.delete(parsed.action);
    deliver({ action: parsed.action, paths: [...entry.paths] });
  }, 700);
}

function registerIpc() {
  ipcMain.handle('shell:status', () => status());
  ipcMain.handle('shell:register', () => register());
  ipcMain.handle('shell:unregister', () => unregister());
}

module.exports = { registerIpc, parseShellArgs, queue, register, unregister, status, VERBS, commandFor };
