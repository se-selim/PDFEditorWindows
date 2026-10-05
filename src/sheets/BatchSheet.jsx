import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Icon, FileDrop, Field, Select, Input, Slider, Callout, Radio } from '../components/ui.jsx';
import { useStore, useActions } from '../state/store.js';
import * as ops from '../core/pdfOps.js';
import { loadDocument, renderPageToCanvas } from '../core/pdfEngine.js';
import { encodeCanvas } from '../core/images.js';
import { compressLossless, linearize } from '../core/qpdf.js';
import { api, readPathBytes, baseName, stripExt } from './common.js';

const OPS = [['rotate', 'Rotate all pages'], ['watermark', 'Add watermark'], ['merge', 'Merge into one PDF'], ['splitEach', 'Split (one page each)'], ['exportPNG', 'Export as PNG images'], ['compress', 'Compress (lossless, qpdf)'], ['linearize', 'Web-optimize (qpdf)'], ['stripMeta', 'Remove metadata'], ['headerFooter', 'Add page numbers']];

export default function BatchSheet() {
  const helpers = useStore((s) => s.helpers);
  const { closeSheet, toast, busy } = useActions('closeSheet', 'toast', 'busy');
  const [files, setFiles] = useState([]);
  const [op, setOp] = useState('rotate');
  const [angle, setAngle] = useState('90');
  const [wm, setWm] = useState('CONFIDENTIAL');
  const [wmOp, setWmOp] = useState(0.2);
  const [dpi, setDpi] = useState('150');
  const [log, setLog] = useState([]);
  const run = async () => {
    const dir = await api().chooseFolder({ title: 'Choose an output folder' });
    if (!dir) return;
    const results = [];
    try {
      await busy('Batch processing…', async (update) => {
        const write = async (path, bytes) => { update.checkpoint(); await api().writeFile(path, bytes); };
        if (op === 'merge') {
          try { const list = []; for (const f of files) { update.checkpoint(); list.push({ bytes: await readPathBytes(f) }); } await write(await api().pathJoin(dir, 'merged.pdf'), await ops.mergeDocuments(list)); results.push({ f: 'merged.pdf', ok: true }); }
          catch (e) { update.checkpoint(); results.push({ f: 'merge', ok: false, err: e.message }); }
          return;
        }
        for (let i = 0; i < files.length; i++) {
          const f = files[i]; const base = stripExt(baseName(f));
          update(`${baseName(f)} (${i + 1}/${files.length})`, i / files.length);
          try {
            const src = await readPathBytes(f);
            if (op === 'rotate') { const n = await ops.pageCount(src); await write(await api().pathJoin(dir, `${base}-rotated.pdf`), await ops.rotatePages(src, [...Array(n).keys()], Number(angle))); }
            else if (op === 'watermark') await write(await api().pathJoin(dir, `${base}-watermarked.pdf`), await ops.addWatermark(src, { text: wm, opacity: wmOp }));
            else if (op === 'stripMeta') await write(await api().pathJoin(dir, `${base}-clean.pdf`), await ops.stripMetadata(src));
            else if (op === 'headerFooter') await write(await api().pathJoin(dir, `${base}-numbered.pdf`), await ops.addHeaderFooter(src, { footer: 'Page {page} of {total}' }));
            else if (op === 'compress') await write(await api().pathJoin(dir, `${base}-compressed.pdf`), await compressLossless(src, { signal: update.signal }));
            else if (op === 'linearize') await write(await api().pathJoin(dir, `${base}-web.pdf`), await linearize(src, { signal: update.signal }));
            else if (op === 'splitEach') { const parts = await ops.splitDocument(src, { mode: 'each' }); for (const p of parts) await write(await api().pathJoin(dir, `${base}-${String(p.pages[0]).padStart(3, '0')}.pdf`), p.bytes); }
            else if (op === 'exportPNG') { const pdf = await loadDocument(src); try { for (let p = 1; p <= pdf.numPages; p++) { update(`Exporting ${baseName(f)} — page ${p}/${pdf.numPages}`, (i + (p - 1) / pdf.numPages) / files.length); const { canvas } = await renderPageToCanvas(await pdf.getPage(p), { scale: Number(dpi) / 72 }); const enc = await encodeCanvas(canvas, 'png'); canvas.width = 0; await write(await api().pathJoin(dir, `${base}-${String(p).padStart(3, '0')}.png`), enc.bytes); } } finally { await pdf.destroy(); } }
            results.push({ f, ok: true });
          } catch (e) { update.checkpoint(); results.push({ f, ok: false, err: e.message }); }
        }
      }, { cancellable: true });
      setLog(results);
      const ok = results.filter((r) => r.ok).length;
      toast(`Batch done: ${ok}/${results.length} succeeded`, { icon: 'check' });
      if (ok) api().openPath(dir);
    } catch (error) { setLog(results); toast(error.message, { error: error.name !== 'AbortError' }); }
  };
  const needsQpdf = op === 'compress' || op === 'linearize';
  return (
    <Modal title="Batch Process" icon="Cog" subtitle="Apply one operation to many PDFs. Results are written to a folder you choose." onClose={closeSheet} width={640} tall
      footer={<><Button onClick={closeSheet}>Close</Button><Button variant="primary" icon="Play" onClick={run} disabled={!files.length || (needsQpdf && !helpers.qpdf) || (op === 'merge' && files.length < 2)}>Run on {files.length} files</Button></>}>
      <FileDrop kind="pdf" onFiles={(p) => setFiles((f) => [...new Set([...f, ...p.filter((x) => /\.pdf$/i.test(x))])])} label="Add PDF files" />
      <div className="file-list">{files.map((f, i) => <div key={f} className="file-row"><Icon name="FileText" size={15} /><span className="file-name">{baseName(f)}</span><button onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}><Icon name="X" size={13} /></button></div>)}</div>
      <Field label="Operation"><Select value={op} onChange={setOp} options={OPS} /></Field>
      {op === 'rotate' && <Radio name="angle" value={angle} onChange={setAngle} options={[['90', '90° clockwise'], ['180', '180°'], ['270', '90° counter-clockwise']]} />}
      {op === 'watermark' && <div className="grid-2"><Field label="Text"><Input value={wm} onChange={(e) => setWm(e.target.value)} /></Field><Slider label="Opacity" min={0.05} max={1} step={0.05} value={wmOp} onChange={setWmOp} format={(v) => `${Math.round(v * 100)}%`} /></div>}
      {op === 'exportPNG' && <Field label="Resolution"><Select value={dpi} onChange={setDpi} options={[['72', '72 dpi'], ['150', '150 dpi'], ['300', '300 dpi']]} /></Field>}
      {needsQpdf && !helpers.qpdf && <Callout kind="warn">qpdf was not found. {helpers.qpdfHint}</Callout>}
      {log.length > 0 && <div className="log">{log.map((r, i) => <div key={i} className={r.ok ? 'ok' : 'err'}><Icon name={r.ok ? 'CircleCheck' : 'CircleX'} size={13} /> {baseName(r.f)}{r.ok ? '' : ` — ${r.err}`}</div>)}</div>}
    </Modal>
  );
}
