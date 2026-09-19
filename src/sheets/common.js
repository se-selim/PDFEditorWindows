// Helpers shared by sheets: save-as flows, opening results in a new tab.
import { useStore } from '../state/store.js';
import { baseName, stripExt, joinPath, dirName } from '../core/util.js';

export const api = () => window.pdfEditor;
export const st = () => useStore.getState();

export function suggestName(tab, suffix, ext = 'pdf') {
  const base = tab?.name ? stripExt(tab.name) : 'document';
  return `${base}${suffix ? `-${suffix}` : ''}.${ext}`;
}

/** Save bytes via dialog; returns path or null. */
export async function saveBytesAs(bytes, { defaultPath, kind = 'pdf', filters } = {}) {
  const p = await api().saveFile({ defaultPath, kind, filters });
  if (!p) return null;
  await api().writeFile(p, bytes);
  return p;
}

/** Offer to open a produced PDF in a new tab. */
export async function openResult(bytes, name, { ask = true } = {}) {
  const s = st();
  if (!ask) return s.openBytes(bytes, { name, newTab: true });
  const r = await api().message({ type: 'question', message: 'Open the result in a new tab?', buttons: ['Open', 'Not now'], defaultId: 0, cancelId: 1 });
  if (r === 0) return s.openBytes(bytes, { name, newTab: true });
  return null;
}

/** Result choice for tools that produce a new PDF: replace current tab, open new tab or save to disk. */
export async function deliver(bytes, { tab, name, mode = 'ask', label = 'Result' }) {
  const s = st();
  if (mode === 'replace' && tab) { await s.replaceBytes(tab.id, bytes, { label }); s.toast(`${label} applied to ${tab.name}`, { icon: 'check' }); return 'replaced'; }
  if (mode === 'newTab') { await s.openBytes(bytes, { name, newTab: true }); return 'opened'; }
  if (mode === 'save') { const p = await saveBytesAs(bytes, { defaultPath: name }); if (p) s.toast(`Saved ${baseName(p)}`, { icon: 'check' }); return p ? 'saved' : null; }
  return null;
}

export async function readPathBytes(p) { return new Uint8Array(await api().readFile(p)); }
export { baseName, stripExt, joinPath, dirName };
