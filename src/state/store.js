// Central application state (zustand). Tabs own document bytes + a pdf.js
// document; every edit produces new bytes and an undo snapshot.
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { loadDocument, PasswordRequired, getOutline, searchDocument } from '../core/pdfEngine.js';
import { writeAnnotations } from '../core/annotWriter.js';
import { uid, baseName, toU8, friendlyError } from '../core/util.js';
import { limitHistory } from '../core/history.js';
import { checkpoint } from '../core/tasks.js';
import { removeRecovery, flushRecovery } from './recovery.js';

const api = () => window.pdfEditor;
const UNDO_LIMIT = 50;

const DEFAULT_SETTINGS = {
  theme: 'auto', defaultZoom: 100, defaultDisplayMode: 'continuous', author: '', autoSave: true, showWelcomeTips: true,
  favoriteTools: [], recentTools: [],
  ai: { provider: 'anthropic', model: 'claude-opus-4-8', models: {}, customEndpoint: '', customRequiresKey: true },
};

function loadSettings() {
  try { const s = JSON.parse(localStorage.getItem('pdfeditor.settings') || '{}'); return { ...DEFAULT_SETTINGS, ...s, ai: { ...DEFAULT_SETTINGS.ai, ...(s.ai || {}) } }; } catch { return DEFAULT_SETTINGS; }
}
function loadBookmarks(path) { try { return JSON.parse(localStorage.getItem(`pdfeditor.bm:${path}`) || '[]'); } catch { return []; } }
function saveBookmarks(path, list) { if (path) localStorage.setItem(`pdfeditor.bm:${path}`, JSON.stringify(list)); }

export const useStore = create((set, get) => ({
  tabs: [], activeId: null,
  ui: {
    ribbonTab: 'home', sidebarVisible: true, sidebarTab: 'thumbnails', nightMode: false, readingMode: false, compareMode: false,
    tool: 'hand', sheet: null, toast: null, allTools: false, busy: null, windowMax: false, fullscreen: false, selectedAnnotId: null, selectedText: '',
    scrollToPage: 0, dragOver: false, fieldType: 'text',
  },
  style: { color: '#ffd400', opacity: 1, width: 3, fontSize: 14, textColor: '#111111', shapeColor: '#e11d48', inkColor: '#2563eb' },
  settings: loadSettings(),
  license: { isPro: false, source: 'free', license: null, trial: { started: false, active: false, daysRemaining: 0 }, appVersion: '1.0.0' },
  recents: [], helpers: { qpdf: null, soffice: null, checked: false }, appInfo: null,

  // ── selectors ────────────────────────────────────────────────────────────
  active() { const s = get(); return s.tabs.find((t) => t.id === s.activeId) || null; },

  // ── ui ───────────────────────────────────────────────────────────────────
  setUi(patch) { set((s) => ({ ui: { ...s.ui, ...(typeof patch === 'function' ? patch(s.ui) : patch) } })); },
  setStyle(patch) { set((s) => ({ style: { ...s.style, ...patch } })); },
  setFieldType(fieldType) { set((s) => ({ ui: { ...s.ui, fieldType, tool: 'field' } })); },
  /** The drawing scale is a property of the document, not of the app. */
  setMeasureScale(measureScale) { const t = get().active(); if (t) get().patchTab(t.id, { measureScale }); },
  setTool(tool) { set((s) => ({ ui: { ...s.ui, tool: s.ui.tool === tool && tool !== 'hand' ? 'hand' : tool, selectedAnnotId: null } })); },
  openSheet(id, props = {}) { set((s) => ({ ui: { ...s.ui, sheet: { id, props }, allTools: false } })); },
  closeSheet() { set((s) => ({ ui: { ...s.ui, sheet: null } })); },
  toast(message, { error = false, ms = 3200, icon } = {}) {
    if (/Operation cancelled|AbortError/.test(String(message))) { message = 'Operation cancelled'; error = false; }
    const id = uid();
    set((s) => ({ ui: { ...s.ui, toast: { id, message, error, icon } } }));
    setTimeout(() => set((s) => (s.ui.toast?.id === id ? { ui: { ...s.ui, toast: null } } : {})), ms);
  },
  async busy(message, fn, { progress, cancellable = false } = {}) {
    if (get().ui.busy) throw new Error('Another operation is already running.');
    const controller = new AbortController();
    const cancel = cancellable ? () => {
      controller.abort();
      set((s) => ({ ui: { ...s.ui, busy: { ...s.ui.busy, message: 'Cancelling…', cancelling: true } } }));
    } : null;
    set((s) => ({ ui: { ...s.ui, busy: { message, progress: progress ?? null, cancel } } }));
    const update = (m, p) => {
      checkpoint(controller.signal);
      set((s) => ({ ui: { ...s.ui, busy: { ...s.ui.busy, message: m ?? s.ui.busy?.message, progress: p ?? null } } }));
    };
    update.signal = controller.signal;
    update.checkpoint = () => checkpoint(controller.signal);
    try { const result = await fn(update); checkpoint(controller.signal); return result; }
    finally { set((s) => ({ ui: { ...s.ui, busy: null } })); }
  },
  saveSettings(patch) {
    set((s) => {
      const settings = { ...s.settings, ...patch, ai: { ...s.settings.ai, ...(patch.ai || {}) } };
      localStorage.setItem('pdfeditor.settings', JSON.stringify(settings));
      return { settings };
    });
  },

  // ── init ─────────────────────────────────────────────────────────────────
  async init() {
    const [status, recents, info] = await Promise.all([api().licenseStatus(), api().recentsGet(), api().appInfo()]);
    set({ license: status, recents, appInfo: info });
    const [q, so] = await Promise.all([api().locateHelper('qpdf'), api().locateHelper('soffice')]);
    set({ helpers: { qpdf: q.path, soffice: so.path, checked: true, qpdfHint: q.hint, sofficeHint: so.hint } });
    api().touchTrial().then((s) => set({ license: s })).catch(() => {});
  },
  async refreshLicense() { const s = await api().licenseStatus(); set({ license: s }); return s; },
  async refreshHelpers() {
    const [q, so] = await Promise.all([api().locateHelper('qpdf'), api().locateHelper('soffice')]);
    set({ helpers: { qpdf: q.path, soffice: so.path, checked: true, qpdfHint: q.hint, sofficeHint: so.hint } });
  },

  /** Run `fn` if Pro (or trial). Otherwise starts the trial on first use or shows the paywall. */
  async requirePro(feature, fn) {
    const { license } = get();
    if (license.isPro) return fn();
    if (!license.trial?.started) {
      const s = await api().startTrial();
      set({ license: s });
      if (s.isPro) { get().toast('Your 7-day Pro trial has started — every tool is unlocked.', { icon: 'sparkles', ms: 5000 }); return fn(); }
    }
    get().openSheet('paywall', { feature });
    return undefined;
  },

  // ── documents ────────────────────────────────────────────────────────────
  async openPath(path, { newTab = true } = {}) {
    try {
      const raw = await api().readFile(path);
      const bytes = toU8(raw);
      return await get().openBytes(bytes, { name: baseName(path), path, newTab });
    } catch (e) { get().toast(`Could not open file: ${friendlyError(e)}`, { error: true }); return null; }
  },

  async openBytes(bytes, { name = 'Untitled.pdf', path = null, newTab = true, password, replaceTabId } = {}) {
    let pdf;
    try { pdf = await loadDocument(bytes, password); }
    catch (e) {
      if (e instanceof PasswordRequired) { get().openSheet('unlock', { pending: { bytes, name, path, replaceTabId }, wrong: e.wrong }); return null; }
      get().toast(`Could not open ${name}: ${friendlyError(e)}`, { error: true });
      return null;
    }
    const s = get();
    const existing = replaceTabId ? s.tabs.find((t) => t.id === replaceTabId) : (!newTab ? s.active() : null);
    const tab = {
      id: existing?.id || uid(), name, path, bytes, pdf, numPages: pdf.numPages, page: 1,
      zoom: s.settings.defaultZoom / 100, zoomMode: 'width', displayMode: s.settings.defaultDisplayMode || 'continuous',
      annots: [], undo: [], redo: [], dirty: false, history: [1], historyIndex: 0, bookmarks: loadBookmarks(path),
      search: { query: '', results: [], index: -1 }, password: password || null, outline: [], fileSize: bytes.length, docVersion: 1,
      layerConfig: null, rotationDelta: 0,
    };
    if (existing?.pdf) { try { existing.pdf.destroy(); } catch {} }
    set((st) => ({ tabs: existing ? st.tabs.map((t) => (t.id === existing.id ? tab : t)) : [...st.tabs, tab], activeId: tab.id, ui: { ...st.ui, compareMode: false, selectedAnnotId: null } }));
    if (path) api().recentsAdd(path).then((r) => set({ recents: r })).catch(() => {});
    getOutline(pdf).then((outline) => get().patchTab(tab.id, { outline })).catch(() => {});
    api().setTitle(`${name} — SKPdfEditor`);
    return tab;
  },

  patchTab(id, patch) { set((s) => {
    const tabs = s.tabs.map((t) => (t.id === id ? { ...t, ...(typeof patch === 'function' ? patch(t) : patch) } : t));
    const changed = tabs.find((t) => t.id === id), previous = s.tabs.find((t) => t.id === id);
    return { tabs: changed && (changed.undo !== previous.undo || changed.redo !== previous.redo) ? limitHistory(tabs) : tabs };
  }); },

  newTab() {
    const tab = { id: uid(), name: 'New Tab', path: null, bytes: null, pdf: null, numPages: 0, page: 1, zoom: 1, zoomMode: 'width', displayMode: 'continuous', annots: [], undo: [], redo: [], dirty: false, history: [], historyIndex: -1, bookmarks: [], search: { query: '', results: [], index: -1 }, outline: [], fileSize: 0, docVersion: 0, empty: true };
    set((s) => ({ tabs: [...s.tabs, tab], activeId: tab.id }));
  },

  setActive(id) { set((s) => ({ activeId: id, ui: { ...s.ui, selectedAnnotId: null } })); const t = get().active(); api().setTitle(t?.name ? `${t.name} — SKPdfEditor` : 'SKPdfEditor'); },

  async closeTab(id, { force = false } = {}) {
    if (!force && get().ui.busy) { get().toast('Finish or cancel the running operation before closing a tab.'); return false; }
    const tab = get().tabs.find((t) => t.id === id);
    if (!tab) return true;
    if (!force && (tab.dirty || tab.annots.length)) {
      const r = await api().message({ type: 'question', message: `Save changes to “${tab.name}”?`, detail: 'Your changes will be lost if you don’t save them.', buttons: ['Save', 'Don’t Save', 'Cancel'], defaultId: 0, cancelId: 2 });
      if (r === 2) return false;
      if (r === 0) {
        const ok = await get().saveTab(id);
        const current = get().tabs.find((t) => t.id === id);
        if (!ok || current?.dirty || current?.annots.length) return false;
      }
    }
    try { tab.pdf?.destroy(); } catch {}
    set((s) => {
      const tabs = s.tabs.filter((t) => t.id !== id);
      const activeId = s.activeId === id ? (tabs.at(-1)?.id ?? null) : s.activeId;
      return { tabs, activeId, ui: { ...s.ui, compareMode: false } };
    });
    await removeRecovery(tab.id);
    if (tab.recoveryId) await removeRecovery(tab.recoveryId);
    return true;
  },

  async requestClose() {
    if (get().ui.busy) { get().toast('Finish or cancel the running operation before closing.'); return false; }
    let allow = false;
    get().setUi({ closing: true });
    try {
      for (const tab of get().tabs) {
        if (!(tab.dirty || tab.annots.length)) continue;
        get().setActive(tab.id);
        const choice = await api().message({ type: 'question', message: `Save changes to “${tab.name}”?`,
          detail: 'Your changes will be lost if you don’t save them.', buttons: ['Save', 'Don’t Save', 'Cancel'], defaultId: 0, cancelId: 2 });
        if (choice === 2) return false;
        if (choice === 0) {
          if (!await get().saveTab(tab.id)) return false;
          const current = get().tabs.find((t) => t.id === tab.id);
          if (current?.dirty || current?.annots.length) return false;
        }
      }
      await flushRecovery();
      for (const tab of get().tabs) {
        await removeRecovery(tab.id);
        if (tab.recoveryId) await removeRecovery(tab.recoveryId);
      }
      allow = true;
      return true;
    } finally { if (!allow) get().setUi({ closing: false }); }
  },

  /** Replace the active document bytes (structural edit). Pending annotations are committed first. */
  async replaceBytes(id, produce, { label = 'Edit', keepPage = true, page, signal, annots } = {}) {
    checkpoint(signal);
    const tab = get().tabs.find((t) => t.id === id);
    if (!tab?.bytes) return null;
    let baseBytes = tab.bytes;
    const pending = annots ?? tab.annots;
    if (pending.length) baseBytes = await writeAnnotations(tab.bytes, pending, { author: get().settings.author });
    const newBytes = typeof produce === 'function' ? await produce(baseBytes) : produce;
    if (!newBytes) return null;
    checkpoint(signal);
    const pdf = await loadDocument(newBytes, tab.password);
    const current = get().tabs.find((t) => t.id === id);
    if (signal?.aborted || !current || current.bytes !== tab.bytes || current.annots !== tab.annots) {
      await pdf.destroy();
      checkpoint(signal);
      throw new Error('The document changed while processing. Please run the operation again.');
    }
    const undo = pushUndo(tab.undo, { bytes: tab.bytes, annots: tab.annots, page: tab.page, label });
    const oldPdf = tab.pdf;
    const nextPage = page ?? (keepPage ? Math.min(tab.page, pdf.numPages) : 1);
    get().patchTab(id, { bytes: newBytes, pdf, numPages: pdf.numPages, annots: [], undo, redo: [], dirty: true, page: nextPage, docVersion: tab.docVersion + 1, fileSize: newBytes.length });
    set((s) => ({ ui: { ...s.ui, selectedAnnotId: null } }));
    getOutline(pdf).then((outline) => get().patchTab(id, { outline })).catch(() => {});
    setTimeout(() => { try { oldPdf?.destroy(); } catch {} }, 1500);
    return newBytes;
  },

  /** Bytes of the active tab with pending annotations applied (does not modify state). */
  async exportBytes(id) {
    const tab = get().tabs.find((t) => t.id === (id || get().activeId));
    if (!tab?.bytes) return null;
    return tab.annots.length ? writeAnnotations(tab.bytes, tab.annots, { author: get().settings.author }) : tab.bytes;
  },

  async saveTab(id, { as = false } = {}) {
    const tab = get().tabs.find((t) => t.id === (id || get().activeId));
    if (!tab?.bytes) return false;
    let path = tab.path;
    if (as || !path) {
      path = await api().saveFile({ defaultPath: tab.name || 'document.pdf', kind: 'pdf' });
      if (!path) return false;
    }
    try {
      await get().busy('Saving…', async () => {
        if (tab.annots.length) await get().replaceBytes(tab.id, (b) => b, { label: 'Save annotations' });
        const snapshot = get().tabs.find((t) => t.id === tab.id);
        const bytes = snapshot.bytes;
        await api().writeFile(path, bytes);
        const current = get().tabs.find((t) => t.id === tab.id);
        if (!current) return;
        const unchanged = current.bytes === bytes && current.annots === snapshot.annots;
        get().patchTab(tab.id, { path, name: baseName(path), dirty: !unchanged, fileSize: current.bytes.length });
        if (unchanged) {
          await removeRecovery(tab.id);
          if (tab.recoveryId) await removeRecovery(tab.recoveryId);
        }
      });
      api().recentsAdd(path).then((r) => set({ recents: r })).catch(() => {});
      api().setTitle(`${baseName(path)} — SKPdfEditor`);
      get().toast(`Saved ${baseName(path)}`, { icon: 'check' });
      return true;
    } catch (e) { get().toast(`Save failed: ${friendlyError(e)}`, { error: true }); return false; }
  },

  markDirty(id) { get().patchTab(id, { dirty: true }); },

  // ── navigation ───────────────────────────────────────────────────────────
  goToPage(n, { record = true } = {}) {
    const tab = get().active();
    if (!tab?.pdf) return;
    const page = Math.max(1, Math.min(tab.numPages, Math.round(n)));
    const patch = { page };
    if (record && page !== tab.page) {
      const history = tab.history.slice(0, tab.historyIndex + 1).concat(page).slice(-100);
      patch.history = history; patch.historyIndex = history.length - 1;
    }
    get().patchTab(tab.id, patch);
    set((s) => ({ ui: { ...s.ui, scrollToPage: s.ui.scrollToPage + 1 } }));
  },
  /** Called by the viewer when scrolling changes the visible page (no scroll-to). */
  setVisiblePage(n) {
    const tab = get().active();
    if (!tab || tab.page === n) return;
    get().patchTab(tab.id, { page: n });
  },
  nextPage() { const t = get().active(); if (t) get().goToPage(t.page + 1); },
  prevPage() { const t = get().active(); if (t) get().goToPage(t.page - 1); },
  firstPage() { get().goToPage(1); },
  lastPage() { const t = get().active(); if (t) get().goToPage(t.numPages); },
  historyBack() { const t = get().active(); if (t && t.historyIndex > 0) { const i = t.historyIndex - 1; get().patchTab(t.id, { historyIndex: i, page: t.history[i] }); set((s) => ({ ui: { ...s.ui, scrollToPage: s.ui.scrollToPage + 1 } })); } },
  historyForward() { const t = get().active(); if (t && t.historyIndex < t.history.length - 1) { const i = t.historyIndex + 1; get().patchTab(t.id, { historyIndex: i, page: t.history[i] }); set((s) => ({ ui: { ...s.ui, scrollToPage: s.ui.scrollToPage + 1 } })); } },

  setZoom(z, mode = 'custom') { const t = get().active(); if (t) get().patchTab(t.id, { zoom: Math.max(0.1, Math.min(8, z)), zoomMode: mode }); },
  zoomIn() { const t = get().active(); if (t) get().setZoom(nextZoom(t.zoom, 1)); },
  zoomOut() { const t = get().active(); if (t) get().setZoom(nextZoom(t.zoom, -1)); },
  zoomFit() { const t = get().active(); if (t) get().patchTab(t.id, { zoomMode: 'fit' }); },
  zoomWidth() { const t = get().active(); if (t) get().patchTab(t.id, { zoomMode: 'width' }); },
  setDisplayMode(mode) { const t = get().active(); if (t) get().patchTab(t.id, { displayMode: mode }); },

  toggleBookmark(page) {
    const t = get().active(); if (!t) return;
    const p = page || t.page;
    const bookmarks = t.bookmarks.includes(p) ? t.bookmarks.filter((x) => x !== p) : [...t.bookmarks, p].sort((a, b) => a - b);
    get().patchTab(t.id, { bookmarks });
    saveBookmarks(t.path, bookmarks);
  },

  // ── search ───────────────────────────────────────────────────────────────
  async search(query, opts = {}) {
    const t = get().active(); if (!t?.pdf) return;
    if (!query) { get().patchTab(t.id, { search: { query: '', results: [], index: -1 } }); return; }
    const results = await searchDocument(t.pdf, query, opts);
    get().patchTab(t.id, { search: { query, results, index: results.length ? 0 : -1, ...opts } });
    if (results.length) get().goToPage(results[0].page);
  },
  searchStep(delta) {
    const t = get().active(); if (!t?.search.results.length) return;
    const n = t.search.results.length;
    const index = ((t.search.index + delta) % n + n) % n;
    get().patchTab(t.id, { search: { ...t.search, index } });
    get().goToPage(t.search.results[index].page);
  },

  // ── annotations (pending, in-memory) ─────────────────────────────────────
  addAnnot(annot) {
    const t = get().active(); if (!t) return null;
    const a = { id: uid(), created: Date.now(), author: get().settings.author, ...annot };
    const undo = pushUndo(t.undo, { bytes: t.bytes, annots: t.annots, page: t.page, label: `Add ${a.type}` });
    get().patchTab(t.id, { annots: [...t.annots, a], undo, redo: [], dirty: true });
    return a;
  },
  updateAnnot(id, patch, { undoable = true } = {}) {
    const t = get().active(); if (!t) return;
    const undo = undoable ? pushUndo(t.undo, { bytes: t.bytes, annots: t.annots, page: t.page, label: 'Edit annotation' }) : t.undo;
    get().patchTab(t.id, { annots: t.annots.map((a) => (a.id === id ? { ...a, ...patch } : a)), undo, redo: undoable ? [] : t.redo, dirty: true });
  },
  removeAnnot(id) {
    const t = get().active(); if (!t) return;
    const undo = pushUndo(t.undo, { bytes: t.bytes, annots: t.annots, page: t.page, label: 'Delete annotation' });
    get().patchTab(t.id, { annots: t.annots.filter((a) => a.id !== id), undo, redo: [], dirty: true });
    set((s) => ({ ui: { ...s.ui, selectedAnnotId: s.ui.selectedAnnotId === id ? null : s.ui.selectedAnnotId } }));
  },
  selectAnnot(id) { set((s) => ({ ui: { ...s.ui, selectedAnnotId: id } })); },
  /** Push an undo snapshot of the current state (used before drag/resize sequences). */
  snapshotUndo(label) {
    const t = get().active(); if (!t) return;
    get().patchTab(t.id, { undo: pushUndo(t.undo, { bytes: t.bytes, annots: t.annots, page: t.page, label }), redo: [] });
  },

  async undo() { await restore(get, set, 'undo'); },
  async redo() { await restore(get, set, 'redo'); },
}));

function nextZoom(z, dir) {
  const steps = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 8];
  if (dir > 0) return steps.find((s) => s > z + 0.001) ?? 8;
  return [...steps].reverse().find((s) => s < z - 0.001) ?? 0.1;
}

function pushUndo(stack, entry) {
  entry = { ...entry, at: Date.now() };
  return [...stack, entry].slice(-UNDO_LIMIT);
}

async function restore(get, set, which) {
  const t = get().active(); if (!t) return;
  const from = which === 'undo' ? t.undo : t.redo;
  if (!from.length) return;
  const entry = from.at(-1);
  const current = { bytes: t.bytes, annots: t.annots, page: t.page, label: entry.label, at: Date.now() };
  let patch = { annots: entry.annots, dirty: true, page: entry.page ?? t.page };
  if (entry.bytes !== t.bytes) {
    const pdf = await loadDocument(entry.bytes, t.password);
    const old = t.pdf;
    patch = { ...patch, bytes: entry.bytes, pdf, numPages: pdf.numPages, docVersion: t.docVersion + 1, fileSize: entry.bytes.length, page: Math.min(entry.page ?? t.page, pdf.numPages) };
    setTimeout(() => { try { old?.destroy(); } catch {} }, 1500);
    getOutline(pdf).then((outline) => get().patchTab(t.id, { outline })).catch(() => {});
  }
  if (which === 'undo') { patch.undo = t.undo.slice(0, -1); patch.redo = [...t.redo, current]; }
  else { patch.redo = t.redo.slice(0, -1); patch.undo = [...t.undo, current]; }
  get().patchTab(t.id, patch);
  set((s) => ({ ui: { ...s.ui, selectedAnnotId: null } }));
  get().toast(`${which === 'undo' ? 'Undid' : 'Redid'}: ${entry.label || 'edit'}`, { ms: 1500 });
}

export const useActive = () => useStore((s) => s.tabs.find((t) => t.id === s.activeId) || null);
export const useActions = (...keys) => useStore(useShallow((s) => Object.fromEntries(keys.map((key) => [key, s[key]]))));
export const useHasDoc = () => useStore((s) => !!s.tabs.find((t) => t.id === s.activeId)?.pdf);
export const st = () => useStore.getState();
