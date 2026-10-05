export const HISTORY_BYTES_CAP = 256 * 1024 * 1024;

// Share one budget across undo and redo in every tab. Current document buffers
// are already live, so references to them do not count as additional memory.
export function limitHistory(tabs, cap = HISTORY_BYTES_CAP) {
  const live = new Set(tabs.map((t) => t.bytes?.buffer).filter(Boolean));
  const entries = tabs.flatMap((tab, ti) => ['undo', 'redo'].flatMap((kind) =>
    (tab[kind] || []).map((entry, index) => ({ ti, kind, index, entry }))));
  entries.sort((a, b) => (b.entry.at || 0) - (a.entry.at || 0) || b.index - a.index);
  let total = 0;
  const keep = new Set();
  const blocked = new Set();
  for (const item of entries) {
    const stack = `${item.ti}:${item.kind}`;
    if (blocked.has(stack)) continue;
    const buffer = item.entry.bytes?.buffer;
    const size = buffer && !live.has(buffer) ? buffer.byteLength : 0;
    if (total + size > cap) { blocked.add(stack); continue; }
    total += size;
    if (buffer) live.add(buffer);
    keep.add(item.entry);
  }
  return tabs.map((tab) => {
    const undo = (tab.undo || []).filter((entry) => keep.has(entry)).slice(-50);
    const redo = (tab.redo || []).filter((entry) => keep.has(entry)).slice(-50);
    return undo.length === (tab.undo || []).length && redo.length === (tab.redo || []).length ? tab : { ...tab, undo, redo };
  });
}
