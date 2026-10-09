// Application menu. Every item dispatches an action id to the renderer, which
// owns all document state; the menu never touches files itself.
const { Menu, app, shell } = require('electron');

const isMac = process.platform === 'darwin';

function send(win, id, payload) {
  if (win && !win.isDestroyed()) win.webContents.send('menu:action', { id, payload });
}

function buildMenu({ getWindow, recents = [] }) {
  const a = (label, id, accelerator, extra = {}) => ({ label, accelerator, click: () => send(getWindow(), id), ...extra });
  const sep = { type: 'separator' };

  const recentItems = recents.length
    ? [...recents.map((p) => ({ label: p.length > 60 ? '…' + p.slice(-58) : p, click: () => send(getWindow(), 'file.openPath', p) })), sep, a('Clear Recents', 'file.clearRecents')]
    : [{ label: 'No recent files', enabled: false }];

  const template = [
    ...(isMac ? [{ label: app.name, submenu: [{ role: 'about' }, sep, a('Preferences…', 'app.preferences', 'Cmd+,'), sep, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, sep, { role: 'quit' }] }] : []),
    {
      label: '&File',
      submenu: [
        a('&Open…', 'file.open', 'CmdOrCtrl+O'),
        { label: 'Open &Recent', submenu: recentItems },
        a('Open in New &Tab…', 'file.openNewTab', 'CmdOrCtrl+Shift+T'),
        a('&New Tab', 'file.newTab', 'CmdOrCtrl+T'),
        sep,
        a('&Save', 'file.save', 'CmdOrCtrl+S'),
        a('Save &As…', 'file.saveAs', 'CmdOrCtrl+Shift+S'),
        a('&Close Tab', 'file.close', 'CmdOrCtrl+W'),
        sep,
        { label: 'Create', submenu: [
          a('Convert Documents…', 'tool.convert', 'CmdOrCtrl+Shift+K'),
          a('Images to PDF…', 'tool.imagesToPdf'),
          a('Webpage to PDF…', 'tool.webpage'),
          a('Markdown to PDF…', 'tool.markdown'),
          a('Scan with Camera…', 'tool.camera'),
          a('Create Invoice…', 'tool.invoice'),
        ] },
        { label: 'Export', submenu: [
          a('Export as Images…', 'tool.exportImages'),
          a('Export as Word / Markdown…', 'tool.wordExport'),
          a('Annotation Summary…', 'tool.annotSummary'),
        ] },
        sep,
        a('&Print…', 'file.print', 'CmdOrCtrl+P'),
        a('Document &Properties…', 'file.properties', 'CmdOrCtrl+D'),
        sep,
        ...(isMac ? [{ role: 'close' }] : [a('Preferences…', 'app.preferences', 'CmdOrCtrl+,'), sep, { role: 'quit', label: 'E&xit' }]),
      ],
    },
    {
      label: '&Edit',
      submenu: [
        a('&Undo', 'edit.undo', 'CmdOrCtrl+Z'),
        a('&Redo', 'edit.redo', 'CmdOrCtrl+Shift+Z'),
        sep,
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
        sep,
        a('&Find…', 'edit.find', 'CmdOrCtrl+F'),
        a('Find &Next', 'edit.findNext', 'F3'),
        a('Find &Previous', 'edit.findPrev', 'Shift+F3'),
        sep,
        a('Delete Selected Annotation', 'edit.deleteAnnotation', 'Delete'),
      ],
    },
    {
      label: '&View',
      submenu: [
        a('Toggle &Sidebar', 'view.sidebar', 'CmdOrCtrl+Alt+1'),
        a('&All Tools', 'view.allTools', 'CmdOrCtrl+Shift+A'),
        a('&Keyboard Shortcuts', 'view.shortcuts', 'CmdOrCtrl+/'),
        sep,
        a('Zoom &In', 'view.zoomIn', 'CmdOrCtrl+='),
        a('Zoom &Out', 'view.zoomOut', 'CmdOrCtrl+-'),
        a('&Actual Size', 'view.zoom100', 'CmdOrCtrl+0'),
        a('Fit &Page', 'view.fitPage', 'CmdOrCtrl+Alt+F'),
        a('Fit &Width', 'view.fitWidth', 'CmdOrCtrl+Alt+W'),
        sep,
        { label: 'Page Display', submenu: [
          a('Single Page', 'view.mode.single'), a('Continuous', 'view.mode.continuous'), a('Two Pages', 'view.mode.two'), a('Two Pages Continuous', 'view.mode.twoContinuous'),
        ] },
        sep,
        a('&Reading Mode', 'view.reading', 'CmdOrCtrl+Alt+R'),
        a('&Night Mode', 'view.night', 'CmdOrCtrl+Alt+N'),
        { label: 'Theme', submenu: [a('Auto', 'view.theme.auto'), a('Light', 'view.theme.light'), a('Dark', 'view.theme.dark')] },
        sep,
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [sep, { role: 'toggleDevTools' }, { role: 'reload' }]),
      ],
    },
    {
      label: '&Go',
      submenu: [
        a('&First Page', 'go.first', 'Home'), a('&Last Page', 'go.last', 'End'),
        a('&Next Page', 'go.next', 'CmdOrCtrl+Right'), a('&Previous Page', 'go.prev', 'CmdOrCtrl+Left'),
        a('Go to Page…', 'go.page', 'CmdOrCtrl+G'),
        sep,
        a('&Back', 'go.back', 'Alt+Left'), a('&Forward', 'go.forward', 'Alt+Right'),
        sep,
        a('Toggle &Bookmark', 'go.bookmark', 'CmdOrCtrl+B'),
        a('Show &Outline', 'go.outline'),
      ],
    },
    {
      label: '&Document',
      submenu: [
        a('Rotate &Left', 'doc.rotateLeft', 'CmdOrCtrl+Shift+L'), a('Rotate &Right', 'doc.rotateRight', 'CmdOrCtrl+Shift+R'), a('Rotate All Pages', 'doc.rotateAll'),
        sep,
        a('Insert &Blank Page', 'doc.insertBlank'), a('D&uplicate Page', 'doc.duplicate'), a('&Delete Page', 'doc.deletePage'),
        a('Move Page Up', 'doc.moveUp'), a('Move Page Down', 'doc.moveDown'),
        sep,
        a('Add &Signature…', 'tool.signature'), a('Stamp…', 'tool.stamp'), a('Header, Footer && Watermark…', 'tool.headerFooter'),
        a('Crop Page…', 'tool.crop'), a('Page Layout (N-up)…', 'tool.pageLayout'), a('PDF Overlay…', 'tool.overlay'),
        a('Flatten Annotations', 'doc.flatten'),
        sep,
        a('&Merge PDFs…', 'tool.merge'), a('&Split PDF…', 'tool.split'), a('Extract Images…', 'tool.extractImages'),
        sep,
        a('&Encrypt PDF…', 'tool.encrypt'), a('&Unlock PDF…', 'tool.unlock'),
        a('&Compress PDF…', 'tool.compress'), a('Web-Optimize (Linearize)…', 'tool.webOptimize'), a('Repair PDF…', 'tool.repair'),
      ],
    },
    {
      label: '&Tools',
      submenu: [
        a('&OCR…', 'tool.ocr'), a('Co&mpare PDFs', 'tool.compare'), a('&Batch Process…', 'tool.batch'),
        sep,
        a('Edit &Metadata…', 'tool.metadata'), a('Edit &Bookmarks…', 'tool.bookmarks'), a('Fill Out &Form…', 'tool.form'),
        sep,
        a('Convert Images…', 'tool.imageConvert'), a('QR Code…', 'tool.qr'), a('Password Generator…', 'tool.passwordGen'),
        sep,
        a('AI &Assistant…', 'tool.aiAssistant', 'CmdOrCtrl+Alt+A'), a('AI &Tools…', 'tool.aiTools', 'CmdOrCtrl+Alt+T'), a('AI Settings…', 'tool.aiSettings'),
      ],
    },
    {
      label: '&Help',
      submenu: [
        a('Keyboard Shortcuts', 'view.shortcuts'),
        a('Licence…', 'app.license'),
        a('Third-Party Licences', 'app.thirdParty'),
        { label: 'Website', click: () => shell.openExternal('https://se-selim.github.io/PDFEditorApp/') },
        sep,
        a('About SKPdfEditor', 'app.about'),
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}

function install(opts) { Menu.setApplicationMenu(buildMenu(opts)); }

module.exports = { install, buildMenu };
