import React, { useMemo, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Input, Radio, Callout, Select } from '../components/ui.jsx';
import { planOutlineSplit, partFileName } from '../core/structure.js';
import { useActive, useActions } from '../state/store.js';
import { splitDocument, extractPages } from '../core/pdfOps.js';
import { st, api, suggestName, saveBytesAs } from './common.js';
import { parsePageRange, stripExt } from '../core/util.js';

export default function SplitSheet({ preset }) {
  const tab = useActive();
  const { closeSheet, toast, busy, openBytes } = useActions('closeSheet', 'toast', 'busy', 'openBytes');
  const [mode, setMode] = useState(preset ? 'extract' : 'each');
  const [every, setEvery] = useState(2);
  const [ranges, setRanges] = useState(preset || `1-${Math.min(3, tab.numPages)}`);
  const [out, setOut] = useState('folder');
  const [level, setLevel] = useState(0);
  const hasOutline = (tab.outline || []).some(function has(it) { return Number.isInteger(it.page) || (it.items || []).some(has); });
  const maxDepth = (function depth(items, d = 0) { return Math.max(d, ...((items || []).map((it) => (it.items?.length ? depth(it.items, d + 1) : d)))); })(tab.outline);
  const bookmarkPlan = useMemo(() => planOutlineSplit(tab.outline || [], tab.numPages, { level }), [tab.outline, tab.numPages, level]);
  const run = async () => {
    if (mode === 'bookmarks' && !bookmarkPlan.length) return toast('There are no bookmarks to split at.', { error: true });
    try {
      if (mode === 'extract') {
        const pages = parsePageRange(ranges, tab.numPages);
        if (!pages.length) return toast('Enter a valid page range', { error: true });
        const bytes = await busy('Extracting pages…', async () => extractPages(await st().exportBytes(tab.id), pages.map((p) => p - 1)));
        closeSheet();
        if (out === 'folder') { await saveBytesAs(bytes, { defaultPath: suggestName(tab, `pages-${ranges.replace(/[^\d-]+/g, '_')}`) }); }
        else await openBytes(bytes, { name: suggestName(tab, 'extract'), newTab: true });
        return;
      }
      const parts = await busy('Splitting…', async () => {
        const src = await st().exportBytes(tab.id);
        if (mode === 'bookmarks') {
          const out = [];
          for (const p of bookmarkPlan) {
            const pages = Array.from({ length: p.to - p.from + 1 }, (_, i) => p.from + i);
            out.push({ pages, title: p.title, bytes: await extractPages(src, pages.map((n) => n - 1)) });
          }
          return out;
        }
        if (mode === 'ranges') {
          const rs = ranges.split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const m = s.match(/^(\d+)\s*-\s*(\d+)$/); return m ? [+m[1], +m[2]] : /^\d+$/.test(s) ? [+s, +s] : null; }).filter(Boolean);
          return splitDocument(src, { mode: 'ranges', ranges: rs });
        }
        return splitDocument(src, { mode, every: Math.max(1, every) });
      });
      if (!parts.length) return toast('Nothing to split', { error: true });
      if (out === 'tabs') { closeSheet(); for (const p of parts) await openBytes(p.bytes, { name: suggestName(tab, `p${p.pages[0]}${p.pages.length > 1 ? `-${p.pages.at(-1)}` : ''}`), newTab: true }); return; }
      const dir = await api().chooseFolder({ title: 'Choose a folder for the split files' });
      if (!dir) return;
      const base = stripExt(tab.name);
      for (const [i, p] of parts.entries()) {
        const file = p.title ? partFileName(p, i, parts.length)
          : `${base}-${String(p.pages[0]).padStart(3, '0')}${p.pages.length > 1 ? `-${String(p.pages.at(-1)).padStart(3, '0')}` : ''}.pdf`;
        await api().writeFile(await api().pathJoin(dir, file), p.bytes);
      }
      closeSheet();
      toast(`${parts.length} files written`, { icon: 'check' });
      api().openPath(dir);
    } catch (e) { toast(`Split failed: ${e.message}`, { error: true }); }
  };
  return (
    <Modal title="Split / Extract" icon="Scissors" subtitle={`${tab.name} · ${tab.numPages} pages`} onClose={closeSheet} width={560}
      footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" icon="Scissors" onClick={run}>{mode === 'extract' ? 'Extract' : 'Split'}</Button></>}>
      <Radio name="split" vertical value={mode} onChange={setMode} options={[
        ['each', 'One file per page'], ['every', 'Every N pages'], ['ranges', 'Custom ranges', 'e.g. 1-3, 4-6, 7'],
        ['bookmarks', 'At bookmarks', hasOutline ? 'One file per chapter or section' : 'This document has no bookmarks'],
        ['extract', 'Extract pages to one file', 'e.g. 2, 5-8'],
      ]} />
      {mode === 'every' && <Field label="Pages per file"><Input type="number" min={1} value={every} onChange={(e) => setEvery(Number(e.target.value))} style={{ width: 100 }} /></Field>}
      {mode === 'bookmarks' && (hasOutline ? <>
        {maxDepth > 0 && <Field label="Split at"><Select value={level} onChange={(v) => setLevel(Number(v))}
          options={Array.from({ length: Math.min(maxDepth, 3) + 1 }, (_, d) => [d, d === 0 ? 'Top-level bookmarks' : `Bookmarks down to level ${d + 1}`])} /></Field>}
        <div className="match-list">
          {bookmarkPlan.map((p, i) => (
            <div className="form-row" key={i}>
              <span className="form-page">{i + 1}</span>
              <span className="form-name grow" title={p.title}>{p.title}</span>
              <span className="form-type">{p.from === p.to ? `p${p.from}` : `pp ${p.from}–${p.to}`}</span>
            </div>
          ))}
        </div>
      </> : <Callout kind="warn">There are no bookmarks to split at. Add them in Edit Bookmarks, or choose another mode.</Callout>)}
      {(mode === 'ranges' || mode === 'extract') && <Field label="Pages"><Input value={ranges} onChange={(e) => setRanges(e.target.value)} placeholder="1-3, 5, 8-" /></Field>}
      {mode !== 'extract' ? <Radio name="out" value={out} onChange={setOut} options={[['folder', 'Save files to a folder'], ['tabs', 'Open each part in a tab']]} />
        : <Radio name="out2" value={out} onChange={setOut} options={[['folder', 'Save to a file'], ['tabs', 'Open in a new tab']]} />}
      {tab.annots.length > 0 && <Callout kind="info">Unsaved annotations are included in the output.</Callout>}
    </Modal>
  );
}
