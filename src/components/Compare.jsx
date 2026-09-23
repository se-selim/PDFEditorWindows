import React, { useEffect, useRef, useState } from 'react';
import { useStore, useActive } from '../state/store.js';
import { Icon, Button, Select } from './ui.jsx';
import { loadDocument, renderPageToCanvas, pageText, CSS_UNITS } from '../core/pdfEngine.js';
import { diffWords } from 'diff';
import { baseName, toU8 } from '../core/util.js';
import { compareDocuments, reportHtml } from '../core/compareReport.js';

const OP_LABEL = { changed: 'Changed', inserted: 'Inserted', deleted: 'Deleted' };

async function allPageText(pdf, onProgress) {
  const out = [];
  for (let i = 1; i <= pdf.numPages; i++) { out.push(await pageText(await pdf.getPage(i))); onProgress?.(i, pdf.numPages); }
  return out;
}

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
  const [report, setReport] = useState(null);      // whole-document comparison
  const [reporting, setReporting] = useState(false);
  const [pair, setPair] = useState(null);           // { a, b } chosen from the report

  // a different right-hand document invalidates the report
  useEffect(() => { setReport(null); setPair(null); }, [rightDoc]);

  const runReport = async () => {
    if (!rightDoc) return;
    setReporting(true);
    try {
      const [a, b] = await Promise.all([allPageText(tab.pdf), allPageText(rightDoc.pdf)]);
      setReport(compareDocuments(a, b));
    } catch (e) { toast(`Comparison failed: ${e.message}`, { error: true }); }
    finally { setReporting(false); }
  };

  /** Show an aligned pair: scroll each side to its page and diff exactly those two. */
  const showPair = (op) => {
    setPair({ a: op.a, b: op.b });
    setShowDiff(true);
    const scrollTo = (ref, n) => {
      const el = n && ref.current?.querySelector(`.cmp-page[data-page="${n}"]`);
      if (el) { syncing.current = true; ref.current.scrollTop = el.offsetTop - 12; requestAnimationFrame(() => { syncing.current = false; }); }
    };
    scrollTo(leftRef, op.a);
    scrollTo(rightRef, op.b);
  };

  const exportReport = async () => {
    if (!report) return;
    const html = reportHtml(report, { nameA: tab.name, nameB: rightDoc?.name });
    const base = (tab.name || 'comparison').replace(/\.pdf$/i, '');
    const asPdf = await window.pdfEditor.message({ type: 'question', message: 'Save the comparison report as…', buttons: ['PDF', 'HTML', 'Cancel'], defaultId: 0, cancelId: 2 });
    if (asPdf === 2) return;
    const path = await window.pdfEditor.saveFile(asPdf === 0
      ? { defaultPath: `${base}-comparison.pdf`, kind: 'pdf' }
      : { defaultPath: `${base}-comparison.html`, filters: [{ name: 'HTML', extensions: ['html'] }] });
    if (!path) return;
    const data = asPdf === 0 ? await window.pdfEditor.htmlToPdf(html, {}) : new TextEncoder().encode(html);
    await window.pdfEditor.writeFile(path, data);
    toast('Comparison report saved', { icon: 'check' });
  };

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
      // a pair picked from the report wins over the page-for-page stepper
      const n = Math.min(tab.pdf.numPages, rightDoc.pdf.numPages, Math.max(1, diffPage));
      const pa = pair ? pair.a : n, pb = pair ? pair.b : n;
      const a = pa ? await pageText(await tab.pdf.getPage(pa)) : '';
      const b = pb ? await pageText(await rightDoc.pdf.getPage(pb)) : '';
      if (c) return;
      const parts = diffWords(a, b);
      const added = parts.filter((p) => p.added).length, removed = parts.filter((p) => p.removed).length;
      setDiff({ parts, added, removed, page: n, pa, pb, identical: !added && !removed });
    })();
    return () => { c = true; };
  }, [tab.pdf, rightDoc, diffPage, showDiff, pair]);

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
        <Button size="sm" icon="GitCompareArrows" onClick={runReport} loading={reporting} disabled={!rightDoc}>Change report</Button>
        {report && <Button size="sm" icon="Download" onClick={exportReport}>Export</Button>}
        <Button size="sm" icon={showDiff ? 'PanelBottomClose' : 'PanelBottomOpen'} onClick={() => setShowDiff(!showDiff)}>Text diff</Button>
        <Button size="sm" icon="X" onClick={() => setUi({ compareMode: false })}>Exit</Button>
      </div>
      <div className="cmp-panes">
        <Pages pdf={tab.pdf} scale={scale} scrollRef={leftRef} onScroll={sync(leftRef, rightRef)} night={night} />
        {rightDoc ? <Pages pdf={rightDoc.pdf} scale={scale} scrollRef={rightRef} onScroll={sync(rightRef, leftRef)} night={night} />
          : <div className="cmp-empty"><Icon name="FileSearch" size={36} /><strong>Choose a second document</strong><small>Pick an open tab or open a file to compare side by side.</small><Button icon="FolderOpen" onClick={openOther}>Open file…</Button></div>}
      </div>
      {report && rightDoc && (
        <div className="cmp-report">
          <div className="cmp-report-head">
            {report.summary.identical
              ? <span className="cmp-same"><Icon name="CircleCheck" size={13} /> The text of both documents is identical</span>
              : <>
                <b>{report.summary.changed}</b> changed · <b>{report.summary.inserted}</b> inserted · <b>{report.summary.deleted}</b> deleted
                <span className="cmp-counts"><span className="add">+{report.summary.wordsAdded}</span> <span className="rem">−{report.summary.wordsRemoved}</span> words</span>
              </>}
            <span className="cmp-spacer" />
            <button className="icon-button" onClick={() => { setReport(null); setPair(null); }} title="Close report"><Icon name="X" size={13} /></button>
          </div>
          <div className="cmp-report-list">
            {report.ops.filter((o) => o.type !== 'same').map((o, i) => (
              <button key={i} className={`cmp-op cmp-op-${o.type} ${pair && pair.a === o.a && pair.b === o.b ? 'on' : ''}`} onClick={() => showPair(o)}>
                <span className="cmp-op-tag">{OP_LABEL[o.type]}</span>
                <span>{o.a ? `p${o.a}` : '—'} → {o.b ? `p${o.b}` : '—'}</span>
                {o.type === 'changed' && <small>+{o.added} / −{o.removed}</small>}
              </button>
            ))}
          </div>
        </div>
      )}
      {showDiff && rightDoc && (
        <div className="cmp-diff">
          <div className="cmp-diff-head">
            {pair
              ? <><span>Text differences — p{pair.a || '—'} ↔ p{pair.b || '—'}</span><Button size="sm" onClick={() => setPair(null)}>Page by page</Button></>
              : <><span>Text differences — page</span>
                <span className="rb-pill"><button onClick={() => setDiffPage((p) => Math.max(1, p - 1))}><Icon name="ChevronLeft" size={12} /></button><b>{Math.min(diffPage, maxPages)} / {maxPages}</b><button onClick={() => setDiffPage((p) => Math.min(maxPages, p + 1))}><Icon name="ChevronRight" size={12} /></button></span></>}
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
