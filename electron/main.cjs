const { app, BrowserWindow, ipcMain, protocol, net, session, dialog, nativeTheme } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const files = require('./ipc/files.cjs');
const helpers = require('./ipc/helpers.cjs');
const render = require('./ipc/render.cjs');
const ai = require('./ipc/ai.cjs');
const secrets = require('./ipc/secrets.cjs');
const license = require('./ipc/license.cjs');
const sign = require('./ipc/sign.cjs');
const scan = require('./ipc/scan.cjs');
const shellIntegration = require('./ipc/shellIntegration.cjs');
const store = require('./ipc/store.cjs');
const recovery = require('./ipc/recovery.cjs');
const menu = require('./menu.cjs');
const { isStorePackage } = require('./distribution.cjs');

const isDev = !app.isPackaged;
const isMac = process.platform === 'darwin';
const smokeMode = process.argv.includes('--smoke');
let mainWindow = null;
let pendingPaths = [];
let closeAllowed = false;
let closePending = false;

// The renderer is served from a privileged custom scheme in production so that
// fetch(), Web Workers and WebAssembly (pdf.js, tesseract) behave exactly like
// on an https origin. file:// would block fetch() of the OCR assets.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, bypassCSP: false } },
]);

// smoke runs get their own profile, so an installed copy that is open (and its
// recent files and settings) is left alone
if (smokeMode) app.setPath('userData', process.env.PDFEDITOR_SMOKE_PROFILE || path.join(app.getPath('temp'), 'pdfeditor-smoke-profile'));
else if (isStorePackage()) app.setPath('userData', path.join(app.getPath('appData'), 'PDF Editor Store'));
// The app was renamed from "PDF Editor" to SKPdfEditor. Electron derives userData from the
// product name, so pin the original folder to keep existing licences, keys and settings.
else app.setPath('userData', path.join(app.getPath('appData'), 'PDF Editor'));

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const shell = shellIntegration.parseShellArgs(argv);
    const paths = shell ? [] : pdfPathsFromArgv(argv);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      if (paths.length) mainWindow.webContents.send('open-paths', paths);
    }
    if (shell) shellIntegration.queue(shell, sendShellAction);
  });
}

// Explorer launches ("Combine with SKPdfEditor", "Convert to PDF with SKPdfEditor")
let pendingShell = [];
function sendShellAction(action) {
  if (mainWindow && !mainWindow.webContents.isLoading()) mainWindow.webContents.send('shell-action', action);
  else pendingShell.push(action);
}

function pdfPathsFromArgv(argv) {
  if (shellIntegration.parseShellArgs(argv)) return [];
  return argv.slice(1).filter((a) => !a.startsWith('-') && /\.pdf$/i.test(a) && fs.existsSync(a)).map((a) => path.resolve(a));
}

app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (mainWindow) mainWindow.webContents.send('open-paths', [filePath]);
  else pendingPaths.push(filePath);
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1480, height: 940, minWidth: 1024, minHeight: 640,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1d21' : '#f3f4f6',
    title: 'SKPdfEditor',
    show: false,
    frame: false,
    titleBarStyle: 'hidden',
    ...(isMac ? { trafficLightPosition: { x: 12, y: 12 } } : {}),
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      webSecurity: true,
    },
  });
  mainWindow = win;
  closeAllowed = false;
  closePending = false;
  win.on('close', (event) => {
    if (smokeMode || closeAllowed) return;
    event.preventDefault();
    if (closePending) return;
    closePending = true;
    if (win.webContents.isCrashed()) {
      dialog.showMessageBox(win, { type: 'question', message: 'The editor stopped responding. Close the window?',
        detail: 'Unsaved changes may be available in recovery copies the next time you open the app.',
        buttons: ['Keep open', 'Close'], defaultId: 0, cancelId: 0 }).then(({ response }) => {
          closePending = false;
          if (response === 1) { closeAllowed = true; win.close(); }
        });
    } else win.webContents.send('window:closeRequest');
  });

  if (isDev && !smokeMode && process.env.VITE_DEV_SERVER !== '0' ) win.loadURL('http://127.0.0.1:5173');
  else win.loadURL('app://bundle/index.html');

  win.once('ready-to-show', () => { win.show(); });
  const sendState = () => { if (!win.isDestroyed()) win.webContents.send('window:state', { maximized: win.isMaximized(), fullscreen: win.isFullScreen() }); };
  win.on('maximize', sendState); win.on('unmaximize', sendState); win.on('enter-full-screen', sendState); win.on('leave-full-screen', sendState);
  win.on('closed', () => { mainWindow = null; });

  if (smokeMode) {
    win.webContents.on('console-message', (e) => { console.log(`[renderer:${e.level}] ${e.message} (${e.sourceId}:${e.lineNumber})`); });
    win.webContents.on('did-fail-load', (_e, code, desc, url) => { console.log(`[did-fail-load] ${code} ${desc} ${url}`); });
    win.webContents.on('render-process-gone', (_e, details) => { console.log('[render-process-gone]', details.reason); });
    setTimeout(async () => {
      try {
        const dir = process.env.PDFEDITOR_SMOKE_DIR || path.join(app.getPath('temp'), 'pdfeditor-smoke');
        fs.mkdirSync(dir, { recursive: true });
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(dir, 'fallback-after-10s.png'), img.toPNG());
        console.log('[smoke] fallback screenshot written');
      } catch (e) { console.log('[smoke] fallback screenshot failed', e.message); }
    }, 10000);
    setTimeout(() => { console.log("[smoke] hard timeout, quitting"); app.exit(2); }, 240000);
  }
  win.webContents.on('did-finish-load', () => {
    if (smokeMode) console.log('[smoke] did-finish-load', win.webContents.getURL());
    const paths = [...pendingPaths, ...pdfPathsFromArgv(process.argv)];
    pendingPaths = [];
    if (paths.length) win.webContents.send('open-paths', paths);
    for (const a of pendingShell) win.webContents.send('shell-action', a);
    pendingShell = [];
    if (smokeMode) win.webContents.send('smoke:run', { outDir: process.env.PDFEDITOR_SMOKE_DIR || path.join(app.getPath('temp'), 'pdfeditor-smoke'), check: process.env.PDFEDITOR_SMOKE_CHECK });
  });

  // Camera / clipboard permissions for the scan tool
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(['media', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen'].includes(permission));
  });
  return win;
}

function registerAppProtocol() {
  const dist = path.join(__dirname, '..', 'dist');
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const target = path.normalize(path.join(dist, rel));
    if (!target.startsWith(dist)) return new Response('Forbidden', { status: 403 });
    if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(target).toString());
  });
}

function registerWindowIpc() {
  ipcMain.handle('window:minimize', () => { mainWindow?.minimize(); });
  ipcMain.handle('window:maximize', () => { if (!mainWindow) return; mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize(); });
  ipcMain.handle('window:close', () => { mainWindow?.close(); });
  ipcMain.handle('window:confirmClose', (event, allow) => {
    if (event.sender !== mainWindow?.webContents) return;
    closePending = false;
    if (allow === true) { closeAllowed = true; mainWindow.close(); }
  });
  ipcMain.handle('window:isMaximized', () => !!mainWindow?.isMaximized());
  ipcMain.handle('window:fullscreen', () => { if (mainWindow) mainWindow.setFullScreen(!mainWindow.isFullScreen()); });
  ipcMain.handle('window:dirty', (_e, dirty) => { mainWindow?.setDocumentEdited(!!dirty); });
  ipcMain.handle('window:title', (_e, t) => { mainWindow?.setTitle(t || 'SKPdfEditor'); });
  ipcMain.handle('app:thirdParty', () => {
    const candidates = [path.join(process.resourcesPath || '', 'THIRD-PARTY-LICENSES.txt'), path.join(__dirname, '..', 'resources', 'THIRD-PARTY-LICENSES.txt')];
    for (const c of candidates) if (fs.existsSync(c)) return fs.readFileSync(c, 'utf8');
    return 'Third-party licence notices were not found in this build.';
  });
  ipcMain.handle('app:privacy', () => {
    const candidates = [path.join(process.resourcesPath || '', 'PRIVACY.txt'), path.join(__dirname, '..', 'resources', 'PRIVACY.txt')];
    for (const c of candidates) if (fs.existsSync(c)) return fs.readFileSync(c, 'utf8');
    return 'Privacy information is available from the publisher via the Store listing.';
  });
  ipcMain.handle('smoke:report', (_e, report) => {
    const dir = process.env.PDFEDITOR_SMOKE_DIR || path.join(app.getPath('temp'), 'pdfeditor-smoke');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));
    if (report.screenshot) {
      mainWindow.webContents.capturePage().then((img) => {
        fs.writeFileSync(path.join(dir, `${report.screenshot}.png`), img.toPNG());
        if (report.done) setTimeout(() => app.quit(), 200);
      });
    } else if (report.done) setTimeout(() => app.quit(), 200);
  });
}

app.whenReady().then(() => {
  // Packaged apps receive their identity from Windows; do not replace it with
  // the unpackaged EXE's ID (which also affects taskbar grouping).
  if (!isStorePackage()) app.setAppUserModelId('com.sksystems.pdfeditor');
  registerAppProtocol();
  files.register();
  recovery.register();
  helpers.register();
  render.register();
  ai.register();
  secrets.register();
  license.register();
  sign.register();
  scan.register();
  shellIntegration.registerIpc();
  shellIntegration.queue(shellIntegration.parseShellArgs(process.argv), sendShellAction);
  store.register((list) => menu.install({ getWindow: () => mainWindow, recents: list }));
  registerWindowIpc();
  menu.install({ getWindow: () => mainWindow, recents: store.recents() });
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (!isMac || smokeMode) app.quit(); });

process.on('uncaughtException', (err) => {
  console.error(err);
  if (app.isReady() && !smokeMode) dialog.showErrorBox('SKPdfEditor', err.message);
});
