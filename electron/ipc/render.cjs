// HTML / URL → PDF via Chromium's printToPDF, and printing.
const { ipcMain, BrowserWindow, app } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

function hiddenWindow(extra = {}) {
  return new BrowserWindow({
    show: false, width: 1024, height: 1400,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true, images: true, ...extra },
  });
}

function pdfOptions(opts = {}) {
  const margin = opts.margin ?? 0.5; // inches
  return {
    pageSize: opts.pageSize || 'A4',
    landscape: !!opts.landscape,
    printBackground: opts.printBackground !== false,
    margins: { top: margin, bottom: margin, left: margin, right: margin },
    preferCSSPageSize: !!opts.preferCSSPageSize,
    displayHeaderFooter: false,
    scale: opts.scale || 1,
  };
}

async function loadAndPrint(win, loader, opts) {
  try {
    await loader();
    await new Promise((r) => setTimeout(r, opts.settleMs ?? 400));
    const buf = await win.webContents.printToPDF(pdfOptions(opts));
    return buf;
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

async function htmlToPdf(html, opts = {}) {
  const dir = path.join(os.tmpdir(), 'PDFEditor', crypto.randomUUID());
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'page.html');
  await fs.writeFile(file, html, 'utf8');
  const win = hiddenWindow();
  return loadAndPrint(win, () => win.loadFile(file), opts);
}

async function urlToPdf(url, opts = {}) {
  const win = hiddenWindow();
  win.webContents.setUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36');
  return loadAndPrint(win, async () => {
    const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('The page took too long to load.')), opts.timeoutMs ?? 45000));
    await Promise.race([win.loadURL(url), timeout]);
    // let lazy images/fonts settle
    await new Promise((r) => setTimeout(r, opts.settleMs ?? 1500));
  }, opts);
}

async function printHtml(html) {
  const dir = path.join(os.tmpdir(), 'PDFEditor', crypto.randomUUID());
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'print.html');
  await fs.writeFile(file, html, 'utf8');
  const win = hiddenWindow();
  await win.loadFile(file);
  await new Promise((r) => setTimeout(r, 300));
  return new Promise((resolve) => {
    win.webContents.print({ silent: false, printBackground: true }, (success, reason) => {
      if (!win.isDestroyed()) win.destroy();
      resolve({ success, reason });
    });
  });
}

function register() {
  ipcMain.handle('render:htmlToPdf', async (_e, html, opts) => htmlToPdf(html, opts));
  ipcMain.handle('render:urlToPdf', async (_e, url, opts) => urlToPdf(url, opts));
  ipcMain.handle('render:printHtml', async (_e, html) => printHtml(html));
}

module.exports = { register, htmlToPdf, urlToPdf };
