// File system, dialogs, shell and clipboard IPC. The renderer never gets Node
// access; every disk touch goes through here.
const { ipcMain, dialog, shell, clipboard, nativeImage, app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const tempRoot = path.join(os.tmpdir(), 'PDFEditor');

function ownerWindow(event) {
  return BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || undefined;
}

function toBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (typeof data === 'string') return Buffer.from(data, 'utf8');
  throw new Error('Unsupported data type for write');
}

const FILTERS = {
  pdf: [{ name: 'PDF documents', extensions: ['pdf'] }],
  images: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'heic', 'heif', 'tif', 'tiff', 'webp', 'svg', 'bmp', 'gif', 'avif'] }],
  office: [{ name: 'Documents', extensions: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'html', 'htm', 'epub', 'md', 'svg', 'jpg', 'jpeg', 'png', 'tif', 'tiff'] }],
  certificate: [{ name: 'Digital ID files', extensions: ['pfx', 'p12'] }],
  xfdf: [{ name: 'Comment files (XFDF)', extensions: ['xfdf', 'xml'] }],
  any: [{ name: 'All files', extensions: ['*'] }],
};

function register() {
  fsSync.mkdirSync(tempRoot, { recursive: true });

  ipcMain.handle('dialog:open', async (event, opts = {}) => {
    const filters = opts.filters ? opts.filters : FILTERS[opts.kind || 'pdf'];
    const properties = ['openFile'];
    if (opts.multi) properties.push('multiSelections');
    const result = await dialog.showOpenDialog(ownerWindow(event), {
      title: opts.title, defaultPath: opts.defaultPath, properties, filters,
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle('dialog:folder', async (event, opts = {}) => {
    const result = await dialog.showOpenDialog(ownerWindow(event), {
      title: opts.title || 'Choose a folder', properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle('dialog:save', async (event, opts = {}) => {
    const filters = opts.filters ? opts.filters : FILTERS[opts.kind || 'pdf'];
    const result = await dialog.showSaveDialog(ownerWindow(event), {
      title: opts.title, defaultPath: opts.defaultPath || 'document.pdf', filters,
    });
    return result.canceled ? null : result.filePath;
  });

  ipcMain.handle('dialog:message', async (event, opts = {}) => {
    const result = await dialog.showMessageBox(ownerWindow(event), {
      type: opts.type || 'question', title: opts.title || 'SKPdfEditor', message: opts.message || '',
      detail: opts.detail, buttons: opts.buttons || ['OK'], defaultId: opts.defaultId ?? 0, cancelId: opts.cancelId ?? (opts.buttons ? opts.buttons.length - 1 : 0),
      noLink: true,
    });
    return result.response;
  });

  ipcMain.handle('fs:read', async (_e, filePath) => {
    const buf = await fs.readFile(filePath);
    return buf; // structured clone → Uint8Array in renderer
  });
  ipcMain.handle('fs:readText', async (_e, filePath) => fs.readFile(filePath, 'utf8'));
  ipcMain.handle('fs:write', async (_e, filePath, data) => {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    // Write to a sibling temp file then rename so a crash mid-write never
    // leaves a truncated document where the original was.
    const tmp = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fs.writeFile(tmp, toBuffer(data));
    await fs.rename(tmp, filePath);
    return true;
  });
  ipcMain.handle('fs:stat', async (_e, filePath) => {
    try {
      const st = await fs.stat(filePath);
      return { size: st.size, mtime: st.mtimeMs, isDir: st.isDirectory(), exists: true };
    } catch { return { exists: false }; }
  });
  ipcMain.handle('fs:exists', async (_e, p) => fsSync.existsSync(p));
  ipcMain.handle('fs:list', async (_e, dir) => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries.map((d) => ({ name: d.name, path: path.join(dir, d.name), isDir: d.isDirectory() }));
  });
  ipcMain.handle('fs:mkdir', async (_e, dir) => { await fs.mkdir(dir, { recursive: true }); return dir; });
  ipcMain.handle('fs:remove', async (_e, p) => { await fs.rm(p, { recursive: true, force: true }); return true; });
  ipcMain.handle('fs:copy', async (_e, from, to) => { await fs.copyFile(from, to); return true; });
  ipcMain.handle('fs:tempDir', async () => {
    const dir = path.join(tempRoot, crypto.randomUUID());
    await fs.mkdir(dir, { recursive: true });
    return dir;
  });
  ipcMain.handle('fs:tempFile', async (_e, data, ext = 'pdf') => {
    const dir = path.join(tempRoot, crypto.randomUUID());
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, `file.${ext}`);
    await fs.writeFile(file, toBuffer(data));
    return file;
  });
  ipcMain.handle('path:info', async (_e, p) => ({
    dir: path.dirname(p), base: path.basename(p), ext: path.extname(p), name: path.basename(p, path.extname(p)), sep: path.sep,
  }));
  ipcMain.handle('path:join', async (_e, ...parts) => path.join(...parts));
  ipcMain.handle('path:home', async () => app.getPath('home'));
  ipcMain.handle('path:documents', async () => app.getPath('documents'));
  ipcMain.handle('path:downloads', async () => app.getPath('downloads'));

  ipcMain.handle('shell:open', async (_e, p) => shell.openPath(p));
  ipcMain.handle('shell:show', async (_e, p) => { shell.showItemInFolder(p); return true; });
  ipcMain.handle('shell:external', async (_e, url) => {
    if (!/^https?:\/\//i.test(url) && !/^mailto:/i.test(url)) return false;
    await shell.openExternal(url); return true;
  });

  ipcMain.handle('clipboard:writeText', async (_e, text) => { clipboard.writeText(String(text ?? '')); return true; });
  ipcMain.handle('clipboard:readText', async () => clipboard.readText());
  ipcMain.handle('clipboard:writeImage', async (_e, dataUrl) => {
    clipboard.writeImage(nativeImage.createFromDataURL(dataUrl)); return true;
  });
  ipcMain.handle('clipboard:readImage', async () => {
    const img = clipboard.readImage();
    return img.isEmpty() ? null : img.toDataURL();
  });
}

module.exports = { register, tempRoot };
