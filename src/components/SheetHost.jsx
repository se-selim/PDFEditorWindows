import React, { Suspense, lazy } from 'react';
import { useStore } from '../state/store.js';

const S = {
  merge: lazy(() => import('../sheets/MergeSheet.jsx')),
  split: lazy(() => import('../sheets/SplitSheet.jsx')),
  compress: lazy(() => import('../sheets/CompressSheet.jsx')),
  crop: lazy(() => import('../sheets/CropSheet.jsx')),
  pageLayout: lazy(() => import('../sheets/PageLayoutSheet.jsx')),
  overlay: lazy(() => import('../sheets/OverlaySheet.jsx')),
  convert: lazy(() => import('../sheets/ConvertSheet.jsx')),
  imagesToPdf: lazy(() => import('../sheets/ImagesToPdfSheet.jsx')),
  webpage: lazy(() => import('../sheets/WebpageSheet.jsx')),
  markdown: lazy(() => import('../sheets/MarkdownSheet.jsx')),
  exportImages: lazy(() => import('../sheets/ExportImagesSheet.jsx')),
  wordExport: lazy(() => import('../sheets/WordExportSheet.jsx')),
  imageConvert: lazy(() => import('../sheets/ImageConvertSheet.jsx')),
  extractImages: lazy(() => import('../sheets/ExtractImagesSheet.jsx')),
  signature: lazy(() => import('../sheets/SignatureSheet.jsx')),
  stamp: lazy(() => import('../sheets/StampSheet.jsx')),
  insertImage: lazy(() => import('../sheets/InsertImageSheet.jsx')),
  headerFooter: lazy(() => import('../sheets/HeaderFooterSheet.jsx')),
  bates: lazy(() => import('../sheets/BatesSheet.jsx')),
  metadata: lazy(() => import('../sheets/MetadataSheet.jsx')),
  bookmarks: lazy(() => import('../sheets/BookmarksSheet.jsx')),
  formFill: lazy(() => import('../sheets/FormFillSheet.jsx')),
  formDesigner: lazy(() => import('../sheets/FormDesignerSheet.jsx')),
  flatten: lazy(() => import('../sheets/FlattenSheet.jsx')),
  annotSummary: lazy(() => import('../sheets/AnnotSummarySheet.jsx')),
  encrypt: lazy(() => import('../sheets/EncryptSheet.jsx')),
  unlock: lazy(() => import('../sheets/UnlockSheet.jsx')),
  digitalSign: lazy(() => import('../sheets/DigitalSignSheet.jsx')),
  applyRedactions: lazy(() => import('../sheets/ApplyRedactionsSheet.jsx')),
  searchRedact: lazy(() => import('../sheets/SearchRedactSheet.jsx')),
  measureScale: lazy(() => import('../sheets/MeasureScaleSheet.jsx')),
  accessibility: lazy(() => import('../sheets/AccessibilitySheet.jsx')),
  preflight: lazy(() => import('../sheets/PreflightSheet.jsx')),
  pdfa: lazy(() => import('../sheets/PreflightSheet.jsx')),
  pageLabels: lazy(() => import('../sheets/PageLabelsSheet.jsx')),
  spaceAudit: lazy(() => import('../sheets/SpaceAuditSheet.jsx')),
  portfolio: lazy(() => import('../sheets/PortfolioSheet.jsx')),
  webOptimize: lazy(() => import('../sheets/QpdfSheet.jsx')),
  repair: lazy(() => import('../sheets/QpdfSheet.jsx')),
  ocr: lazy(() => import('../sheets/OcrSheet.jsx')),
  qr: lazy(() => import('../sheets/QrSheet.jsx')),
  passwordGen: lazy(() => import('../sheets/PasswordGenSheet.jsx')),
  blankPage: lazy(() => import('../sheets/BlankPageSheet.jsx')),
  camera: lazy(() => import('../sheets/CameraSheet.jsx')),
  invoice: lazy(() => import('../sheets/InvoiceSheet.jsx')),
  aiAssistant: lazy(() => import('../sheets/AIAssistantSheet.jsx')),
  aiTools: lazy(() => import('../sheets/AIToolsSheet.jsx')),
  recipes: lazy(() => import('../sheets/RecipesSheet.jsx')),
  scanner: lazy(() => import('../sheets/ScannerSheet.jsx')),
  aiSettings: lazy(() => import('../sheets/AISettingsSheet.jsx')),
  batch: lazy(() => import('../sheets/BatchSheet.jsx')),
  properties: lazy(() => import('../sheets/PropertiesSheet.jsx')),
  license: lazy(() => import('../sheets/LicenseSheet.jsx')),
  paywall: lazy(() => import('../sheets/PaywallSheet.jsx')),
  preferences: lazy(() => import('../sheets/PreferencesSheet.jsx')),
  shortcuts: lazy(() => import('../sheets/ShortcutsSheet.jsx')),
  about: lazy(() => import('../sheets/AboutSheet.jsx')),
  thirdParty: lazy(() => import('../sheets/AboutSheet.jsx')),
  privacy: lazy(() => import('../sheets/AboutSheet.jsx')),
  gotoPage: lazy(() => import('../sheets/GotoPageSheet.jsx')),
};

const NO_DOC_OK = new Set(['scanner', 'recipes', 'portfolio', 'merge', 'convert', 'imagesToPdf', 'webpage', 'markdown', 'imageConvert', 'unlock', 'repair', 'qr', 'passwordGen', 'camera', 'invoice', 'aiSettings', 'batch', 'license', 'paywall', 'preferences', 'shortcuts', 'about', 'thirdParty', 'privacy']);

export default function SheetHost() {
  const sheet = useStore((s) => s.ui.sheet);
  const hasDoc = useStore((s) => !!s.tabs.find((t) => t.id === s.activeId)?.pdf);
  if (!sheet) return null;
  const Cmp = S[sheet.id];
  if (!Cmp) return null;
  if (!hasDoc && !NO_DOC_OK.has(sheet.id) && !(sheet.id === 'unlock')) return null;
  return (
    <Suspense fallback={<div className="modal-backdrop"><div className="modal modal-loading">Loading…</div></div>}>
      <Cmp {...sheet.props} sheetId={sheet.id} />
    </Suspense>
  );
}
