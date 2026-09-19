// Renderer-side entitlement helpers. The truth lives in the main process.
export const PRO_FEATURES = {
  officeConversion: { title: 'Convert Documents', pitch: 'Convert Word, Excel, PowerPoint, ODF and EPUB files to and from PDF.' },
  wordExport: { title: 'Export to Word', pitch: 'Turn a PDF back into an editable Word, RTF, HTML or OpenDocument file.' },
  ocr: { title: 'OCR', pitch: 'Recognise text in scans and photos so they become searchable and selectable.' },
  compress: { title: 'Compress PDF', pitch: 'Shrink large PDFs for email and upload while keeping text sharp.' },
  webOptimize: { title: 'Web-Optimize', pitch: 'Linearize a PDF so it starts displaying before the whole file downloads.' },
  repairPDF: { title: 'Repair PDF', pitch: 'Rebuild the structure of a damaged PDF that other apps refuse to open.' },
  encrypt: { title: 'Encrypt & Protect', pitch: 'Apply AES-256 encryption, open passwords and permission restrictions.' },
  aiAssistant: { title: 'AI Assistant', pitch: 'Ask questions about your document using your own AI provider and key.' },
  aiTools: { title: 'AI Tools', pitch: 'Summarise, translate, proofread, extract tables and auto-tag documents.' },
  batch: { title: 'Batch Process', pitch: 'Apply the same operation across many files in one pass.' },
  invoice: { title: 'Create Invoice', pitch: 'Generate invoices, including ZUGFeRD / Factur-X electronic invoices.' },
  compare: { title: 'Compare PDFs', pitch: 'Compare two PDFs side by side with word-level difference highlighting.' },
  pageLayout: { title: 'Page Layout', pitch: 'Print multiple pages per sheet, resize to standard sizes and split spreads.' },
  overlay: { title: 'PDF Overlay', pitch: 'Stack two PDFs with opacity and alignment control, for stamps and letterheads.' },
  headerFooter: { title: 'Header & Footer', pitch: 'Add page numbers, dates and running headers across a whole document.' },
};

export const PRO_PITCH = {
  headline: 'Unlock PDF Editor Pro',
  bullets: [
    ['convert', 'Office conversion — Word, Excel, PowerPoint, ODF'],
    ['ocr', 'OCR for scans and photos'],
    ['lock', 'AES-256 encryption and permissions'],
    ['sparkles', 'AI assistant and tools, with your own provider key'],
    ['batch', 'Batch processing, compression, compare and more'],
  ],
  reassurance: 'One-time purchase. No subscription, no account, works offline.',
  purchaseUrl: 'https://se-selim.github.io/PDFEditorApp/#pricing',
  price: '$29 launch (reg. $39)',
};
