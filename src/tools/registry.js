// All Tools launcher registry — categories, badges and the action each tile runs.
export const CATEGORIES = [
  ['organize', 'Organize', '#22c55e'], ['convert', 'Convert', '#ec4899'], ['editSign', 'Edit & Sign', '#f97316'],
  ['security', 'Security', '#ef4444'], ['optimize', 'Optimize', '#14b8a6'], ['create', 'Create', '#3b82f6'], ['ai', 'AI & Compare', '#a855f7'],
];

/** run(store) — store is the zustand state object */
export const TOOLS = [
  // Organize
  { id: 'merge', name: 'Merge PDFs', subtitle: 'Combine files into one', icon: 'GitMerge', category: 'organize', needsDocument: false, run: (s) => s.openSheet('merge') },
  { id: 'split', name: 'Split PDF', subtitle: 'Divide into pieces', icon: 'Scissors', category: 'organize', needsDocument: true, run: (s) => s.openSheet('split') },
  { id: 'compress', name: 'Compress PDF', subtitle: 'Reduce file size', icon: 'FileDown', category: 'organize', needsDocument: true, pro: 'compress', run: (s) => s.openSheet('compress') },
  { id: 'crop', name: 'Crop Pages', subtitle: 'Trim margins', icon: 'Crop', category: 'organize', needsDocument: true, run: (s) => s.openSheet('crop') },
  { id: 'pageLayout', name: 'Page Layout', subtitle: 'N-up · resize · halve', icon: 'LayoutGrid', category: 'organize', needsDocument: true, pro: 'pageLayout', run: (s) => s.openSheet('pageLayout') },
  { id: 'pageLabels', name: 'Page Labels', subtitle: 'i, ii, iii then 1, 2, 3', icon: 'ListOrdered', category: 'organize', needsDocument: true, run: (s) => s.openSheet('pageLabels') },
  { id: 'reorder', name: 'Reorder Pages', subtitle: 'Drag in thumbnails', icon: 'Grid2x2', category: 'organize', needsDocument: true, run: (s) => s.setUi({ sidebarVisible: true, sidebarTab: 'thumbnails' }) },
  { id: 'overlay', name: 'PDF Overlay', subtitle: 'Stack two PDFs', icon: 'Layers', category: 'organize', needsDocument: true, pro: 'overlay', run: (s) => s.openSheet('overlay') },
  // Convert
  { id: 'convert', name: 'Convert Documents', subtitle: 'Office ↔ PDF', icon: 'ArrowLeftRight', category: 'convert', needsDocument: false, pro: 'officeConversion', run: (s) => s.openSheet('convert') },
  { id: 'imagesToPdf', name: 'Images to PDF', subtitle: 'JPG/PNG/HEIC → PDF', icon: 'Images', category: 'convert', needsDocument: false, run: (s) => s.openSheet('imagesToPdf') },
  { id: 'webpage', name: 'Webpage to PDF', subtitle: 'Capture a URL', icon: 'Globe', category: 'convert', needsDocument: false, run: (s) => s.openSheet('webpage') },
  { id: 'markdown', name: 'Markdown to PDF', subtitle: 'Render .md', icon: 'FileText', category: 'convert', needsDocument: false, run: (s) => s.openSheet('markdown') },
  { id: 'exportImages', name: 'PDF to Images', subtitle: 'Export pages', icon: 'Image', category: 'convert', needsDocument: true, run: (s) => s.openSheet('exportImages') },
  { id: 'wordExport', name: 'Export to Word', subtitle: 'Word/RTF/MD/HTML', icon: 'FileType', category: 'convert', needsDocument: true, pro: 'wordExport', run: (s) => s.openSheet('wordExport') },
  { id: 'imageConvert', name: 'Convert Images', subtitle: 'HEIC/WEBP/PNG/JPG', icon: 'ImageDown', category: 'convert', needsDocument: false, run: (s) => s.openSheet('imageConvert') },
  { id: 'extractImages', name: 'Extract Images', subtitle: 'Pull embedded images', icon: 'ImagePlus', category: 'convert', needsDocument: true, run: (s) => s.openSheet('extractImages') },
  // Edit & Sign
  { id: 'editText', name: 'Edit Text', subtitle: 'Change existing text on the page', icon: 'TextCursorInput', category: 'editSign', needsDocument: true, pro: 'editText', run: (s) => s.setTool('editText') },
  { id: 'signature', name: 'Sign PDF', subtitle: 'Draw or type signature', icon: 'PenLine', category: 'editSign', needsDocument: true, run: (s) => s.openSheet('signature') },
  { id: 'stamp', name: 'Stamp', subtitle: 'Approved · Draft · …', icon: 'Stamp', category: 'editSign', needsDocument: true, run: (s) => s.openSheet('stamp') },
  { id: 'insertImage', name: 'Insert Image', subtitle: 'Place an image on the page', icon: 'ImagePlus', category: 'editSign', needsDocument: true, run: (s) => s.openSheet('insertImage') },
  { id: 'headerFooter', name: 'Header & Footer', subtitle: 'Page numbers · watermark', icon: 'AlignVerticalSpaceAround', category: 'editSign', needsDocument: true, pro: 'headerFooter', run: (s) => s.openSheet('headerFooter') },
  { id: 'bates', name: 'Bates Numbering', subtitle: 'Sequential legal numbering', icon: 'Hash', category: 'editSign', needsDocument: false, pro: 'bates', run: (s) => s.openSheet('bates') },
  { id: 'metadata', name: 'Edit Metadata', subtitle: 'Title · author · keywords', icon: 'Info', category: 'editSign', needsDocument: true, run: (s) => s.openSheet('metadata') },
  { id: 'bookmarks', name: 'Edit Bookmarks', subtitle: 'Table of contents', icon: 'ListTree', category: 'editSign', needsDocument: true, run: (s) => s.openSheet('bookmarks') },
  { id: 'formFill', name: 'Fill Out Form', subtitle: 'Complete AcroForm fields', icon: 'ClipboardCheck', category: 'editSign', needsDocument: true, run: (s) => s.openSheet('formFill') },
  { id: 'formDesigner', name: 'Prepare Form', subtitle: 'Add fields, properties, tab order', icon: 'ListChecks', category: 'editSign', needsDocument: true, run: (s) => { s.setUi({ ribbonTab: 'form' }); s.openSheet('formDesigner'); } },
  { id: 'flatten', name: 'Flatten', subtitle: 'Burn in annotations', icon: 'BadgeCheck', category: 'editSign', needsDocument: true, run: (s) => s.openSheet('flatten') },
  { id: 'annotSummary', name: 'Annotation Summary', subtitle: 'Export all comments', icon: 'ClipboardList', category: 'editSign', needsDocument: true, run: (s) => s.openSheet('annotSummary') },
  { id: 'accessibility', name: 'Accessibility', subtitle: 'Check, tag and describe', icon: 'Accessibility', category: 'editSign', needsDocument: true, pro: 'accessibility', run: (s) => s.openSheet('accessibility') },
  // Security
  { id: 'encrypt', name: 'Encrypt / Protect', subtitle: 'Password + permissions', icon: 'LockKeyhole', category: 'security', needsDocument: true, pro: 'encrypt', run: (s) => s.openSheet('encrypt') },
  { id: 'unlock', name: 'Unlock PDF', subtitle: 'Remove password', icon: 'LockKeyholeOpen', category: 'security', needsDocument: true, run: (s) => s.openSheet('unlock') },
  { id: 'digitalSign', name: 'Digital Signature', subtitle: 'Sign with a certificate (PAdES)', icon: 'ShieldCheck', category: 'security', needsDocument: true, pro: 'digitalSign', run: (s) => s.openSheet('digitalSign') },
  { id: 'verifySignatures', name: 'Verify Signatures', subtitle: 'Check who signed and what changed', icon: 'ShieldQuestion', category: 'security', needsDocument: true, run: (s) => s.openSheet('digitalSign', { mode: 'verify' }) },
  { id: 'redact', name: 'Redact', subtitle: 'Permanently remove content', icon: 'EyeOff', category: 'security', needsDocument: true, run: (s) => { s.setUi({ ribbonTab: 'protect' }); s.setTool('redact'); } },
  { id: 'searchRedact', name: 'Find & Redact', subtitle: 'Redact by text or pattern', icon: 'ScanSearch', category: 'security', needsDocument: true, run: (s) => s.openSheet('searchRedact') },
  // Optimize
  { id: 'preflight', name: 'Preflight', subtitle: 'Print, archive and screen checks', icon: 'ClipboardCheck', category: 'optimize', needsDocument: true, pro: 'preflight', run: (s) => s.openSheet('preflight') },
  { id: 'pdfa', name: 'Convert to PDF/A', subtitle: 'Long-term archiving', icon: 'Archive', category: 'optimize', needsDocument: true, pro: 'pdfa', run: (s) => s.openSheet('pdfa', { mode: 'pdfa' }) },
  { id: 'spaceAudit', name: 'Space Usage', subtitle: 'What makes the file big', icon: 'PieChart', category: 'optimize', needsDocument: true, run: (s) => s.openSheet('spaceAudit') },
  { id: 'webOptimize', name: 'Web-Optimize', subtitle: 'Linearize (qpdf)', icon: 'Zap', category: 'optimize', needsDocument: true, pro: 'webOptimize', run: (s) => s.openSheet('webOptimize') },
  { id: 'repair', name: 'Repair PDF', subtitle: 'Fix corrupted files', icon: 'Wrench', category: 'optimize', needsDocument: false, pro: 'repairPDF', run: (s) => s.openSheet('repair') },
  { id: 'ocr', name: 'OCR', subtitle: 'Recognize text', icon: 'ScanText', category: 'optimize', needsDocument: true, pro: 'ocr', run: (s) => s.openSheet('ocr') },
  // Create
  { id: 'portfolio', name: 'PDF Portfolio', subtitle: 'Bundle files of any type', icon: 'FolderArchive', category: 'create', needsDocument: false, pro: 'portfolio', run: (s) => s.openSheet('portfolio') },
  { id: 'qr', name: 'QR Code', subtitle: 'Generate a QR code', icon: 'QrCode', category: 'create', needsDocument: false, run: (s) => s.openSheet('qr') },
  { id: 'passwordGen', name: 'Password Generator', subtitle: 'Secure random password', icon: 'KeyRound', category: 'create', needsDocument: false, run: (s) => s.openSheet('passwordGen') },
  { id: 'blankPage', name: 'Blank Page', subtitle: 'Insert a blank page', icon: 'FilePlus', category: 'create', needsDocument: true, run: (s) => s.openSheet('blankPage') },
  { id: 'scanner', name: 'Scan from Scanner', subtitle: 'Flatbed or document feeder → PDF', icon: 'ScanLine', category: 'create', needsDocument: false, run: (s) => s.openSheet('scanner') },
  { id: 'camera', name: 'Scan with Camera', subtitle: 'Capture pages → PDF', icon: 'Camera', category: 'create', needsDocument: false, run: (s) => s.openSheet('camera') },
  { id: 'invoice', name: 'Create Invoice', subtitle: 'Generate an invoice PDF', icon: 'Receipt', category: 'create', needsDocument: false, pro: 'invoice', run: (s) => s.openSheet('invoice') },
  // AI & Compare
  { id: 'aiAssistant', name: 'AI Assistant', subtitle: 'Chat about your PDF', icon: 'Sparkles', category: 'ai', needsDocument: true, pro: 'aiAssistant', run: (s) => s.openSheet('aiAssistant') },
  { id: 'recipes', name: 'Action Recipes', subtitle: 'Saved multi-step actions for many files', icon: 'ListChecks', category: 'optimize', needsDocument: false, pro: 'batch', run: (s) => s.openSheet('recipes') },
  { id: 'aiTools', name: 'AI Tools', subtitle: 'Summarize · translate · tag', icon: 'WandSparkles', category: 'ai', needsDocument: true, pro: 'aiTools', run: (s) => s.openSheet('aiTools') },
  { id: 'compare', name: 'Compare PDFs', subtitle: 'Side-by-side + diff', icon: 'Columns2', category: 'ai', needsDocument: true, pro: 'compare', run: (s) => s.setUi({ compareMode: true }) },
  { id: 'measure', name: 'Measure', subtitle: 'Distance, perimeter and area', icon: 'RulerDimensionLine', category: 'ai', needsDocument: true, pro: 'measure', run: (s) => { s.setUi({ ribbonTab: 'tools' }); s.setTool('measureDistance'); } },
  { id: 'batch', name: 'Batch Process', subtitle: 'Many files at once', icon: 'Cog', category: 'ai', needsDocument: false, pro: 'batch', run: (s) => s.openSheet('batch') },
];

/** Launch a tool by id, enforcing document + Pro requirements. */
export function launchTool(id, store) {
  const tool = TOOLS.find((t) => t.id === id);
  if (!tool) { console.warn('unknown tool', id); return; }
  const hasDoc = !!store.active()?.pdf;
  if (tool.needsDocument && !hasDoc) { store.toast('Open a PDF first', { error: true }); return; }
  const run = () => {
    if (store.saveSettings) store.saveSettings({ recentTools: [id, ...(store.settings?.recentTools || []).filter((item) => item !== id)].slice(0, 8) });
    return tool.run(store);
  };
  if (tool.pro) return store.requirePro(tool.pro, run);
  return run();
}
