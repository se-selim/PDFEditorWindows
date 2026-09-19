import React, { useEffect, useRef, useState } from 'react';
import { useStore, useActive } from '../state/store.js';
import { Icon, Button, Select } from './ui.jsx';
import { loadDocument, renderPageToCanvas, pageText, CSS_UNITS } from '../core/pdfEngine.js';
import { diffWords } from 'diff';
import { baseName, toU8 } from '../core/util.js';

function Pages({ pdf, scale, onScroll, scrollRef, night }) {
  const [sizes, setSizes] = useState([]);
  useEffect(() => { let c = false; (async () => { const out = []; for (let i = 1; i <= pdf.numPages; i++) { const p = await pdf.getPage(i); const v = p.getViewport({ scale: 1 }); out.push({ w: v.width, h: v.height }); } if (!c) setSizes(out); })(); return () => { c = true; }; }, [pdf]);
  return (
    <div className={`cmp-scroll ${night ? 'night' : ''}`} ref={scrollRef} onScroll={onScroll}>
      {sizes.map((sz, i) => <CmpPage key={i} pdf={pdf} n={i + 1} width={sz.w * scale} height={sz.h * scale} scale={scale} />)}
    </div>
  );
}
function CmpPage({ pdf, n, width, height, scale }) {
  const ref = useRef(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => { const io = new IntersectionObserver((es) => setVisible(es.some((e) => e.isIntersecting)), { rootMargin: '300px' }); if (ref.current) io.observe(ref.current); return () => io.disconnect(); }, []);
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    pdf.getPage(n).then(async (page) => {
      if (cancelled) return;
      const dpr = window.devicePixelRatio || 1;
      const { canvas } = await renderPageToCanvas(page, { scale: scale * dpr });
      if (cancelled || !ref.current) return;
      ref.current.innerHTML = '';
      canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
      ref.current.appendChild(canvas);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [visible, pdf, n, scale, width, height]);
  return <div className="cmp-page" ref={ref} style={{ width, height }} data-page={n} />;
}

export default function Compare() {
  const tab = useActive();
  const tabs = useStore((s) => s.tabs);
  const night = useStore((s) => s.ui.nightMode);
  const { setUi, toast } = useStore();
  const [rightId, setRightId] = useState(() => tabs.find((t) => t.id !== tab.id && t.pdf)?.id || '');
  const [rightDoc, setRightDoc] = useState(null); // {pdf, name}
  const [zoom, setZoom] = useState(0.6);
  const [diff, setDiff] = useState(null);
  const [diffPage, setDiffPage] = useState(1);
  const [showDiff, setShowDiff] = useState(true);
  const leftRef = useRef(null), rightRef = useRef(null);
  const syncing = useRef(false);

  useEffect(() => {
    const t = tabs.find((x) => x.id === rightId);
    if (t?.pdf) setRightDoc({ pdf: t.pdf, name: t.name });
  }, [rightId, tabs]);

  const openOther = async () => {
    const [p] = (await window.pdfEditor.openFiles({ kind: 'pdf' })) || [];
    if (!p) return;
    try { const pdf = await loadDocument(toU8(await window.pdfEditor.readFile(p))); setRightDoc({ pdf, name: baseName(p) }); setRightId(''); } catch (e) { toast(e.message, { error: true }); }
  };

  const sync = (from, to) => (e) => {
    if (syncing.current || !to.current) return;
    syncing.current = true;
    const src = e.currentTarget;
    const ratio = src.scrollTop / Math.max(1, src.scrollHeight - src.clientHeight);
    to.current.scrollTop = ratio * (to.current.scrollHeight - to.current.clientHeight);
    to.current.scrollLeft = src.scrollLeft;
    requestAnimationFrame(() => { syncing.current = false; });
  };

  useEffect(() => {
    if (!rightDoc || !showDiff) return;
    let c = false;
    (async () => {
      const n = Math.min(tab.pdf.numPages, rightDoc.pdf.numPages, Math.max(1, diffPage));
      const a = await pageText(await tab.pdf.getPage(n));
      const b = await pageText(await rightDoc.pdf.getPage(n));
      if (c) return;
      const parts = diffWords(a, b);
      const added = parts.filter((p) => p.added).length, removed = parts.filter((p) => p.removed).length;
      setDiff({ parts, added, removed, page: n, identical: !added && !removed });
    })();
    return () => { c = true; };
  }, [tab.pdf, rightDoc, diffPage, showDiff]);

  const scale = zoom * CSS_UNITS;
  const maxPages = rightDoc ? Math.min(tab.numPages, rightDoc.pdf.numPages) : tab.numPages;
  return (
    <div className="compare">
      <div className="cmp-bar">
        <span className="cmp-title"><Icon name="Columns2" size={15} /> Compare</span>
        <span className="cmp-doc"><Icon name="FileText" size={13} /> {tab.name}</span>
        <span className="cmp-vs">vs</span>
        <Select value={rightId} onChange={setRightId} options={[['', rightDoc && !rightId ? rightDoc.name : 'Choose a document…'], ...tabs.filter((t) => t.id !== tab.id && t.pdf).map((t) => [t.id, t.name])]} />
        <Button size="sm" icon="FolderOpen" onClick={openOther}>Open file…</Button>
        <span className="cmp-spacer" />
        <span className="rb-pill"><button onClick={() => setZoom((z) => Math.max(0.2, z - 0.1))}><Icon name="Minus" size={12} /></button><b>{Math.round(zoom * 100)}%</b><button onClick={() => setZoom((z) => Math.min(3, z + 0.1))}><Icon name="Plus" size={12} /></button></span>
        <Button size="sm" icon={showDiff ? 'PanelBottomClose' : 'PanelBottomOpen'} onClick={() => setShowDiff(!showDiff)}>Text diff</Button>
        <Button size="sm" icon="X" onClick={() => setUi({ compareMode: false })}>Exit</Button>
      </div>
      <div className="cmp-panes">
        <Pages pdf={tab.pdf} scale={scale} scrollRef={leftRef} onScroll={sync(leftRef, rightRef)} night={night} />
        {rightDoc ? <Pages pdf={rightDoc.pdf} scale={scale} scrollRef={rightRef} onScroll={sync(rightRef, leftRef)} night={night} />
          : <div className="cmp-empty"><Icon name="FileSearch" size={36} /><strong>Choose a second document</strong><small>Pick an open tab or open a file to compare side by side.</small><Button icon="FolderOpen" onClick={openOther}>Open file…</Button></div>}
      </div>
      {showDiff && rightDoc && (
        <div className="cmp-diff">
          <div className="cmp-diff-head">
            <span>Text differences — page</span>
            <span className="rb-pill"><button onClick={() => setDiffPage((p) => Math.max(1, p - 1))}><Icon name="ChevronLeft" size={12} /></button><b>{Math.min(diffPage, maxPages)} / {maxPages}</b><button onClick={() => setDiffPage((p) => Math.min(maxPages, p + 1))}><Icon name="ChevronRight" size={12} /></button></span>
            {diff && (diff.identical ? <span className="cmp-same"><Icon name="CircleCheck" size={13} /> Identical text</span> : <span className="cmp-counts"><span className="add">+{diff.added}</span> <span className="rem">−{diff.removed}</span> word groups</span>)}
          </div>
          <div className="cmp-diff-body">
            {diff?.parts.map((p, i) => <span key={i} className={p.added ? 'diff-add' : p.removed ? 'diff-rem' : ''}>{p.value}</span>)}
          </div>
        </div>
      )}
    </div>
  );
}
