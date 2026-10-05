import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore, useActive, useActions } from '../state/store.js';
import { CSS_UNITS, pdfjsLib } from '../core/pdfEngine.js';
import { Icon } from './ui.jsx';
import { uniqueFieldName, fieldTypeLabel } from '../core/formOps.js';
import { pageLayout, replaceLine, replaceParagraph } from '../core/textEdit.js';
import { DEFAULT_SCALE, measurementOf, pathLengthPoints, polygonAreaPoints, formatLength, formatArea } from '../core/measure.js';

const MARKUP_TOOLS = new Set(['highlight', 'underline', 'strikethrough']);
const DRAW_TOOLS = new Set(['ink', 'rect', 'circle', 'line', 'arrow', 'redact', 'snapshot', 'field']);
const CLICK_TOOLS = new Set(['text', 'note', 'place']);
// Measuring is click-to-add-vertex rather than drag: a distance needs two
// points, a perimeter or area as many as the user wants.
const MEASURE_TOOLS = new Set(['measureDistance', 'measurePerimeter', 'measureArea', 'measureCalibrate']);
const MEASURE_VERTICES = { measureDistance: 2, measureCalibrate: 2 };
const RECT_LIKE = new Set(['rect', 'circle', 'text', 'image', 'signature', 'stamp', 'redact', 'highlight', 'underline', 'strikethrough', 'field']);

export default function Viewer() {
  const tab = useActive();
  const ui = useStore((s) => s.ui);
  const style = useStore((s) => s.style);
  const { patchTab, setVisiblePage, addAnnot, setUi, selectAnnot, nextPage, prevPage } = useActions('patchTab', 'setVisiblePage', 'addAnnot', 'setUi', 'selectAnnot', 'nextPage', 'prevPage');
  const containerRef = useRef(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [pageSizes, setPageSizes] = useState(null);
  const registry = useRef({});
  const suppressScroll = useRef(0);
  const lastWheel = useRef(0);
  const pan = useRef(null);

  // page sizes (at scale 1, post-rotation)
  useEffect(() => {
    let c = false;
    setPageSizes(null);
    (async () => {
      const out = [];
      for (let i = 1; i <= tab.numPages; i++) {
        const p = await tab.pdf.getPage(i);
        const v = p.getViewport({ scale: 1 });
        out.push({ w: v.width, h: v.height });
        if (c) return;
        if (i === 1 && tab.numPages > 40) setPageSizes(Array(tab.numPages).fill(out[0]));
      }
      if (!c) setPageSizes(out);
    })().catch(() => {});
    return () => { c = true; };
  }, [tab.pdf, tab.docVersion, tab.numPages]);

  useEffect(() => {
    const el = containerRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el); setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const twoCol = tab.displayMode === 'two' || tab.displayMode === 'twoContinuous';
  useEffect(() => {
    if (!pageSizes || !size.w || tab.zoomMode === 'custom') return;
    const pad = 24, gap = 16;
    const maxW = Math.max(...pageSizes.map((s) => s.w)), maxH = Math.max(...pageSizes.map((s) => s.h));
    let z;
    if (tab.zoomMode === 'width') z = (size.w - pad * 2 - (twoCol ? gap : 0) - 4) / ((twoCol ? 2 : 1) * maxW) / CSS_UNITS;
    else z = Math.min((size.h - pad * 2) / maxH, (size.w - pad * 2 - (twoCol ? gap : 0)) / ((twoCol ? 2 : 1) * maxW)) / CSS_UNITS;
    z = Math.max(0.1, Math.min(8, z));
    if (Math.abs(z - tab.zoom) > 0.002) patchTab(tab.id, { zoom: z });
  }, [pageSizes, size, tab.zoomMode, tab.displayMode, tab.zoom, twoCol, tab.id, patchTab]);

  const scale = tab.zoom * CSS_UNITS;
  const pages = useMemo(() => {
    const n = tab.numPages;
    if (tab.displayMode === 'single') return [tab.page];
    if (tab.displayMode === 'two') { const first = tab.page % 2 === 1 ? tab.page : tab.page - 1; return [first, first + 1].filter((p) => p >= 1 && p <= n); }
    return Array.from({ length: n }, (_, i) => i + 1);
  }, [tab.displayMode, tab.page, tab.numPages]);

  const scrollToCurrent = useCallback(() => {
    const c = containerRef.current; if (!c) return;
    if (tab.displayMode === 'single' || tab.displayMode === 'two') { c.scrollTop = 0; return; }
    const el = c.querySelector(`.page-wrap[data-page="${tab.page}"]`); if (!el) return;
    suppressScroll.current = Date.now() + 500;
    c.scrollTo({ top: el.offsetTop - 12, behavior: 'auto' });
  }, [tab.page, tab.displayMode]);
  useEffect(() => { scrollToCurrent(); }, [ui.scrollToPage, tab.id, tab.docVersion]); // eslint-disable-line
  useEffect(() => { const t = setTimeout(scrollToCurrent, 30); return () => clearTimeout(t); }, [scale, tab.displayMode]); // eslint-disable-line

  const onScroll = () => {
    if (Date.now() < suppressScroll.current) return;
    if (tab.displayMode === 'single' || tab.displayMode === 'two') return;
    const c = containerRef.current;
    requestAnimationFrame(() => {
      const mid = c.scrollTop + c.clientHeight * 0.35;
      let best = null, bestD = Infinity;
      for (const el of c.querySelectorAll('.page-wrap')) {
        const top = el.offsetTop, bottom = top + el.offsetHeight;
        const d = mid >= top && mid <= bottom ? 0 : Math.min(Math.abs(mid - top), Math.abs(mid - bottom));
        if (d < bestD) { bestD = d; best = el; }
      }
      if (best) setVisiblePage(Number(best.dataset.page));
    });
  };

  const onWheel = (e) => {
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); const s = useStore.getState(); (e.deltaY < 0 ? s.zoomIn : s.zoomOut)(); return; }
    if (tab.displayMode !== 'single' && tab.displayMode !== 'two') return;
    const c = containerRef.current;
    const now = Date.now();
    if (now - lastWheel.current < 450) return;
    if (e.deltaY > 0 && c.scrollTop + c.clientHeight >= c.scrollHeight - 2) { lastWheel.current = now; nextPage(); }
    else if (e.deltaY < 0 && c.scrollTop <= 0) { lastWheel.current = now; prevPage(); }
  };

  // hand-tool panning
  const onPointerDown = (e) => {
    if (ui.tool !== 'hand' || e.button !== 0) return;
    if (e.target.closest('.annot-el, .annot-handle, .annot-editor, .reading-toolbar')) return;
    pan.current = { x: e.clientX, y: e.clientY, sl: containerRef.current.scrollLeft, st: containerRef.current.scrollTop, moved: false };
    containerRef.current.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e) => {
    if (!pan.current) return;
    const dx = e.clientX - pan.current.x, dy = e.clientY - pan.current.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) pan.current.moved = true;
    containerRef.current.scrollLeft = pan.current.sl - dx; containerRef.current.scrollTop = pan.current.st - dy;
  };
  const onPointerUp = (e) => {
    if (!pan.current) return;
    if (!pan.current.moved && !e.target.closest('.annot-el')) selectAnnot(null);
    pan.current = null;
  };

  // text markup + selection tracking
  useEffect(() => {
    const onUp = () => {
      const s = useStore.getState();
      const tool = s.ui.tool;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) { if (tool === 'select') s.setUi({ selectedText: '' }); return; }
      const text = sel.toString();
      if (tool === 'select') { s.setUi({ selectedText: text }); return; }
      if (!MARKUP_TOOLS.has(tool)) return;
      const range = sel.getRangeAt(0);
      const rects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
      const byPage = new Map();
      for (const [n, reg] of Object.entries(registry.current)) {
        if (!reg?.el || !reg.viewport) continue;
        const pr = reg.el.getBoundingClientRect();
        const list = rects.filter((r) => { const cx = r.left + r.width / 2, cy = r.top + r.height / 2; return cx >= pr.left && cx <= pr.right && cy >= pr.top && cy <= pr.bottom; });
        if (list.length) byPage.set(Number(n), { reg, pr, list });
      }
      if (!byPage.size) return;
      for (const [n, { reg, pr, list }] of byPage) {
        const vp = reg.viewport;
        const seen = new Set();
        const quads = [];
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const r of list) {
          const key = `${Math.round(r.left)}:${Math.round(r.top)}:${Math.round(r.width)}:${Math.round(r.height)}`;
          if (seen.has(key)) continue; seen.add(key);
          const x1 = r.left - pr.left, y1 = r.top - pr.top, x2 = r.right - pr.left, y2 = r.bottom - pr.top;
          const tl = vp.convertToPdfPoint(x1, y1), tr = vp.convertToPdfPoint(x2, y1), bl = vp.convertToPdfPoint(x1, y2), br = vp.convertToPdfPoint(x2, y2);
          quads.push([tl[0], tl[1], tr[0], tr[1], bl[0], bl[1], br[0], br[1]]);
          for (const [x, y] of [tl, tr, bl, br]) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
        }
        if (!quads.length) continue;
        s.addAnnot({ type: tool, page: n, rect: [minX, minY, maxX, maxY], quads, color: s.style.color, opacity: tool === 'highlight' ? s.style.opacity : 1, contents: text.slice(0, 300) });
      }
      sel.removeAllRanges();
    };
    document.addEventListener('mouseup', onUp);
    return () => document.removeEventListener('mouseup', onUp);
  }, []);

  const register = useCallback((n, data) => { if (data) registry.current[n] = data; else delete registry.current[n]; }, []);
  const layerCls = `viewer tool-${ui.tool} mode-${tab.displayMode} ${ui.nightMode ? 'night' : ''} ${ui.readingMode ? 'reading' : ''}`;
  const cursor = ui.tool === 'hand' ? (pan.current ? 'grabbing' : 'grab') : undefined;
  return (
    <div className={layerCls} ref={containerRef} onScroll={onScroll} onWheel={onWheel} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} style={{ cursor }}>
      <div className={`pages ${twoCol ? 'two-col' : ''}`}>
        {pageSizes && pages.map((n) => {
          const sz = pageSizes[n - 1] || pageSizes[0];
          return <PageView key={`${tab.id}-${tab.docVersion}-${n}`} tab={tab} n={n} scale={scale} width={Math.floor(sz.w * scale)} height={Math.floor(sz.h * scale)} tool={ui.tool} style={style} register={register} root={containerRef} />;
        })}
      </div>
      {ui.readingMode && <ReadingToolbar tab={tab} />}
      {ui.placing && <div className="placing-hint"><Icon name="MousePointerClick" size={14} /> Click on the page to place {ui.placing.label || 'the item'} · Esc to cancel</div>}
    </div>
  );
}

function ReadingToolbar({ tab }) {
  const s = useActions('historyBack', 'historyForward', 'prevPage', 'nextPage', 'zoomOut', 'zoomIn', 'setUi');
  return (
    <div className="reading-toolbar">
      <button onClick={s.historyBack} disabled={!(tab.historyIndex > 0)} title="Back"><Icon name="ChevronLeft" size={15} /></button>
      <button onClick={s.historyForward} disabled={!(tab.historyIndex < tab.history.length - 1)} title="Forward"><Icon name="ChevronRight" size={15} /></button>
      <span className="sep" />
      <button onClick={s.prevPage} disabled={tab.page <= 1}><Icon name="ArrowUp" size={15} /></button>
      <span className="mono">{tab.page} / {tab.numPages}</span>
      <button onClick={s.nextPage} disabled={tab.page >= tab.numPages}><Icon name="ArrowDown" size={15} /></button>
      <span className="sep" />
      <button onClick={s.zoomOut}><Icon name="Minus" size={14} /></button>
      <span className="mono">{Math.round(tab.zoom * 100)}%</span>
      <button onClick={s.zoomIn}><Icon name="Plus" size={14} /></button>
      <span className="sep" />
      <button onClick={() => s.setUi((u) => ({ nightMode: !u.nightMode }))} title="Night mode"><Icon name="Moon" size={14} /></button>
      <button onClick={() => s.setUi({ readingMode: false, sidebarVisible: true })} title="Exit reading mode (Esc)"><Icon name="Minimize2" size={14} /></button>
    </div>
  );
}

// ── A single page: canvas + text layer + search hits + annotation layer ─────
function PageView({ tab, n, scale, width, height, tool, style, register, root }) {
  const wrapRef = useRef(null), canvasRef = useRef(null), textRef = useRef(null);
  const [visible, setVisible] = useState(false);
  const [viewport, setViewport] = useState(null);
  const textDivs = useRef([]);
  const [hits, setHits] = useState([]);
  useEffect(() => {
    const io = new IntersectionObserver((es) => setVisible(es.some((e) => e.isIntersecting)), { root: root.current, rootMargin: '700px 0px' });
    if (wrapRef.current) io.observe(wrapRef.current);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    if (!visible) { const c = canvasRef.current; if (c) { c.width = 0; c.height = 0; } if (textRef.current) textRef.current.innerHTML = ''; setViewport(null); register(n, null); return; }
    let cancelled = false, renderTask = null, textLayer = null;
    (async () => {
      const page = await tab.pdf.getPage(n);
      if (cancelled) return;
      const vp = page.getViewport({ scale });
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      const canvas = canvasRef.current; if (!canvas) return;
      const pixelRatio = Math.min(dpr, Math.sqrt(16 * 1024 * 1024 / (vp.width * vp.height)));
      const rvp = page.getViewport({ scale: scale * pixelRatio });
      canvas.width = Math.floor(rvp.width); canvas.height = Math.floor(rvp.height);
      canvas.style.width = `${Math.floor(vp.width)}px`; canvas.style.height = `${Math.floor(vp.height)}px`;
      const ctx = canvas.getContext('2d', { alpha: false });
      renderTask = page.render({ canvasContext: ctx, viewport: rvp, annotationMode: pdfjsLib.AnnotationMode.ENABLE, optionalContentConfigPromise: tab.layerConfig ? Promise.resolve(tab.layerConfig) : undefined });
      try { await renderTask.promise; } catch (e) { if (e?.name === 'RenderingCancelledException') return; console.warn(e); }
      if (cancelled) return;
      const tl = textRef.current; if (!tl) return;
      tl.innerHTML = '';
      tl.style.setProperty('--scale-factor', String(scale));
      textLayer = new pdfjsLib.TextLayer({ textContentSource: await page.getTextContent(), container: tl, viewport: vp });
      try { await textLayer.render(); } catch (e) { if (e?.name !== 'AbortException') console.warn(e); }
      if (cancelled) return;
      textDivs.current = textLayer.textDivs || [];
      setViewport(vp);
      register(n, { viewport: vp, el: wrapRef.current, page });
    })().catch((e) => console.warn('page render', e));
    return () => { cancelled = true; try { renderTask?.cancel(); } catch {} try { textLayer?.cancel(); } catch {} };
  }, [visible, tab.pdf, n, scale, tab.layersVersion, register]);

  // search highlights
  useEffect(() => {
    const res = tab.search.results.filter((r) => r.page === n);
    if (!viewport || !res.length || !wrapRef.current) { setHits([]); return; }
    const pr = wrapRef.current.getBoundingClientRect();
    const out = [];
    res.forEach((r) => {
      const idx = tab.search.results.indexOf(r);
      const div = textDivs.current[r.itemIndex];
      const node = div?.firstChild;
      if (!node || node.nodeType !== 3) { if (r.rect) { const [x1, y1] = viewport.convertToViewportPoint(r.rect[0], r.rect[3]); const [x2, y2] = viewport.convertToViewportPoint(r.rect[2], r.rect[1]); out.push({ x: x1, y: y1, w: x2 - x1, h: y2 - y1, current: idx === tab.search.index }); } return; }
      const len = node.textContent.length;
      try {
        const range = document.createRange();
        range.setStart(node, Math.min(r.offset, len)); range.setEnd(node, Math.min(r.offset + r.length, len));
        for (const rc of range.getClientRects()) out.push({ x: rc.left - pr.left, y: rc.top - pr.top, w: rc.width, h: rc.height, current: idx === tab.search.index });
      } catch {}
    });
    setHits(out);
  }, [tab.search, viewport, n]);

  return (
    <div className="page-wrap" ref={wrapRef} data-page={n} style={{ width, height }}>
      <canvas ref={canvasRef} />
      <div className="textLayer" ref={textRef} onPointerDown={(e) => { const tl = e.currentTarget; tl.classList.add('selecting'); window.addEventListener('pointerup', () => tl.classList.remove('selecting'), { once: true }); }} />
      <div className="search-layer">{hits.map((h, i) => <div key={i} className={`search-hit ${h.current ? 'current' : ''}`} style={{ left: h.x, top: h.y, width: h.w, height: h.h }} />)}</div>
      {viewport && <AnnotLayer tab={tab} n={n} viewport={viewport} tool={tool} style={style} wrapRef={wrapRef} scale={scale} />}
      {viewport && tool === 'editText' && <TextEditLayer tab={tab} n={n} viewport={viewport} />}
      {!viewport && <div className="page-loading"><Icon name="Loader2" size={18} className="spin" /></div>}
    </div>
  );
}

// ── Editing existing text: outlines each line, click one to retype it ──────
// Lines are read from the document bytes (not pdf.js), because the editor must
// see exactly what it will rewrite. A click on a line that belongs to a
// paragraph edits the whole paragraph (re-wrapped); Alt+click edits one line.
const layoutCache = new WeakMap();   // bytes → Map(pageIndex → Promise<{ lines, paragraphs }>)
function layoutFor(bytes, index) {
  if (!layoutCache.has(bytes)) layoutCache.set(bytes, new Map());
  const pages = layoutCache.get(bytes);
  if (!pages.has(index)) pages.set(index, pageLayout(bytes, index).catch((e) => { console.warn('text layout', e); return { lines: [], paragraphs: [] }; }));
  return pages.get(index);
}

function TextEditLayer({ tab, n, viewport }) {
  const [layout, setLayout] = useState(null);
  const [editing, setEditing] = useState(null);   // { kind: 'line' | 'para', id, value }
  const busyRef = useRef(false);
  const inputRef = useRef(null);
  const { replaceBytes, toast } = useActions('replaceBytes', 'toast');

  useEffect(() => {
    let alive = true;
    setLayout(null); setEditing(null);
    layoutFor(tab.bytes, n - 1).then((l) => { if (alive) setLayout(l); });
    return () => { alive = false; };
  }, [tab.bytes, n]);
  useEffect(() => { if (editing) { inputRef.current?.focus(); if (editing.kind === 'line') inputRef.current?.select(); } }, [editing?.kind, editing?.id]); // eslint-disable-line

  const paraOfLine = useMemo(() => {
    const m = new Map();
    for (const p of layout?.paragraphs || []) for (const id of p.lineIds) m.set(id, p);
    return m;
  }, [layout]);

  const box = (b) => {
    const [ax, ay] = viewport.convertToViewportPoint(b[0], b[1]);
    const [bx, by] = viewport.convertToViewportPoint(b[2], b[3]);
    return { left: Math.min(ax, bx), top: Math.min(ay, by), width: Math.max(4, Math.abs(bx - ax)), height: Math.abs(by - ay) };
  };

  const commit = async () => {
    if (!editing || busyRef.current) return;
    const target = editing.kind === 'para' ? layout.paragraphs.find((p) => p.id === editing.id) : layout.lines.find((l) => l.id === editing.id);
    const value = editing.value;
    const same = editing.kind === 'para'
      ? value.replace(/\s+/g, ' ').trim() === target?.text.replace(/\s+/g, ' ').trim() && !value.includes('\n')
      : value.replace(/\s+/g, ' ').trim() === target?.text;
    if (!target || same) { setEditing(null); return; }
    // Close the editor first so a blur during the save cannot commit twice
    busyRef.current = true;
    const pending = editing;
    setEditing(null);
    let info = null;
    try {
      await replaceBytes(tab.id, async (b) => {
        info = pending.kind === 'para' ? await replaceParagraph(b, n - 1, target.id, value) : await replaceLine(b, n - 1, target.id, value);
        return info.unchanged ? null : info.bytes;
      }, { label: pending.kind === 'para' ? 'Edit paragraph' : 'Edit text' });
      if (info?.substituted) toast(`The original font lacks some of these characters, so ${info.font} was used`, { icon: 'info', ms: 5000 });
      else if (pending.kind === 'para' && info?.added) toast(`The paragraph grew by ${info.added} line${info.added === 1 ? '' : 's'} — check it does not run into what follows.`, { icon: 'info', ms: 6000 });
    } catch (e) {
      toast(e.message || String(e), { error: true, ms: 6000 });
      setEditing(pending);
    } finally { busyRef.current = false; }
  };

  const start = (e, l) => {
    e.preventDefault(); e.stopPropagation();
    if (!l.editable || busyRef.current) return;
    const para = !e.altKey && paraOfLine.get(l.id);
    setEditing(para ? { kind: 'para', id: para.id, value: para.text } : { kind: 'line', id: l.id, value: l.text });
  };

  if (!layout) return <div className="textedit-layer" />;
  const editingPara = editing?.kind === 'para' ? layout.paragraphs.find((p) => p.id === editing.id) : null;
  return (
    <div className="textedit-layer">
      {layout.lines.map((l) => {
        const r = box(l.box);
        if (editing?.kind === 'line' && editing.id === l.id) {
          return <input key={l.id} ref={inputRef} className="textedit-input" style={{ left: r.left - 2, top: r.top - 1, minWidth: r.width + 24, height: r.height + 2, fontSize: l.size * viewport.scale * 0.92 }}
            value={editing.value} spellCheck={false} size={Math.max(4, editing.value.length + 2)}
            onChange={(e) => setEditing({ ...editing, value: e.target.value })}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape') setEditing(null); }}
            onBlur={commit} />;
        }
        if (editingPara?.lineIds.includes(l.id)) return null;
        const inPara = paraOfLine.has(l.id);
        return <div key={l.id} className={`textedit-line ${l.editable ? '' : 'locked'} ${inPara ? 'in-para' : ''}`} style={r}
          title={!l.editable ? l.reason : inPara ? 'Click to edit this paragraph · Alt+click to edit just this line' : 'Click to edit this line'}
          onMouseDown={(e) => start(e, l)} />;
      })}
      {editingPara && (() => {
        const r = box(editingPara.box);
        return (
          <div className="textedit-para" style={{ left: r.left - 3, top: r.top - 3, width: r.width + 6 }}>
            <textarea ref={inputRef} className="textedit-area" spellCheck={false}
              style={{ fontFamily: /times|serif|roman|georgia|garamond|minion/i.test(editingPara.font || '') && !/sans/i.test(editingPara.font || '') ? '"Times New Roman", Times, serif' : /courier|mono|consol/i.test(editingPara.font || '') ? '"Courier New", monospace' : undefined, fontSize: editingPara.size * viewport.scale * 0.92, lineHeight: `${editingPara.leading * viewport.scale}px`, minHeight: r.height + 6 }}
              value={editing.value}
              onChange={(e) => setEditing({ ...editing, value: e.target.value })}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commit(); } else if (e.key === 'Escape') setEditing(null);
              }}
              onBlur={commit} />
            <small className="textedit-hint">Paragraph · {editingPara.lineCount} lines · Enter to apply · Shift+Enter for a line break · Esc to cancel</small>
          </div>
        );
      })()}
    </div>
  );
}

// ── Annotation overlay ──────────────────────────────────────────────────────
function shifted(a, dx, dy) {
  const p = {};
  if (a.rect) p.rect = [a.rect[0] + dx, a.rect[1] + dy, a.rect[2] + dx, a.rect[3] + dy];
  if (a.quads) p.quads = a.quads.map((q) => q.map((v, i) => v + (i % 2 ? dy : dx)));
  if (a.paths) p.paths = a.paths.map((path) => path.map(([x, y]) => [x + dx, y + dy]));
  if (a.line) p.line = [a.line[0] + dx, a.line[1] + dy, a.line[2] + dx, a.line[3] + dy];
  return p;
}

function AnnotLayer({ tab, n, viewport, tool, style, wrapRef, scale }) {
  const annots = tab.annots.filter((a) => a.page === n);
  const selectedId = useStore((s) => s.ui.selectedAnnotId);
  const editingId = useStore((s) => s.ui.editingAnnotId);
  const placing = useStore((s) => s.ui.placing);
  const { addAnnot, updateAnnot, removeAnnot, selectAnnot, setTool, setUi, toast, snapshotUndo, openSheet } = useActions('addAnnot', 'updateAnnot', 'removeAnnot', 'selectAnnot', 'setTool', 'setUi', 'toast', 'snapshotUndo', 'openSheet');
  const [draft, setDraft] = useState(null);
  const [poly, setPoly] = useState(null);   // in-progress measurement: { type, points, cursor }
  const drag = useRef(null);
  const toPdf = (x, y) => viewport.convertToPdfPoint(x, y);
  const toView = (x, y) => viewport.convertToViewportPoint(x, y);
  const local = (e) => { const r = wrapRef.current.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const interactive = DRAW_TOOLS.has(tool) || CLICK_TOOLS.has(tool) || MEASURE_TOOLS.has(tool);
  const viewRect = (r) => {
    const [ax, ay] = toView(r[0], r[1]), [bx, by] = toView(r[2], r[3]);
    return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
  };
  const pdfRectFromView = (x1, y1, x2, y2) => {
    const a = toPdf(x1, y1), b = toPdf(x2, y2);
    return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  };

  const onDown = (e) => {
    if (!interactive || e.button !== 0) return;
    if (e.target.closest('.annot-el, .annot-handle, .annot-editor')) return;
    e.preventDefault(); e.stopPropagation();
    const [x, y] = local(e);
    if (MEASURE_TOOLS.has(tool)) { addVertex(x, y); return; }
    if (tool === 'text') {
      const p = toPdf(x, y); const w = 220, h = style.fontSize * 1.5 + 8;
      const a = addAnnot({ type: 'text', page: n, rect: [p[0], p[1] - h, p[0] + w, p[1]], text: '', fontSize: style.fontSize, textColor: style.textColor, color: style.textColor });
      selectAnnot(a.id); setUi({ editingAnnotId: a.id }); return;
    }
    if (tool === 'note') {
      const p = toPdf(x, y);
      const a = addAnnot({ type: 'note', page: n, rect: [p[0], p[1] - 20, p[0] + 20, p[1]], color: style.color, text: '' });
      selectAnnot(a.id); setUi({ editingAnnotId: a.id }); return;
    }
    if (tool === 'place') {
      if (!placing) return;
      const p = toPdf(x, y); const w = placing.width, h = placing.height;
      const a = addAnnot({ type: placing.type, page: n, rect: [p[0] - w / 2, p[1] - h / 2, p[0] + w / 2, p[1] + h / 2], ...placing.data });
      selectAnnot(a.id); setUi({ placing: null }); setTool('hand'); return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraft({ type: tool, x1: x, y1: y, x2: x, y2: y, points: [[x, y]] });
  };
  const onMove = (e) => {
    if (poly) { const [px, py] = local(e); setPoly((p) => (p ? { ...p, cursor: [px, py] } : p)); return; }
    if (!draft) return;
    const [x, y] = local(e);
    setDraft((d) => (tool === 'ink' ? { ...d, points: [...d.points, [x, y]], x2: x, y2: y } : { ...d, x2: x, y2: y }));
  };
  const onUp = async (e) => {
    if (!draft) return;
    const d = draft; setDraft(null);
    const small = Math.abs(d.x2 - d.x1) < 3 && Math.abs(d.y2 - d.y1) < 3;
    if (d.type === 'ink') {
      if (d.points.length < 2) return;
      const pts = d.points.map(([x, y]) => toPdf(x, y));
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      addAnnot({ type: 'ink', page: n, rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], paths: [pts.map((p) => [p[0], p[1]])], color: style.color, width: style.width, opacity: style.opacity });
      return;
    }
    if (small) return;
    if (d.type === 'rect' || d.type === 'circle') addAnnot({ type: d.type, page: n, rect: pdfRectFromView(d.x1, d.y1, d.x2, d.y2), color: style.color, width: style.width, opacity: style.opacity });
    else if (d.type === 'line' || d.type === 'arrow') { const a = toPdf(d.x1, d.y1), b = toPdf(d.x2, d.y2); addAnnot({ type: d.type, page: n, rect: pdfRectFromView(d.x1, d.y1, d.x2, d.y2), line: [a[0], a[1], b[0], b[1]], color: style.color, width: style.width, opacity: style.opacity }); }
    else if (d.type === 'redact') addAnnot({ type: 'redact', page: n, rect: pdfRectFromView(d.x1, d.y1, d.x2, d.y2), color: '#000000' });
    else if (d.type === 'field') {
      const s = useStore.getState();
      const fieldType = s.ui.fieldType || 'text';
      // names have to be unique across pending boxes and fields already in the file
      const taken = new Set(s.active().annots.filter((x) => x.type === 'field').map((x) => x.name));
      const isRadio = fieldType === 'radio';
      const group = isRadio ? ([...taken].find((t) => t.startsWith('Group')) ?? uniqueFieldName('radio', taken)) : uniqueFieldName(fieldType, taken);
      const a = addAnnot({
        type: 'field', fieldType, name: group, page: n, rect: pdfRectFromView(d.x1, d.y1, d.x2, d.y2),
        ...(isRadio ? { exportValue: `Choice${s.active().annots.filter((x) => x.type === 'field' && x.name === group).length + 1}` } : {}),
        ...(fieldType === 'dropdown' || fieldType === 'list' ? { options: ['Option 1', 'Option 2'] } : {}),
      });
      selectAnnot(a.id);
    }
    else if (d.type === 'snapshot') {
      const canvas = wrapRef.current.querySelector('canvas');
      const dpr = canvas.width / viewport.width;
      const x = Math.min(d.x1, d.x2), y = Math.min(d.y1, d.y2), w = Math.abs(d.x2 - d.x1), h = Math.abs(d.y2 - d.y1);
      const out = document.createElement('canvas'); out.width = Math.round(w * dpr); out.height = Math.round(h * dpr);
      out.getContext('2d').drawImage(canvas, x * dpr, y * dpr, w * dpr, h * dpr, 0, 0, out.width, out.height);
      await window.pdfEditor.clipboardWriteImage(out.toDataURL('image/png'));
      toast('Snapshot copied to the clipboard', { icon: 'check' });
      setTool('hand');
    }
  };

  // ── measuring: click to add a vertex, double-click (or Enter) to finish ────
  const measureScale = tab.measureScale || DEFAULT_SCALE;

  const commitPoly = useCallback((raw) => {
    const enough = tool === 'measureArea' ? 3 : 2;
    setPoly(null);
    // finishing with a double-click lands two clicks on the same spot; drop
    // vertices that sit on top of their predecessor
    const points = (raw || []).filter((p, i, all) => i === 0 || Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) > 2);
    if (points.length < enough) return;
    const pdfPoints = points.map(([x, y]) => toPdf(x, y));
    const xs = pdfPoints.map((p) => p[0]), ys = pdfPoints.map((p) => p[1]);

    if (tool === 'measureCalibrate') {
      setUi({ calibration: { points: pathLengthPoints(pdfPoints), page: n } });
      setTool('hand');
      openSheet('measureScale', { calibrating: true });
      return;
    }
    const m = measurementOf(tool, pdfPoints, measureScale);
    const a = addAnnot({
      type: tool, page: n, points: pdfPoints,
      rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
      color: style.color, width: style.width, opacity: style.opacity,
      scale: measureScale, label: m.label, contents: m.label,
    });
    selectAnnot(a.id);
  }, [tool, measureScale, n, style, addAnnot, selectAnnot, setUi, setTool, openSheet]); // eslint-disable-line

  const addVertex = (x, y) => {
    const limit = MEASURE_VERTICES[tool];
    const next = poly && poly.type === tool ? [...poly.points, [x, y]] : [[x, y]];
    if (limit && next.length >= limit) { commitPoly(next); return; }
    setPoly({ type: tool, points: next, cursor: [x, y] });
  };

  // finish an open perimeter/area, or abandon it
  useEffect(() => {
    if (!poly) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); setPoly(null); }
      else if (e.key === 'Enter') { e.preventDefault(); commitPoly(poly.points); }
      else if (e.key === 'Backspace' && poly.points.length > 1) {
        e.preventDefault();
        setPoly((p) => ({ ...p, points: p.points.slice(0, -1) }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [poly, commitPoly]);

  // switching tools abandons an unfinished measurement
  useEffect(() => { setPoly(null); }, [tool]);

  // move / resize of existing pending annotations
  const startDrag = (e, a, handle = null) => {
    if (e.button !== 0 || DRAW_TOOLS.has(tool)) return;
    e.stopPropagation(); e.preventDefault();
    selectAnnot(a.id);
    const [x, y] = local(e);
    drag.current = { id: a.id, start: [x, y], orig: a, handle, moved: false };
    snapshotUndo(handle ? 'Resize annotation' : 'Move annotation');
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const dragMove = (e) => {
    const d = drag.current; if (!d) return;
    const [x, y] = local(e);
    const p0 = toPdf(d.start[0], d.start[1]), p1 = toPdf(x, y);
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
    if (Math.abs(x - d.start[0]) + Math.abs(y - d.start[1]) > 2) d.moved = true;
    if (!d.handle) { updateAnnot(d.id, shifted(d.orig, dx, dy), { undoable: false }); return; }
    const r = [...d.orig.rect];
    const keepAspect = ['image', 'signature'].includes(d.orig.type) && !e.shiftKey;
    if (d.handle.includes('e')) r[2] += dx; if (d.handle.includes('w')) r[0] += dx;
    if (d.handle.includes('n')) r[3] += dy; if (d.handle.includes('s')) r[1] += dy;
    if (keepAspect) {
      const ow = d.orig.rect[2] - d.orig.rect[0], oh = d.orig.rect[3] - d.orig.rect[1];
      const nw = r[2] - r[0]; const nh = nw * (oh / ow);
      if (d.handle.includes('n')) r[3] = r[1] + nh; else r[1] = r[3] - nh;
    }
    if (r[2] - r[0] > 4 && r[3] - r[1] > 4) updateAnnot(d.id, { rect: r }, { undoable: false });
  };
  const dragEnd = () => { drag.current = null; };

  const cursor = tool === 'text' ? 'text' : tool === 'place' ? 'copy' : interactive ? 'crosshair' : undefined;
  return (
    <div className={`annot-layer ${interactive ? 'interactive' : ''}`} style={{ cursor }} onPointerDown={onDown} onPointerMove={(e) => { onMove(e); dragMove(e); }} onPointerUp={(e) => { onUp(e); dragEnd(); }} onPointerCancel={dragEnd} onDoubleClick={(e) => { if (poly) { e.preventDefault(); commitPoly(poly.points); } }}>
      <svg className="annot-svg" width={viewport.width} height={viewport.height}>
        {annots.map((a) => <Shape key={a.id} a={a} viewRect={viewRect} toView={toView} scale={scale} selected={selectedId === a.id} onDown={(e) => startDrag(e, a)} />)}
        {draft && <Draft d={draft} style={style} />}
        {poly && <PolyDraft poly={poly} tool={tool} style={style} toPdf={toPdf} measureScale={measureScale} />}
      </svg>
      {annots.filter((a) => ['text', 'note', 'image', 'signature', 'stamp'].includes(a.type)).map((a) => (
        <HtmlAnnot key={a.id} a={a} vr={viewRect(a.rect)} scale={scale} rotation={viewport.rotation} selected={selectedId === a.id} editing={editingId === a.id} onDown={(e) => startDrag(e, a)}
          onEdit={() => setUi({ editingAnnotId: a.id })} onCommit={(text) => { setUi({ editingAnnotId: null }); if (!text.trim() && a.type !== 'note') removeAnnot(a.id); else updateAnnot(a.id, { text }); }} onGrow={(h) => updateAnnot(a.id, { rect: [a.rect[0], a.rect[3] - h, a.rect[2], a.rect[3]] }, { undoable: false })} />
      ))}
      {selectedId && annots.filter((a) => a.id === selectedId && RECT_LIKE.has(a.type) && !MARKUP_TOOLS.has(a.type)).map((a) => {
        const r = viewRect(a.rect);
        return ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((h) => {
          const cx = h.includes('w') ? r.x : h.includes('e') ? r.x + r.w : r.x + r.w / 2;
          const cy = h.includes('n') ? r.y : h.includes('s') ? r.y + r.h : r.y + r.h / 2;
          return <div key={h} className={`annot-handle h-${h}`} style={{ left: cx, top: cy }} onPointerDown={(e) => startDrag(e, a, h)} />;
        });
      })}
      {selectedId && annots.filter((a) => a.id === selectedId).map((a) => <AnnotToolbar key={a.id} a={a} vr={viewRect(a.rect)} />)}
    </div>
  );
}

function AnnotToolbar({ a, vr }) {
  const { removeAnnot, updateAnnot, setUi } = useActions('removeAnnot', 'updateAnnot', 'setUi');
  const editable = ['text', 'note', 'stamp'].includes(a.type);
  return (
    <div className="annot-toolbar" style={{ left: vr.x, top: Math.max(0, vr.y - 34) }} onPointerDown={(e) => e.stopPropagation()}>
      {editable && <button title="Edit" onClick={() => setUi({ editingAnnotId: a.id })}><Icon name="Pencil" size={13} /></button>}
      {['highlight', 'underline', 'strikethrough', 'ink', 'rect', 'circle', 'line', 'arrow', 'stamp', 'note'].includes(a.type) && (
        <label className="annot-color" title="Colour"><input type="color" value={a.color || '#ffd400'} onChange={(e) => updateAnnot(a.id, { color: e.target.value })} /><Icon name="Palette" size={13} /></label>
      )}
      {['text'].includes(a.type) && <label className="annot-color" title="Text colour"><input type="color" value={a.textColor || '#000000'} onChange={(e) => updateAnnot(a.id, { textColor: e.target.value })} /><Icon name="Palette" size={13} /></label>}
      {a.type === 'text' && <select value={a.fontSize} onChange={(e) => updateAnnot(a.id, { fontSize: Number(e.target.value) })}>{[8, 10, 12, 14, 16, 18, 20, 24, 28, 36, 48].map((n) => <option key={n} value={n}>{n}</option>)}</select>}
      {['ink', 'rect', 'circle', 'line', 'arrow'].includes(a.type) && <select value={a.width || 2} onChange={(e) => updateAnnot(a.id, { width: Number(e.target.value) })}>{[1, 2, 3, 4, 6, 8, 12].map((n) => <option key={n} value={n}>{n}px</option>)}</select>}
      {['highlight', 'ink', 'rect', 'circle', 'image', 'signature', 'stamp'].includes(a.type) && <input type="range" min="0.1" max="1" step="0.05" value={a.opacity ?? 1} onChange={(e) => updateAnnot(a.id, { opacity: Number(e.target.value) }, { undoable: false })} title="Opacity" />}
      <button title="Delete (Del)" className="danger" onClick={() => removeAnnot(a.id)}><Icon name="Trash2" size={13} /></button>
    </div>
  );
}

function Shape({ a, viewRect, toView, scale, selected, onDown }) {
  const common = { className: `annot-el ${selected ? 'selected' : ''}`, onPointerDown: onDown, style: { cursor: 'move' } };
  const sw = (a.width || 2) * scale;
  switch (a.type) {
    case 'highlight': case 'underline': case 'strikethrough': {
      const quads = a.quads?.length ? a.quads : [[a.rect[0], a.rect[3], a.rect[2], a.rect[3], a.rect[0], a.rect[1], a.rect[2], a.rect[1]]];
      return <g {...common}>{quads.map((q, i) => {
        const pts = [[q[0], q[1]], [q[2], q[3]], [q[4], q[5]], [q[6], q[7]]].map(([x, y]) => toView(x, y));
        const x = Math.min(...pts.map((p) => p[0])), y = Math.min(...pts.map((p) => p[1])), w = Math.max(...pts.map((p) => p[0])) - x, h = Math.max(...pts.map((p) => p[1])) - y;
        if (a.type === 'highlight') return <rect key={i} x={x} y={y} width={w} height={h} fill={a.color} opacity={a.opacity ?? 1} style={{ mixBlendMode: 'multiply' }} />;
        const ly = a.type === 'underline' ? y + h * 0.92 : y + h * 0.55;
        return <g key={i}><rect x={x} y={y} width={w} height={h} fill="transparent" /><line x1={x} x2={x + w} y1={ly} y2={ly} stroke={a.color} strokeWidth={Math.max(1, h * 0.07)} /></g>;
      })}</g>;
    }
    case 'ink':
      return <g {...common}>{a.paths.map((p, i) => <polyline key={i} points={p.map(([x, y]) => toView(x, y).join(',')).join(' ')} fill="none" stroke={a.color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" opacity={a.opacity ?? 1} />)}</g>;
    case 'rect': { const r = viewRect(a.rect); return <rect {...common} x={r.x + sw / 2} y={r.y + sw / 2} width={Math.max(1, r.w - sw)} height={Math.max(1, r.h - sw)} fill={a.fill || 'transparent'} stroke={a.color} strokeWidth={sw} opacity={a.opacity ?? 1} />; }
    case 'circle': { const r = viewRect(a.rect); return <ellipse {...common} cx={r.x + r.w / 2} cy={r.y + r.h / 2} rx={Math.max(1, r.w / 2 - sw / 2)} ry={Math.max(1, r.h / 2 - sw / 2)} fill={a.fill || 'transparent'} stroke={a.color} strokeWidth={sw} opacity={a.opacity ?? 1} />; }
    case 'line': case 'arrow': {
      const [x1, y1] = toView(a.line[0], a.line[1]), [x2, y2] = toView(a.line[2], a.line[3]);
      const ang = Math.atan2(y2 - y1, x2 - x1), len = Math.max(8, sw * 4);
      return <g {...common} opacity={a.opacity ?? 1}>
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={Math.max(12, sw + 8)} />
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={a.color} strokeWidth={sw} strokeLinecap="round" />
        {a.type === 'arrow' && <polygon points={`${x2},${y2} ${x2 + len * Math.cos(ang + Math.PI * 0.8)},${y2 + len * Math.sin(ang + Math.PI * 0.8)} ${x2 + len * Math.cos(ang - Math.PI * 0.8)},${y2 + len * Math.sin(ang - Math.PI * 0.8)}`} fill={a.color} />}
      </g>;
    }
    case 'redact': { const r = viewRect(a.rect); return <g {...common}><rect x={r.x} y={r.y} width={r.w} height={r.h} fill="#000" fillOpacity="0.25" stroke="#e11d48" strokeWidth="1.5" strokeDasharray="4 3" /><text x={r.x + 4} y={r.y + 12} fontSize="10" fill="#e11d48">REDACT</text></g>; }
    case 'measureDistance': case 'measurePerimeter': case 'measureArea': {
      const pts = (a.points || []).map(([x, y]) => toView(x, y));
      if (pts.length < 2) return null;
      const closed = a.type === 'measureArea';
      const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x},${y}`).join(' ') + (closed ? ' Z' : '');
      const [lx, ly] = pts.at(-1);
      const text = a.label || '';
      return <g {...common} opacity={a.opacity ?? 1}>
        <path d={d} fill={closed ? a.color : 'none'} fillOpacity={closed ? 0.12 : 0} stroke="transparent" strokeWidth={Math.max(12, sw + 8)} />
        <path d={d} fill={closed ? a.color : 'none'} fillOpacity={closed ? 0.12 : 0} stroke={a.color} strokeWidth={sw} strokeLinejoin="round" strokeLinecap="round" />
        {pts.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={Math.max(2, sw)} fill={a.color} />)}
        {text && <g transform={`translate(${lx + 10}, ${ly - 10})`}>
          <rect x={-4} y={-11} width={text.length * 6.6 + 8} height={16} rx={3} fill="#111" fillOpacity="0.82" />
          <text x={0} y={0} fontSize="11" fill="#fff" fontFamily="monospace">{text}</text>
        </g>}
      </g>;
    }
    case 'field': {
      const r = viewRect(a.rect);
      const label = a.fieldType === 'radio' ? `${a.name} · ${a.exportValue || ''}` : a.name;
      return <g {...common}>
        <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="#2563eb" fillOpacity="0.10" stroke="#2563eb" strokeWidth="1" strokeDasharray={a.fieldType === 'signature' ? '5 3' : undefined} rx="2" />
        <text x={r.x + 3} y={r.y + Math.min(11, r.h - 2)} fontSize={Math.min(10, Math.max(7, r.h * 0.5))} fill="#1d4ed8">{label}</text>
        <title>{`${fieldTypeLabel(a.fieldType)} — ${a.name}`}</title>
      </g>;
    }
    default: return null;
  }
}

/** The measurement being drawn: vertices so far, plus a rubber band to the cursor. */
function PolyDraft({ poly, tool, style, toPdf, measureScale }) {
  const pts = poly.points;
  const live = poly.cursor ? [...pts, poly.cursor] : pts;
  const closing = tool === 'measureArea' && live.length > 2;
  const pdf = live.map(([x, y]) => toPdf(x, y));

  let label = '';
  try {
    if (tool === 'measureArea') label = live.length > 2 ? formatArea(polygonAreaPoints(pdf), measureScale) : '';
    else label = live.length > 1 ? formatLength(pathLengthPoints(pdf), measureScale) : '';
  } catch { label = ''; }

  const d = live.map(([x, y], i) => `${i ? 'L' : 'M'}${x},${y}`).join(' ') + (closing ? ' Z' : '');
  const [lx, ly] = live.at(-1) || [0, 0];
  return (
    <g pointerEvents="none">
      <path d={d} fill={closing ? style.color : 'none'} fillOpacity={closing ? 0.12 : 0}
        stroke={style.color} strokeWidth={style.width} strokeDasharray="6 4" strokeLinejoin="round" strokeLinecap="round" />
      {pts.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={3.5} fill="#fff" stroke={style.color} strokeWidth="1.5" />)}
      {label && <g transform={`translate(${lx + 10}, ${ly - 10})`}>
        <rect x={-4} y={-11} width={label.length * 6.6 + 8} height={16} rx={3} fill="#111" fillOpacity="0.82" />
        <text x={0} y={0} fontSize="11" fill="#fff" fontFamily="monospace">{label}</text>
      </g>}
    </g>
  );
}

function Draft({ d, style }) {
  const x = Math.min(d.x1, d.x2), y = Math.min(d.y1, d.y2), w = Math.abs(d.x2 - d.x1), h = Math.abs(d.y2 - d.y1);
  if (d.type === 'ink') return <polyline points={d.points.map((p) => p.join(',')).join(' ')} fill="none" stroke={style.color} strokeWidth={style.width} strokeLinecap="round" strokeLinejoin="round" opacity={style.opacity} />;
  if (d.type === 'rect') return <rect x={x} y={y} width={w} height={h} fill="none" stroke={style.color} strokeWidth={style.width} />;
  if (d.type === 'circle') return <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} fill="none" stroke={style.color} strokeWidth={style.width} />;
  if (d.type === 'line' || d.type === 'arrow') return <line x1={d.x1} y1={d.y1} x2={d.x2} y2={d.y2} stroke={style.color} strokeWidth={style.width} strokeLinecap="round" />;
  if (d.type === 'redact') return <rect x={x} y={y} width={w} height={h} fill="#000" fillOpacity="0.3" stroke="#e11d48" strokeDasharray="4 3" />;
  if (d.type === 'field') return <rect x={x} y={y} width={w} height={h} fill="#2563eb" fillOpacity="0.12" stroke="#2563eb" strokeWidth="1" rx="2" />;
  if (d.type === 'snapshot') return <rect x={x} y={y} width={w} height={h} fill="#3b82f6" fillOpacity="0.12" stroke="#3b82f6" strokeDasharray="5 3" />;
  return null;
}

function HtmlAnnot({ a, vr, scale, rotation = 0, selected, editing, onDown, onEdit, onCommit, onGrow }) {
  const ref = useRef(null);
  useEffect(() => { if (editing && ref.current) { ref.current.focus(); ref.current.select?.(); } }, [editing]);
  // Pages with /Rotate 90 or 270: the annotation's own appearance is rotated with
  // the page by every viewer, so rotate the HTML content the same way.
  const rot = ((rotation % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  const inner = swap ? { width: vr.h, height: vr.w, transform: `translate(${(vr.w - vr.h) / 2}px, ${(vr.h - vr.w) / 2}px) rotate(${rot}deg)`, transformOrigin: 'center' } : rot === 180 ? { width: vr.w, height: vr.h, transform: 'rotate(180deg)' } : null;
  const base = { className: `annot-el annot-html annot-${a.type} ${selected ? 'selected' : ''} ${inner ? 'rotated' : ''}`, style: { left: vr.x, top: vr.y, width: vr.w, height: vr.h, opacity: a.opacity ?? 1 }, onPointerDown: onDown, onDoubleClick: onEdit };
  const wrap = (content, extraStyle = {}) => (inner ? <div {...base}><div className={`annot-inner annot-${a.type}`} style={{ ...inner, ...extraStyle }}>{content}</div></div> : null);
  if (a.type === 'image' || a.type === 'signature') return wrap(<img src={a.imageDataUrl} alt="" draggable={false} />) || <div {...base}><img src={a.imageDataUrl} alt="" draggable={false} /></div>;
  if (a.type === 'stamp') {
    const bw = swap ? vr.h : vr.w, bh = swap ? vr.w : vr.h;
    const fs = Math.min(bh * 0.5, (bw - 16) / Math.max(1, a.text.length * 0.62));
    const st = { borderColor: a.color, color: a.color, fontSize: fs };
    if (inner) return wrap(a.text, { ...st, transform: `${inner.transform}${a.rotation ? ` rotate(${-a.rotation}deg)` : ''}` });
    return <div {...base} style={{ ...base.style, ...st, transform: a.rotation ? `rotate(${-a.rotation}deg)` : undefined }}>{a.text}</div>;
  }
  if (a.type === 'note') {
    return <>
      <div {...base} style={{ ...base.style, background: a.color }} title={a.text}><Icon name="MessageSquareText" size={Math.max(10, vr.w * 0.7)} /></div>
      {(editing || (selected && a.text)) && (
        <div className="annot-editor note-editor" style={{ left: vr.x + vr.w + 6, top: vr.y }} onPointerDown={(e) => e.stopPropagation()}>
          {editing ? <textarea ref={ref} defaultValue={a.text} placeholder="Write a note…" onBlur={(e) => onCommit(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onCommit(e.target.value); } }} />
            : <div className="note-text" onDoubleClick={onEdit}>{a.text}</div>}
        </div>
      )}
    </>;
  }
  // text box
  const fontPx = (a.fontSize || 12) * scale;
  if (editing) {
    return <textarea ref={ref} className="annot-editor text-editor" style={{ left: vr.x, top: vr.y, width: vr.w, minHeight: vr.h, fontSize: fontPx, color: a.textColor, lineHeight: 1.2, padding: 3 * scale }} defaultValue={a.text}
      placeholder="Type…" onPointerDown={(e) => e.stopPropagation()}
      onInput={(e) => { const el = e.target; el.style.height = 'auto'; const h = el.scrollHeight; el.style.height = `${h}px`; onGrow(h / scale); }}
      onBlur={(e) => onCommit(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onCommit(e.target.value); } }} />;
  }
  const textStyle = { fontSize: fontPx, color: a.textColor, padding: 3 * scale, lineHeight: 1.2, background: a.background || 'transparent', border: a.border ? `1px solid ${a.color}` : undefined };
  if (inner) return wrap(a.text || <span className="placeholder">Double-click to edit</span>, textStyle);
  return <div {...base} style={{ ...base.style, ...textStyle }}>{a.text || <span className="placeholder">Double-click to edit</span>}</div>;
}
