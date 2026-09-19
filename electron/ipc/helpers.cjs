// External engine discovery + runner (qpdf, LibreOffice). Mirrors the macOS
// ToolRunner: bundled copy first, then well-known install locations, then PATH.
const { ipcMain, app } = require('electron');
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';

function bundledRoot() {
  return app.isPackaged ? path.join(process.resourcesPath, 'helpers') : path.join(app.getAppPath(), 'helpers');
}

const TOOLS = {
  qpdf: {
    displayName: 'qpdf',
    bundled: isWin ? ['qpdf/bin/qpdf.exe', 'qpdf/qpdf.exe'] : ['qpdf/bin/qpdf'],
    fallbacks: isWin
      ? ['C:\\Program Files\\qpdf\\bin\\qpdf.exe', 'C:\\Program Files (x86)\\qpdf\\bin\\qpdf.exe', 'C:\\qpdf\\bin\\qpdf.exe']
      : ['/opt/homebrew/bin/qpdf', '/usr/local/bin/qpdf', '/opt/local/bin/qpdf', '/usr/bin/qpdf'],
    installHint: isWin
      ? 'Download qpdf from https://github.com/qpdf/qpdf/releases (or run scripts\\fetch-helpers.ps1) and restart PDF Editor.'
      : 'Install with: brew install qpdf',
  },
  soffice: {
    displayName: 'LibreOffice',
    bundled: isWin ? ['LibreOffice/program/soffice.exe'] : ['LibreOffice.app/Contents/MacOS/soffice', 'LibreOffice/program/soffice'],
    fallbacks: isWin
      ? ['C:\\Program Files\\LibreOffice\\program\\soffice.exe', 'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
         path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'LibreOffice', 'program', 'soffice.exe')]
      : isMac ? ['/Applications/LibreOffice.app/Contents/MacOS/soffice'] : ['/usr/bin/soffice', '/usr/bin/libreoffice', '/snap/bin/libreoffice'],
    installHint: 'Install LibreOffice from https://www.libreoffice.org/download/ (or run scripts\\fetch-helpers.ps1 to bundle it).',
  },
};

const cache = new Map();

function isExecutable(p) {
  try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; }
}

function whichSync(name) {
  return new Promise((resolve) => {
    const cmd = isWin ? 'where' : 'which';
    execFile(cmd, [name], { timeout: 5000, env: richEnv() }, (err, stdout) => {
      if (err) return resolve(null);
      const first = String(stdout).split(/\r?\n/).map((s) => s.trim()).find(Boolean);
      resolve(first && isExecutable(first) ? first : null);
    });
  });
}

function richEnv(extra) {
  const env = { ...process.env, ...(extra || {}) };
  if (!isWin) {
    env.PATH = `/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:${env.PATH || ''}:/usr/bin:/bin:/usr/sbin:/sbin`;
  }
  return env;
}

async function locate(name) {
  if (cache.has(name)) return cache.get(name);
  const spec = TOOLS[name];
  if (!spec) throw new Error(`Unknown helper: ${name}`);
  let found = null;
  for (const rel of spec.bundled) {
    const p = path.join(bundledRoot(), rel);
    if (isExecutable(p)) { found = p; break; }
  }
  if (!found) for (const p of spec.fallbacks) if (isExecutable(p)) { found = p; break; }
  if (!found) found = await whichSync(name === 'soffice' && isWin ? 'soffice.exe' : name);
  if (found) cache.set(name, found);
  return found;
}

function run(exe, args, { timeout = 180000, cwd, env } = {}) {
  return new Promise((resolve, reject) => {
    let out = '', err = '', done = false;
    const child = spawn(exe, args, { cwd, env: richEnv(env), windowsHide: true });
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try { child.kill('SIGKILL'); } catch {}
      reject(new Error('The operation timed out.'));
    }, timeout);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { if (done) return; done = true; clearTimeout(timer); reject(new Error(e.message)); });
    child.on('close', (code) => {
      if (done) return;
      done = true; clearTimeout(timer);
      if (code === 0 || code === 3 /* qpdf: warnings */) resolve({ stdout: out, stderr: err, code });
      else reject(new Error(`${path.basename(exe)} failed (exit ${code}).\n${(err || out).slice(0, 600)}`));
    });
  });
}

async function runTool(name, args, opts = {}) {
  const exe = await locate(name);
  if (!exe) throw new Error(`${TOOLS[name].displayName} was not found. ${TOOLS[name].installHint}`);
  if (name === 'soffice') {
    // Isolated profile: avoids "already running" lock-ups with a user's own LibreOffice.
    const profile = path.join(os.tmpdir(), 'PDFEditor', 'lo-profile');
    fs.mkdirSync(profile, { recursive: true });
    const profileUrl = 'file:///' + profile.replace(/\\/g, '/').replace(/^\//, '');
    args = [`-env:UserInstallation=${profileUrl}`, '--headless', '--norestore', '--nologo', '--nolockcheck', ...args];
    opts = { timeout: 300000, ...opts };
  }
  return run(exe, args, opts);
}

function register() {
  ipcMain.handle('helper:locate', async (_e, name) => {
    const p = await locate(name);
    return { path: p, displayName: TOOLS[name]?.displayName, hint: TOOLS[name]?.installHint };
  });
  ipcMain.handle('helper:run', async (_e, name, args, opts) => runTool(name, args, opts));
  ipcMain.handle('helper:version', async (_e, name) => {
    try {
      const r = await runTool(name, ['--version'], { timeout: 20000 });
      return (r.stdout || r.stderr).split(/\r?\n/)[0].trim();
    } catch (e) { return null; }
  });
}

module.exports = { register, locate, runTool, TOOLS };
