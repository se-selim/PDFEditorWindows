// Menu ids (from electron/menu.cjs) and global keyboard shortcuts → store actions.
import { useEffect } from 'react';
import { useStore } from './store.js';
import { launchTool } from '../tools/registry.js';
import { flattenAnnotations } from '../core/annotWriter.js';
import * as ops from '../core/pdfOps.js';
import { printTab } from '../core/print.js';

const toolFor = { convert: 'convert', imagesToPdf: 'imagesToPdf', webpage: 'webpage', markdown: 'markdown', camera: 'camera', invoice: 'invoice', exportImages: 'exportImages', wordExport: 'wordExport', annotSummary: 'annotSummary', signature: 'signature', stamp: 'stamp', headerFooter: 'headerFooter', crop: 'crop', pageLayout: 'pageLayout', overlay: 'overlay', merge: 'merge', split: 'split', extractImages: 'extractImages', encrypt: 'encrypt', unlock: 'unlock', compress: 'compress', webOptimize: 'webOptimize', repair: 'repair', ocr: 'ocr', compare: 'compare', batch: 'batch', metadata: 'metadata', bookmarks: 'bookmarks', form: 'formFill', imageConvert: 'imageConvert', qr: 'qr', passwordGen: 'passwordGen', aiAssistant: 'aiAssistant', aiTools: 'aiTools' };

/** Save every comment in the active document (pending ones included) as XFDF. */
export async function exportComments() {
  const s = useStore.getState();
  const tab = s.active();
  if (!tab?.pdf) return;
  try {
    const { exportXfdf } = await import('../core/xfdf.js');
    const bytes = await s.exportBytes(tab.id);
    const { xml, count } = await exportXfdf(bytes, { fileName: tab.name || 'document.pdf' });
    if (!count) { s.toast('This document has no comments to export.', { error: true }); return; }
    const base = (tab.name || 'document').replace(/\.pdf$/i, '');
    const path = await window.pdfEditor.saveFile({ defaultPath: `${base}.xfdf`, kind: 'xfdf' });
    if (!path) return;
    await window.pdfEditor.writeFile(path, new TextEncoder().encode(xml));
    s.toast(`${count} comment${count === 1 ? '' : 's'} exported`, { icon: 'check' });
  } catch (e) { s.toast(`Export failed: ${e.message}`, { error: true }); }
}

/** Bring comments from an XFDF file in as pending annotations the user can review. */
export async function importComments() {
  const s = useStore.getState();
  const tab = s.active();
  if (!tab?.pdf) return;
  const [path] = (await window.pdfEditor.openFiles({ kind: 'xfdf', title: 'Import comments' })) || [];
  if (!path) return;
  try {
    const { parseXfdf } = await import('../core/xfdf.js');
    const { annots, skipped, fileName } = parseXfdf(await window.pdfEditor.readText(path), { pageCount: tab.numPages });
    if (!annots.length) { s.toast(skipped.length ? `No usable comments — ${skipped.length} skipped.` : 'That file contains no comments.', { error: true }); return; }
    const stamp = Date.now();
    const incoming = annots.map((a, i) => ({ ...a, id: `xfdf-${stamp}-${i}` }));
    s.patchTab(tab.id, (t) => ({
      annots: [...t.annots, ...incoming],
      undo: [...t.undo, { bytes: t.bytes, annots: t.annots, page: t.page, label: 'Import comments' }].slice(-50),
      redo: [], dirty: true,
    }));
    const mismatch = fileName && tab.name && fileName.toLowerCase() !== tab.name.toLowerCase() ? ` (made for ${fileName})` : '';
    s.toast(`${incoming.length} comment${incoming.length === 1 ? '' : 's'} imported${mismatch}${skipped.length ? ` · ${skipped.length} skipped` : ''} — save to keep them.`, { icon: 'check', ms: 6000 });
  } catch (e) { s.toast(`Import failed: ${e.message}`, { error: true }); }
}

export async function pageOp(label, produce, extra = {}) {
  const s = useStore.getState();
  const tab = s.active();
  if (!tab?.pdf) return;
  try { await s.busy(`${label}…`, () => s.replaceBytes(tab.id, produce, { label, ...extra })); }
  catch (e) { s.toast(`${label} failed: ${e.message}`, { error: true }); }
}

export async function flattenActive() {
  const s = useStore.getState();
  const tab = s.active();
  if (!tab?.pdf) return;
  try {
    let count = 0;
    await s.busy('Flattening annotations…', () => s.replaceBytes(tab.id, async (b) => { const r = await flattenAnnotations(b); count = r.count; return r.bytes; }, { label: 'Flatten' }));
    s.toast(count ? `${count} annotation${count === 1 ? '' : 's'} flattened into the page content` : 'Nothing to flatten (forms flattened if present)');
  } catch (e) { s.toast(`Flatten failed: ${e.message}`, { error: true }); }
}

export async function handleMenu({ id, payload }) {
  const s = useStore.getState();
  if (s.ui.busy || s.ui.closing) return;
  const tab = s.active();
  const has = !!tab?.pdf;
  const openFiles = async (newTab = true) => { const paths = await window.pdfEditor.openFiles({ kind: 'pdf', multi: true }); for (const p of paths || []) await s.openPath(p, { newTab }); };
  if (id.startsWith('tool.')) {
    const key = id.slice(5);
    if (key === 'aiSettings') return s.openSheet('aiSettings');
    return launchTool(toolFor[key] || key, s);
  }
  switch (id) {
    case 'file.open': return openFiles(!has);
    case 'file.openNewTab': return openFiles(true);
    case 'file.openPath': return s.openPath(payload);
    case 'file.clearRecents': { await window.pdfEditor.recentsClear(); useStore.setState({ recents: [] }); return; }
    case 'file.newTab': return s.newTab();
    case 'file.save': return has && s.saveTab(tab.id);
    case 'file.saveAs': return has && s.saveTab(tab.id, { as: true });
    case 'file.close': return tab && s.closeTab(tab.id);
    case 'file.print': return has && printTab(tab);
    case 'file.properties': return has && s.openSheet('properties');
    case 'app.preferences': return s.openSheet('preferences');
    case 'app.license': return s.openSheet('license');
    case 'app.thirdParty': return s.openSheet('thirdParty');
    case 'app.about': return s.openSheet('about');
    case 'edit.undo': return s.undo();
    case 'edit.redo': return s.redo();
    case 'edit.find': return s.setUi({ sidebarVisible: true, sidebarTab: 'search', focusSearch: Date.now() });
    case 'edit.findNext': return s.searchStep(1);
    case 'edit.findPrev': return s.searchStep(-1);
    case 'edit.deleteAnnotation': { const sel = s.ui.selectedAnnotId; if (sel) s.removeAnnot(sel); return; }
    case 'view.sidebar': return s.setUi((u) => ({ sidebarVisible: !u.sidebarVisible }));
    case 'view.allTools': return s.setUi({ allTools: true });
    case 'view.shortcuts': return s.openSheet('shortcuts');
    case 'view.zoomIn': return s.zoomIn();
    case 'view.zoomOut': return s.zoomOut();
    case 'view.zoom100': return s.setZoom(1);
    case 'view.fitPage': return s.zoomFit();
    case 'view.fitWidth': return s.zoomWidth();
    case 'view.mode.single': return s.setDisplayMode('single');
    case 'view.mode.continuous': return s.setDisplayMode('continuous');
    case 'view.mode.two': return s.setDisplayMode('two');
    case 'view.mode.twoContinuous': return s.setDisplayMode('twoContinuous');
    case 'view.reading': return s.setUi((u) => ({ readingMode: !u.readingMode, sidebarVisible: u.readingMode ? true : false }));
    case 'view.night': return s.setUi((u) => ({ nightMode: !u.nightMode }));
    case 'view.theme.auto': return s.saveSettings({ theme: 'auto' });
    case 'view.theme.light': return s.saveSettings({ theme: 'light' });
    case 'view.theme.dark': return s.saveSettings({ theme: 'dark' });
    case 'go.first': return s.firstPage();
    case 'go.last': return s.lastPage();
    case 'go.next': return s.nextPage();
    case 'go.prev': return s.prevPage();
    case 'go.page': return has && s.openSheet('gotoPage');
    case 'go.back': return s.historyBack();
    case 'go.forward': return s.historyForward();
    case 'go.bookmark': return s.toggleBookmark();
    case 'go.outline': return s.setUi({ sidebarVisible: true, sidebarTab: 'outline' });
    case 'doc.rotateLeft': return has && pageOp('Rotate left', (b) => ops.rotatePages(b, [tab.page - 1], -90));
    case 'doc.rotateRight': return has && pageOp('Rotate right', (b) => ops.rotatePages(b, [tab.page - 1], 90));
    case 'doc.rotateAll': return has && pageOp('Rotate all pages', (b) => ops.rotatePages(b, [...Array(tab.numPages).keys()], 90));
    case 'doc.insertBlank': return has && pageOp('Insert blank page', (b) => ops.insertBlankPage(b, tab.page), { page: tab.page + 1 });
    case 'doc.duplicate': return has && pageOp('Duplicate page', (b) => ops.duplicatePage(b, tab.page - 1), { page: tab.page + 1 });
    case 'doc.deletePage': {
      if (!has) return;
      if (tab.numPages <= 1) return s.toast('A document must keep at least one page.', { error: true });
      return pageOp('Delete page', (b) => ops.deletePages(b, [tab.page - 1]), { page: Math.min(tab.page, tab.numPages - 1) });
    }
    case 'doc.moveUp': return has && tab.page > 1 && pageOp('Move page up', (b) => ops.movePage(b, tab.page - 1, tab.page - 2), { page: tab.page - 1 });
    case 'doc.moveDown': return has && tab.page < tab.numPages && pageOp('Move page down', (b) => ops.movePage(b, tab.page - 1, tab.page), { page: tab.page + 1 });
    case 'doc.flatten': return has && flattenActive();
    default: console.warn('unhandled menu', id);
  }
}

export function useGlobalShortcuts() {
  useEffect(() => {
    const onKey = (e) => {
      const s = useStore.getState();
      if (s.ui.busy || s.ui.closing) return;
      const t = e.target;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (s.ui.sheet || s.ui.allTools) return; // modals handle their own keys
      if (e.key === 'Escape') {
        if (s.ui.placing) { s.setUi({ placing: null }); s.setTool('hand'); return; }
        if (s.ui.tool !== 'hand') { s.setTool('hand'); return; }
        if (s.ui.selectedAnnotId) { s.selectAnnot(null); return; }
        if (s.ui.readingMode) { s.setUi({ readingMode: false, sidebarVisible: true }); return; }
        if (s.ui.compareMode) { s.setUi({ compareMode: false }); return; }
        return;
      }
      if (typing) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); s.setUi({ allTools: true }); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && s.ui.selectedAnnotId) { e.preventDefault(); s.removeAnnot(s.ui.selectedAnnotId); return; }
      if (!mod) {
        if (e.key === 'PageDown') { e.preventDefault(); s.nextPage(); }
        else if (e.key === 'PageUp') { e.preventDefault(); s.prevPage(); }
        else if (e.key === 'Home' && !e.shiftKey) { e.preventDefault(); s.firstPage(); }
        else if (e.key === 'End' && !e.shiftKey) { e.preventDefault(); s.lastPage(); }
        else if (e.key === 'ArrowRight' && s.active()?.displayMode !== 'continuous') { s.nextPage(); }
        else if (e.key === 'ArrowLeft' && s.active()?.displayMode !== 'continuous') { s.prevPage(); }
        else if (e.key === 'h' || e.key === 'H') s.setTool('hand');
        else if (e.key === 'v' || e.key === 'V') s.setTool('select');
        return;
      }
      // Ctrl/Cmd combos that the native menu might not own (e.g. when focus is in the webview on Windows)
      if (e.key === '=' || e.key === '+') { e.preventDefault(); s.zoomIn(); }
      else if (e.key === '-') { e.preventDefault(); s.zoomOut(); }
      else if (e.key === '0') { e.preventDefault(); s.setZoom(1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
