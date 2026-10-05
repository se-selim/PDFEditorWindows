import React, { useEffect, useRef, useState } from 'react';
import { useStore, useActive, useActions } from '../state/store.js';
import { Icon, ContextMenu, Empty, Checkbox } from './ui.jsx';
import { renderThumbnail, getAttachments, getLayers, getAnnotationsList } from '../core/pdfEngine.js';
import { deleteAnnotationsByIds } from '../core/annotWriter.js';
import * as ops from '../core/pdfOps.js';
import { pageOp } from '../state/menuActions.js';
import { formatBytes, baseName } from '../core/util.js';
import { LruCache } from '../core/cache.js';

const PANELS = [['thumbnails', 'Pages', 'LayoutGrid'], ['outline', 'Outline', 'ListTree'], ['bookmarks', 'Bookmarks', 'Bookmark'], ['search', 'Search', 'Search'], ['annotations', 'Annotations', 'MessageSquare'], ['attachments', 'Attachments', 'Paperclip'], ['layers', 'Layers', 'Layers']];

export default function Sidebar() {
  const sidebarTab = useStore((s) => s.ui.sidebarTab);
  const setUi = useStore((s) => s.setUi);
  return (
    <aside className="sidebar">
      <div className="sidebar-rail">
        {PANELS.map(([id, label, icon]) => <button key={id} className={sidebarTab === id ? 'active' : ''} onClick={() => setUi({ sidebarTab: id })} title={label}><Icon name={icon} size={17} /></button>)}
        <div className="rail-spacer" />
        <button onClick={() => setUi({ sidebarVisible: false })} title="Hide sidebar"><Icon name="PanelLeftClose" size={17} /></button>
      </div>
      <div className="sidebar-panel">
        <div className="panel-head">{PANELS.find((p) => p[0] === sidebarTab)?.[1]}</div>
        {sidebarTab === 'thumbnails' && <Thumbnails />}
        {sidebarTab === 'outline' && <Outline />}
        {sidebarTab === 'bookmarks' && <Bookmarks />}
        {sidebarTab === 'search' && <SearchPanel />}
        {sidebarTab === 'annotations' && <Annotations />}
        {sidebarTab === 'attachments' && <Attachments />}
        {sidebarTab === 'layers' && <Layers />}
      </div>
    </aside>
  );
}

// ── Thumbnails with drag-reorder + context menu ─────────────────────────────
const thumbCache = new LruCache(256);
useStore.subscribe((state, previous) => {
  if (state.tabs === previous.tabs) return;
  const versions = new Set(state.tabs.map((tab) => `${tab.id}:${tab.docVersion}`));
  for (const key of thumbCache.keys()) if (!versions.has(key.slice(0, key.lastIndexOf(':')))) thumbCache.delete(key);
});
function Thumb({ tab, n, active, onClick, onContext, dragging, onDragStart, onDragOver, onDrop, onDragEnd }) {
  const ref = useRef(null);
  const [src, setSrc] = useState(() => thumbCache.get(`${tab.id}:${tab.docVersion}:${n}`) || null);
  useEffect(() => {
    const key = `${tab.id}:${tab.docVersion}:${n}`;
    if (thumbCache.has(key)) { setSrc(thumbCache.get(key)); return; }
    let cancelled = false;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        renderThumbnail(tab.pdf, n, 150).then((url) => { if (!cancelled) { thumbCache.set(key, url); setSrc(url); } }).catch(() => {});
      }
    }, { root: ref.current?.closest('.thumb-list'), rootMargin: '400px' });
    if (ref.current) io.observe(ref.current);
    return () => { cancelled = true; io.disconnect(); };
  }, [tab.id, tab.docVersion, tab.pdf, n]);
  return (
    <div ref={ref} className={`thumb ${active ? 'active' : ''} ${dragging ? 'dragging' : ''}`} onClick={onClick} onContextMenu={onContext} draggable
      onDragStart={onDragStart} onDragOver={onDragOver} onDrop={onDrop} onDragEnd={onDragEnd} data-page={n}>
      <div className="thumb-img">{src ? <img src={src} alt={`Page ${n}`} draggable={false} /> : <div className="thumb-ph" />}</div>
      <span className="thumb-num">{n}</span>
    </div>
  );
}

function Thumbnails() {
  const tab = useActive();
  const { goToPage, toast, openSheet } = useActions('goToPage', 'toast', 'openSheet');
  const [menu, setMenu] = useState(null);
  const [drag, setDrag] = useState(null);
  const [over, setOver] = useState(null);
  const listRef = useRef(null);
  useEffect(() => { const el = listRef.current?.querySelector(`[data-page="${tab?.page}"]`); el?.scrollIntoView({ block: 'nearest' }); }, [tab?.page]);
  useEffect(() => { for (const k of [...thumbCache.keys()]) if (!k.startsWith(`${tab.id}:${tab.docVersion}:`) && k.startsWith(`${tab.id}:`)) thumbCache.delete(k); }, [tab.id, tab.docVersion]);
  if (!tab?.pdf) return null;
  const n = tab.numPages;
  const items = (p) => [
    { label: 'Rotate left', icon: 'RotateCcw', onClick: () => pageOp('Rotate left', (b) => ops.rotatePages(b, [p - 1], -90)) },
    { label: 'Rotate right', icon: 'RotateCw', onClick: () => pageOp('Rotate right', (b) => ops.rotatePages(b, [p - 1], 90)) },
    '-',
    { label: 'Insert blank page after', icon: 'FilePlus', onClick: () => pageOp('Insert blank page', (b) => ops.insertBlankPage(b, p), { page: p + 1 }) },
    { label: 'Duplicate page', icon: 'Copy', onClick: () => pageOp('Duplicate page', (b) => ops.duplicatePage(b, p - 1), { page: p + 1 }) },
    { label: 'Extract page…', icon: 'FileOutput', onClick: () => openSheet('split', { preset: `${p}` }) },
    { label: 'Crop page…', icon: 'Crop', onClick: () => { goToPage(p); openSheet('crop'); } },
    '-',
    { label: 'Delete page', icon: 'Trash2', disabled: n <= 1, onClick: () => pageOp('Delete page', (b) => ops.deletePages(b, [p - 1]), { page: Math.min(p, n - 1) }) },
  ];
  return (
    <div className="thumb-list" ref={listRef}>
      {Array.from({ length: n }, (_, i) => i + 1).map((p) => (
        <React.Fragment key={`${tab.docVersion}-${p}`}>
          {over === p && drag != null && drag !== p && <div className="thumb-drop-line" />}
          <Thumb tab={tab} n={p} active={tab.page === p} onClick={() => goToPage(p)} onContext={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, page: p }); }}
            dragging={drag === p}
            onDragStart={(e) => { setDrag(p); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(p)); }}
            onDragOver={(e) => { e.preventDefault(); if (over !== p) setOver(p); }}
            onDrop={async (e) => { e.preventDefault(); const from = drag; setDrag(null); setOver(null); if (from == null || from === p) return; const to = from < p ? p - 1 : p; await pageOp('Reorder pages', (b) => ops.movePage(b, from - 1, to - 1), { page: to }); }}
            onDragEnd={() => { setDrag(null); setOver(null); }} />
        </React.Fragment>
      ))}
      <div className="thumb-hint">Drag to reorder · right-click for options</div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items(menu.page)} onClose={() => setMenu(null)} />}
    </div>
  );
}

// ── Outline ─────────────────────────────────────────────────────────────────
function OutlineItem({ item, depth }) {
  const goToPage = useStore((s) => s.goToPage);
  const [open, setOpen] = useState(depth < 1);
  return (
    <div className="outline-item">
      <div className="outline-row" style={{ paddingLeft: 8 + depth * 14 }}>
        {item.items?.length ? <button className="outline-toggle" onClick={() => setOpen(!open)}><Icon name={open ? 'ChevronDown' : 'ChevronRight'} size={12} /></button> : <span className="outline-toggle" />}
        <button className="outline-title" onClick={() => item.page && goToPage(item.page)} title={item.title}>{item.title}</button>
        {item.page && <span className="outline-page">{item.page}</span>}
      </div>
      {open && item.items?.map((c, i) => <OutlineItem key={i} item={c} depth={depth + 1} />)}
    </div>
  );
}
function Outline() {
  const tab = useActive();
  const openSheet = useStore((s) => s.openSheet);
  if (!tab?.outline?.length) return <Empty icon="ListTree" title="No outline" hint="This document has no table of contents. Add one with Tools → Bookmarks." />;
  return <div className="outline"><div className="panel-actions"><button className="btn btn-sm" onClick={() => openSheet('bookmarks')}><Icon name="Pencil" size={13} /> Edit</button></div>{tab.outline.map((it, i) => <OutlineItem key={i} item={it} depth={0} />)}</div>;
}

// ── User bookmarks ──────────────────────────────────────────────────────────
function Bookmarks() {
  const tab = useActive();
  const { goToPage, toggleBookmark } = useActions('goToPage', 'toggleBookmark');
  return (
    <div className="bookmarks">
      <div className="panel-actions"><button className="btn btn-sm" onClick={() => toggleBookmark()}><Icon name={tab.bookmarks.includes(tab.page) ? 'BookmarkMinus' : 'BookmarkPlus'} size={13} /> {tab.bookmarks.includes(tab.page) ? 'Remove page ' : 'Bookmark page '}{tab.page}</button></div>
      {!tab.bookmarks.length && <Empty icon="Bookmark" title="No bookmarks" hint="Press Ctrl+B to bookmark the current page. Bookmarks are remembered per file." />}
      {tab.bookmarks.map((p) => (
        <div key={p} className={`bm-row ${p === tab.page ? 'active' : ''}`}>
          <button className="bm-go" onClick={() => goToPage(p)}><Icon name="Bookmark" size={13} /> Page {p}</button>
          <button className="bm-del" onClick={() => toggleBookmark(p)} title="Remove"><Icon name="X" size={12} /></button>
        </div>
      ))}
    </div>
  );
}

// ── Search ──────────────────────────────────────────────────────────────────
function SearchPanel() {
  const tab = useActive();
  const focusSearch = useStore((s) => s.ui.focusSearch);
  const { search, searchStep, goToPage, patchTab } = useActions('search', 'searchStep', 'goToPage', 'patchTab');
  const [q, setQ] = useState(tab.search.query || '');
  const [cs, setCs] = useState(false);
  const [ww, setWw] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, [focusSearch]);
  useEffect(() => { setQ(tab.search.query || ''); }, [tab.search.query]);
  const run = async () => { setBusy(true); try { await search(q, { caseSensitive: cs, wholeWord: ww }); } finally { setBusy(false); } };
  const r = tab.search;
  return (
    <div className="search-panel">
      <div className="search-box">
        <Icon name="Search" size={14} />
        <input ref={ref} placeholder="Search document…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') (e.shiftKey ? searchStep(-1) : r.query === q && r.results.length ? searchStep(1) : run()); }} />
        {q && <button onClick={() => { setQ(''); search(''); }}><Icon name="X" size={12} /></button>}
      </div>
      <div className="search-opts">
        <Checkbox label="Match case" checked={cs} onChange={setCs} />
        <Checkbox label="Whole word" checked={ww} onChange={setWw} />
        <button className="btn btn-sm btn-primary" onClick={run} disabled={busy || !q}>{busy ? '…' : 'Find'}</button>
      </div>
      {r.query && (
        <div className="search-summary">
          <span>{r.results.length ? `${r.index + 1} of ${r.results.length} matches` : `No matches for “${r.query}”`}</span>
          <span className="search-nav"><button onClick={() => searchStep(-1)} disabled={!r.results.length}><Icon name="ChevronUp" size={13} /></button><button onClick={() => searchStep(1)} disabled={!r.results.length}><Icon name="ChevronDown" size={13} /></button></span>
        </div>
      )}
      <div className="search-results">
        {r.results.map((m, i) => (
          <button key={i} className={`search-hit ${i === r.index ? 'active' : ''}`} onClick={() => { patchTab(tab.id, { search: { ...r, index: i } }); goToPage(m.page); }}>
            <span className="hit-page">p. {m.page}</span>
            <span className="hit-text">{m.snippet.slice(0, m.matchStart)}<mark>{m.snippet.slice(m.matchStart, m.matchStart + m.matchLength)}</mark>{m.snippet.slice(m.matchStart + m.matchLength)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ── Annotations ─────────────────────────────────────────────────────────────
const TYPE_ICON = { highlight: 'Highlighter', underline: 'Underline', strikethrough: 'Strikethrough', ink: 'Pencil', rect: 'Square', circle: 'Circle', line: 'Minus', arrow: 'MoveUpRight', text: 'Type', note: 'StickyNote', stamp: 'Stamp', image: 'Image', signature: 'PenLine', redact: 'EyeOff', Highlight: 'Highlighter', Underline: 'Underline', StrikeOut: 'Strikethrough', Ink: 'Pencil', Square: 'Square', Circle: 'Circle', Line: 'Minus', FreeText: 'Type', Text: 'StickyNote', Stamp: 'Stamp', Redact: 'EyeOff', FileAttachment: 'Paperclip', Caret: 'TextCursor', Polygon: 'Pentagon', PolyLine: 'Spline' };
function Annotations() {
  const tab = useActive();
  const { goToPage, selectAnnot, removeAnnot, openSheet, replaceBytes, busy, toast } = useActions('goToPage', 'selectAnnot', 'removeAnnot', 'openSheet', 'replaceBytes', 'busy', 'toast');
  const selected = useStore((s) => s.ui.selectedAnnotId);
  const [existing, setExisting] = useState([]);
  useEffect(() => { let c = false; getAnnotationsList(tab.pdf).then((l) => !c && setExisting(l)).catch(() => {}); return () => { c = true; }; }, [tab.pdf, tab.docVersion]);
  const pending = tab.annots.map((a) => ({ ...a, existing: false, subtype: a.type, contents: a.text || a.contents || '' }));
  const all = [...pending, ...existing].sort((a, b) => a.page - b.page);
  const del = async (a) => {
    if (!a.existing) return removeAnnot(a.id);
    try { await busy('Deleting annotation…', () => replaceBytes(tab.id, (b) => deleteAnnotationsByIds(b, [a.id]), { label: 'Delete annotation' })); } catch (e) { toast(e.message, { error: true }); }
  };
  return (
    <div className="annot-panel">
      <div className="panel-actions"><button className="btn btn-sm" onClick={() => openSheet('annotSummary')} disabled={!all.length}><Icon name="ClipboardList" size={13} /> Summary</button></div>
      {!all.length && <Empty icon="MessageSquare" title="No annotations" hint="Use the Comment tab to highlight, draw and add notes." />}
      {all.map((a) => (
        <div key={`${a.existing ? 'e' : 'p'}-${a.id}`} className={`annot-row ${!a.existing && selected === a.id ? 'active' : ''}`} onClick={() => { goToPage(a.page); if (!a.existing) selectAnnot(a.id); }}>
          <span className="annot-ic" style={{ color: a.color || undefined }}><Icon name={TYPE_ICON[a.subtype] || 'MessageSquare'} size={14} /></span>
          <span className="annot-main"><span className="annot-type">{a.subtype}{a.existing ? '' : ' (unsaved)'}</span><span className="annot-text">{a.contents || a.text || (a.author ? `by ${a.author}` : '')}</span></span>
          <span className="annot-page">p.{a.page}</span>
          <button className="annot-del" onClick={(e) => { e.stopPropagation(); del(a); }} title="Delete"><Icon name="Trash2" size={13} /></button>
        </div>
      ))}
    </div>
  );
}

// ── Attachments ─────────────────────────────────────────────────────────────
function Attachments() {
  const tab = useActive();
  const { replaceBytes, busy, toast } = useActions('replaceBytes', 'busy', 'toast');
  const [list, setList] = useState([]);
  useEffect(() => { let c = false; getAttachments(tab.pdf).then((l) => !c && setList(l)).catch(() => setList([])); return () => { c = true; }; }, [tab.pdf, tab.docVersion]);
  const add = async () => {
    const paths = await window.pdfEditor.openFiles({ kind: 'any', multi: true });
    if (!paths?.length) return;
    try {
      await busy('Attaching…', () => replaceBytes(tab.id, async (b) => { let out = b; for (const p of paths) { const data = new Uint8Array(await window.pdfEditor.readFile(p)); out = await ops.addAttachment(out, data, baseName(p)); } return out; }, { label: 'Attach file' }));
    } catch (e) { toast(e.message, { error: true }); }
  };
  const save = async (a) => { const p = await window.pdfEditor.saveFile({ defaultPath: a.name, kind: 'any' }); if (p) { await window.pdfEditor.writeFile(p, a.bytes); toast(`Saved ${a.name}`); } };
  const remove = async (a) => { try { await busy('Removing attachment…', () => replaceBytes(tab.id, (b) => ops.removeAttachment(b, a.name), { label: 'Remove attachment' })); } catch (e) { toast(e.message, { error: true }); } };
  return (
    <div className="attach-panel">
      <div className="panel-actions"><button className="btn btn-sm" onClick={add}><Icon name="Paperclip" size={13} /> Attach file…</button></div>
      {!list.length && <Empty icon="Paperclip" title="No attachments" hint="Files embedded in the PDF appear here." />}
      {list.map((a) => (
        <div key={a.key} className="attach-row">
          <Icon name="File" size={15} /><span className="attach-name" title={a.description}>{a.name}<small>{formatBytes(a.size)}</small></span>
          <button onClick={() => save(a)} title="Save as…"><Icon name="Download" size={13} /></button>
          <button onClick={() => remove(a)} title="Remove"><Icon name="Trash2" size={13} /></button>
        </div>
      ))}
    </div>
  );
}

// ── Layers (optional content groups) ────────────────────────────────────────
function Layers() {
  const tab = useActive();
  const patchTab = useStore((s) => s.patchTab);
  const [state, setState] = useState({ config: null, groups: [] });
  useEffect(() => { let c = false; getLayers(tab.pdf).then((l) => !c && setState(l)).catch(() => {}); return () => { c = true; }; }, [tab.pdf, tab.docVersion]);
  if (!state.groups.length) return <Empty icon="Layers" title="No layers" hint="This document has no optional content groups." />;
  const toggle = (g, visible) => {
    state.config.setVisibility(g.id, visible);
    setState({ ...state, groups: state.groups.map((x) => (x.id === g.id ? { ...x, visible } : x)) });
    patchTab(tab.id, { layerConfig: state.config, layersVersion: (tab.layersVersion || 0) + 1 });
  };
  return <div className="layers-panel">{state.groups.map((g) => <div key={g.id} className="layer-row"><Checkbox label={g.name} checked={g.visible} onChange={(v) => toggle(g, v)} /></div>)}</div>;
}
