const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('pdfEditor', {
  platform: process.platform,
  filePath: (file) => { try { return webUtils.getPathForFile(file); } catch { return file?.path || null; } },
  // dialogs
  openFiles: (opts) => invoke('dialog:open', opts),
  chooseFolder: (opts) => invoke('dialog:folder', opts),
  saveFile: (opts) => invoke('dialog:save', opts),
  message: (opts) => invoke('dialog:message', opts),
  // fs
  readFile: (p) => invoke('fs:read', p),
  readText: (p) => invoke('fs:readText', p),
  writeFile: (p, data) => invoke('fs:write', p, data),
  stat: (p) => invoke('fs:stat', p),
  exists: (p) => invoke('fs:exists', p),
  listDir: (p) => invoke('fs:list', p),
  mkdir: (p) => invoke('fs:mkdir', p),
  remove: (p) => invoke('fs:remove', p),
  copyFile: (a, b) => invoke('fs:copy', a, b),
  tempDir: () => invoke('fs:tempDir'),
  tempFile: (data, ext) => invoke('fs:tempFile', data, ext),
  pathInfo: (p) => invoke('path:info', p),
  pathJoin: (...parts) => invoke('path:join', ...parts),
  homeDir: () => invoke('path:home'),
  documentsDir: () => invoke('path:documents'),
  downloadsDir: () => invoke('path:downloads'),
  // shell / clipboard
  openPath: (p) => invoke('shell:open', p),
  showInFolder: (p) => invoke('shell:show', p),
  openExternal: (url) => invoke('shell:external', url),
  clipboardWriteText: (t) => invoke('clipboard:writeText', t),
  clipboardReadText: () => invoke('clipboard:readText'),
  clipboardWriteImage: (dataUrl) => invoke('clipboard:writeImage', dataUrl),
  clipboardReadImage: () => invoke('clipboard:readImage'),
  // helpers
  locateHelper: (name) => invoke('helper:locate', name),
  runHelper: (name, args, opts) => invoke('helper:run', name, args, opts),
  helperVersion: (name) => invoke('helper:version', name),
  // render
  htmlToPdf: (html, opts) => invoke('render:htmlToPdf', html, opts),
  urlToPdf: (url, opts) => invoke('render:urlToPdf', url, opts),
  printHtml: (html) => invoke('render:printHtml', html),
  // ai
  aiProviders: () => invoke('ai:providers'),
  aiComplete: (req) => invoke('ai:complete', req),
  aiModels: (endpoint, key, requiresKey) => invoke('ai:models', endpoint, key, requiresKey),
  aiNormalizeEndpoint: (s) => invoke('ai:normalizeEndpoint', s),
  // secrets
  secretGet: (n) => invoke('secrets:get', n),
  secretSet: (n, v) => invoke('secrets:set', n, v),
  secretHas: (n) => invoke('secrets:has', n),
  secretsEncrypted: () => invoke('secrets:encrypted'),
  // digital signatures
  signCertInfo: (p12Path, passphrase) => invoke('sign:certInfo', p12Path, passphrase),
  signApply: (bytes, options) => invoke('sign:apply', bytes, options),
  signVerify: (bytes) => invoke('sign:verify', bytes),
  signRevocation: (bytes, index) => invoke('sign:revocation', bytes, index),
  // scanners (WIA)
  scanList: () => invoke('scan:list'),
  scanCaps: (deviceId) => invoke('scan:caps', deviceId),
  scanAcquire: (options) => invoke('scan:acquire', options),
  scanDialog: () => invoke('scan:dialog'),
  // Windows Explorer right-click commands
  shellStatus: () => invoke('shell:status'),
  shellRegister: () => invoke('shell:register'),
  shellUnregister: () => invoke('shell:unregister'),
  onShellAction: (cb) => { const h = (_e, a) => cb(a); ipcRenderer.on('shell-action', h); return () => ipcRenderer.removeListener('shell-action', h); },
  // license
  licenseStatus: () => invoke('license:status'),
  licenseVerify: (k) => invoke('license:verify', k),
  licenseActivate: (k) => invoke('license:activate', k),
  licenseDeactivate: () => invoke('license:deactivate'),
  startTrial: () => invoke('license:startTrial'),
  touchTrial: () => invoke('license:touch'),
  // settings / recents / app
  settingsGet: () => invoke('settings:get'),
  settingsSet: (patch) => invoke('settings:set', patch),
  recentsGet: () => invoke('recents:get'),
  recentsAdd: (p) => invoke('recents:add', p),
  recentsClear: () => invoke('recents:clear'),
  appInfo: () => invoke('app:info'),
  // window
  windowMinimize: () => invoke('window:minimize'),
  windowMaximize: () => invoke('window:maximize'),
  windowClose: () => invoke('window:close'),
  windowIsMaximized: () => invoke('window:isMaximized'),
  windowFullScreen: () => invoke('window:fullscreen'),
  setDirty: (dirty) => invoke('window:dirty', dirty),
  setTitle: (t) => invoke('window:title', t),
  thirdPartyLicenses: () => invoke('app:thirdParty'),
  smokeReport: (report) => invoke('smoke:report', report),
  // events from main
  onMenu: (cb) => { const h = (_e, msg) => cb(msg); ipcRenderer.on('menu:action', h); return () => ipcRenderer.removeListener('menu:action', h); },
  onOpenPaths: (cb) => { const h = (_e, paths) => cb(paths); ipcRenderer.on('open-paths', h); return () => ipcRenderer.removeListener('open-paths', h); },
  onWindowState: (cb) => { const h = (_e, s) => cb(s); ipcRenderer.on('window:state', h); return () => ipcRenderer.removeListener('window:state', h); },
  onSmoke: (cb) => { const h = (_e, s) => cb(s); ipcRenderer.on('smoke:run', h); return () => ipcRenderer.removeListener('smoke:run', h); },
});
