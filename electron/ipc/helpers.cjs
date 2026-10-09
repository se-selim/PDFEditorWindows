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
      ? 'Download qpdf from https://github.com/qpdf/qpdf/releases (or run scripts\\fetch-helpers.ps1) and restart SKPdfEditor.'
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
  // Optional: PDF/A and PDF/UA validation. It needs Java, so it is not bundled;
  // the app checks documents itself and uses veraPDF only when it is installed.
  verapdf: {
    displayName: 'veraPDF',
    bundled: isWin ? ['verapdf/verapdf.bat'] : ['verapdf/verapdf'],
    fallbacks: isWin
      ? ['C:\\Program Files\\veraPDF\\verapdf.bat', 'C:\\Program Files (x86)\\veraPDF\\verapdf.bat',
         path.join(os.homedir(), 'verapdf', 'verapdf.bat'), path.join(os.homedir(), 'veraPDF', 'verapdf.bat')]
      : ['/usr/local/bin/verapdf', '/opt/homebrew/bin/verapdf', path.join(os.homedir(), 'verapdf', 'verapdf')],
    whichName: isWin ? 'verapdf.bat' : 'verapdf',
    // exit 1 means "ran, and found the file non-compliant" — a result, not a crash
    okCodes: [0, 1],
    installHint: 'Install veraPDF (free, needs Java) from https://verapdf.org/software/ for independent PDF/A validation.',
  },
};

/** Arguments for cmd.exe, which a .bat has to run through. */
const quoteForCmd = (a) => (/^[\w./:\\-]+$/.test(a) ? a : `"${String(a).replace(/"/g, '""')}"`);

const cache = new Map();
const operations = new Map();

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
  if (!found) found = await whichSync(spec.whichName || (name === 'soffice' && isWin ? 'soffice.exe' : name));
  // Windows' GUI launcher does not reliably wait for conversion or forward
  // stdout. LibreOffice supplies a console launcher beside it for automation.
  if (found && name === 'soffice' && isWin && /\.exe$/i.test(found)) {
    const consoleLauncher = found.replace(/\.exe$/i, '.com');
    if (isExecutable(consoleLauncher)) found = consoleLauncher;
  }
  if (found) cache.set(name, found);
  return found;
}

function run(exe, args, { timeout = 180000, cwd, env, okCodes = [0, 3], signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Operation cancelled'));
    let out = '', err = '', done = false;
    // Node refuses to spawn .bat/.cmd directly (CVE-2024-27980); they need a shell
    const isScript = isWin && /\.(bat|cmd)$/i.test(exe);
    const child = isScript
      ? spawn(quoteForCmd(exe), args.map(quoteForCmd), { cwd, env: richEnv(env), windowsHide: true, shell: true })
      : spawn(exe, args, { cwd, env: richEnv(env), windowsHide: true });
    const kill = () => {
      if (isWin && child.pid) {
        const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
        execFile(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, (error) => {
          if (error) { try { child.kill('SIGKILL'); } catch {} }
        });
      }
      else { try { child.kill('SIGKILL'); } catch {} }
    };
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', kill); };
    signal?.addEventListener('abort', kill, { once: true });
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      kill(); cleanup();
      reject(new Error('The operation timed out.'));
    }, timeout);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { if (done) return; done = true; cleanup(); reject(new Error(signal?.aborted ? 'Operation cancelled' : e.message)); });
    child.on('close', (code) => {
      if (done) return;
      done = true; cleanup();
      if (signal?.aborted) return reject(new Error('Operation cancelled'));
      if (okCodes.includes(code)) resolve({ stdout: out, stderr: err, code });   // qpdf: 3 = warnings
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
  if (TOOLS[name].okCodes) opts = { okCodes: TOOLS[name].okCodes, timeout: 300000, ...opts };
  return run(exe, args, opts);
}

function register() {
  ipcMain.handle('helper:locate', async (_e, name) => {
    const p = await locate(name);
    return { path: p, displayName: TOOLS[name]?.displayName, hint: TOOLS[name]?.installHint };
  });
  ipcMain.handle('helper:run', async (event, name, args, opts = {}) => {
    if (!opts.operationId) return runTool(name, args, opts);
    const key = `${event.sender.id}:${opts.operationId}`;
    const controller = new AbortController();
    if (operations.has(key)) throw new Error('Operation is already running');
    operations.set(key, controller);
    try { return await runTool(name, args, { ...opts, signal: controller.signal }); }
    finally { operations.delete(key); }
  });
  ipcMain.handle('helper:cancel', (event, id) => { operations.get(`${event.sender.id}:${id}`)?.abort(); });
  ipcMain.handle('helper:version', async (_e, name) => {
    try {
      const r = await runTool(name, ['--version'], { timeout: 20000 });
      return (r.stdout || r.stderr).split(/\r?\n/)[0].trim();
    } catch (e) { return null; }
  });
}

module.exports = { register, locate, runTool, run, TOOLS };
