let queue = Promise.resolve();
const enqueue = (fn) => { const work = queue.then(fn); queue = work.catch(() => {}); return work; };
export const removeRecovery = (id) => enqueue(() => window.pdfEditor.recoveryRemove(id));
export const flushRecovery = () => queue;

export function startRecovery(store) {
  let stopped = false, timer, warned = false;
  const saved = new Map();
  const capture = () => enqueue(async () => {
    if (stopped || store.getState().ui.closing || !store.getState().settings.autoSave) return;
    for (const tab of store.getState().tabs) {
      if (!tab.bytes || !(tab.dirty || tab.annots.length)) continue;
      const previous = saved.get(tab.id);
      if (previous?.bytes === tab.bytes && previous?.annots === tab.annots) continue;
      try {
        // Keep pending annotations separate, including unapplied redaction marks.
        await window.pdfEditor.recoveryWrite(tab.recoveryId || tab.id, {
          name: tab.name, bytes: tab.bytes, annots: tab.annots, password: tab.password,
          originalPath: tab.path, page: tab.page,
        });
        saved.set(tab.id, { bytes: tab.bytes, annots: tab.annots });
        warned = false;
      } catch (error) {
        if (!warned) store.getState().toast(`Recovery copy failed: ${error.message}`, { error: true, ms: 7000 });
        warned = true;
      }
    }
    for (const id of saved.keys()) if (!store.getState().tabs.some((t) => t.id === id)) saved.delete(id);
  });
  const unsubscribe = store.subscribe((state, previous) => {
    for (const tab of state.tabs) if (!tab.dirty && !tab.annots.length) saved.delete(tab.id);
    if (state.tabs === previous.tabs && state.settings.autoSave === previous.settings.autoSave) return;
    clearTimeout(timer);
    timer = setTimeout(capture, 1500);
  });
  const interval = setInterval(capture, 15000);
  return () => { stopped = true; unsubscribe(); clearTimeout(timer); clearInterval(interval); };
}

export async function restoreRecovery(store) {
  const api = window.pdfEditor;
  const copies = await api.recoveryList();
  for (const copy of copies) {
    const choice = await api.message({ type: 'question',
      message: `Recover unsaved changes to “${copy.name}”?`,
      detail: copy.unreadable ? 'This recovery copy could not be read. You can keep it or discard it.'
        : `Recovery copy from ${new Date(copy.savedAt).toLocaleString()}. Restoring opens a separate unsaved document.`,
      buttons: copy.unreadable ? ['Keep for later', 'Discard'] : ['Restore', 'Keep for later', 'Discard'],
      defaultId: 0, cancelId: copy.unreadable ? 0 : 1 });
    if ((!copy.unreadable && choice === 2) || (copy.unreadable && choice === 1)) { await removeRecovery(copy.id); continue; }
    if (copy.unreadable || choice !== 0) continue;
    try {
      const snapshot = await api.recoveryRead(copy.id);
      const tab = await store.getState().openBytes(new Uint8Array(snapshot.bytes), {
        name: snapshot.name, password: snapshot.password, newTab: true,
      });
      if (!tab) continue;
      store.getState().patchTab(tab.id, {
        annots: snapshot.annots || [], dirty: true, page: Math.min(snapshot.page || 1, tab.numPages), recoveryId: copy.id,
      });
    } catch (error) { store.getState().toast(`Could not restore recovery copy: ${error.message}`, { error: true }); }
  }
}
