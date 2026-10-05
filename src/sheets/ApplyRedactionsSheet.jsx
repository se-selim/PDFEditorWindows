import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout, Checkbox, Field, Progress, Radio, Select } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { rasterizePage, loadDocument } from '../core/pdfEngine.js';
import { replacePagesWithImages, addTextLayer, stripMetadata } from '../core/pdfOps.js';
import { recognizePage } from '../core/ocr.js';
import { applyContentRedactions } from '../core/redactContent.js';

const QUALITY = [
  [200, 'Draft — 200 dpi'],
  [300, 'Standard — 300 dpi'],
  [400, 'High — 400 dpi'],
  [600, 'Archive — 600 dpi'],
];

export default function ApplyRedactionsSheet() {
  const tab = useActive();
  const { closeSheet, toast, busy, replaceBytes } = useActions('closeSheet', 'toast', 'busy', 'replaceBytes');
  const [method, setMethod] = useState('remove');
  const [dpi, setDpi] = useState(300);
  const [lossless, setLossless] = useState(true);
  const [reOcr, setReOcr] = useState(false);
  const [sanitize, setSanitize] = useState(true);
  const [prog, setProg] = useState(null);
  const [running, setRunning] = useState(false);

  const marks = tab.annots.filter((a) => a.type === 'redact');
  const pages = [...new Set(marks.map((m) => m.page))].sort((a, b) => a - b);

  const run = async () => {
    setRunning(true);
    try {
      let summary = null;
      await busy('Applying redactions…', (update) => replaceBytes(tab.id, async (start) => {
        let base = start;
        let flatPages = pages;
        if (method === 'remove') {
          setProg({ label: 'Removing content under the marked areas…', value: 0 });
          const r = await applyContentRedactions(base, marks);
          base = r.bytes;
          flatPages = r.rasterize.map((x) => x.page);
          summary = r;
        }
        if (!flatPages.length) return sanitize ? stripMetadata(base) : base;
        const pdf = await loadDocument(base, tab.password);
        try {
          const out = [];
          const mime = lossless ? 'image/png' : 'image/jpeg';

          for (let i = 0; i < flatPages.length; i++) {
            update(`Redacting page ${flatPages[i]} (${i + 1}/${flatPages.length})…`, i / flatPages.length);
            const p = flatPages[i];
            setProg({ label: `Rendering page ${p} (${i + 1}/${flatPages.length})…`, value: i / flatPages.length });
            const page = await pdf.getPage(p);
            const r = await rasterizePage(pdf, p, { dpi, mime, signal: update.signal });
            const vp = page.getViewport({ scale: dpi / 72 });

            const img = new Image();
            img.src = URL.createObjectURL(new Blob([r.bytes], { type: mime }));
            await img.decode();
            const canvas = document.createElement('canvas');
            canvas.width = img.width; canvas.height = img.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);
            ctx.fillStyle = '#000';
            for (const m of marks.filter((x) => x.page === p)) {
              const a = vp.convertToViewportPoint(m.rect[0], m.rect[1]);
              const b = vp.convertToViewportPoint(m.rect[2], m.rect[3]);
              ctx.fillRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
            }
            URL.revokeObjectURL(img.src);

            const blob = await new Promise((res) => canvas.toBlob(res, mime, lossless ? undefined : 0.92));
            out.push({
              index: p - 1, bytes: new Uint8Array(await blob.arrayBuffer()),
              type: lossless ? 'png' : 'jpg',
              pointsWidth: r.pointsWidth, pointsHeight: r.pointsHeight,
            });
            canvas.width = canvas.height = 0;
          }

          let bytes = await replacePagesWithImages(base, out);

          // the flattened pages are pictures now; put searchable text back if asked
          if (reOcr) {
            const flat = await loadDocument(bytes);
            try {
              for (let i = 0; i < flatPages.length; i++) {
                const p = flatPages[i];
                setProg({ label: `Recognising text on page ${p} (${i + 1}/${flatPages.length})…`, value: i / flatPages.length });
                const rec = await recognizePage(flat, p, {
                  signal: update.signal,
                  onProgress: (s, v) => setProg({ label: `Page ${p} — ${s}`, value: (i + (v || 0)) / flatPages.length }),
                });
                bytes = await addTextLayer(bytes, p - 1, rec.words, rec.scale, rec.height);
              }
            } finally { await flat.destroy(); }
          }

          if (sanitize) bytes = await stripMetadata(bytes);
          return bytes;
        } finally { await pdf.destroy(); }
      }, { label: 'Apply redactions', signal: update.signal, annots: tab.annots.filter((a) => a.type !== 'redact') }), { cancellable: true });

      setProg(null);
      closeSheet();
      const flattened = summary?.rasterize || [];
      toast(`${marks.length} area${marks.length === 1 ? '' : 's'} permanently redacted on ${pages.length} page${pages.length === 1 ? '' : 's'}${
        method === 'remove' && flattened.length ? ` — page${flattened.length === 1 ? '' : 's'} ${flattened.map((x) => x.page).join(', ')} flattened to an image: ${flattened[0].reason}` : ''}`, { icon: 'check', ms: flattened.length ? 9000 : 4000 });
    } catch (e) {
      setProg(null);
      toast(`Redaction failed: ${e.message}`, { error: true });
    } finally { setRunning(false); }
  };

  return (
    <Modal title="Apply Redactions" icon="ShieldCheck" width={560}
      subtitle="Removes marked content from the saved PDF. You can undo this edit while the document remains open."
      onClose={closeSheet}
      footer={<>
        <Button onClick={closeSheet}>Cancel</Button>
        <span style={{ flex: 1 }} />
        <Button variant="danger" icon="ShieldCheck" onClick={run} loading={running} disabled={!marks.length}>Redact permanently</Button>
      </>}>

      <p><b>{marks.length}</b> marked area{marks.length === 1 ? '' : 's'} on page{pages.length === 1 ? '' : 's'} {pages.join(', ')} will be removed.</p>

      <Radio name="method" value={method} onChange={setMethod} options={[
        ['remove', 'Remove the content — pages stay sharp and searchable (recommended)'],
        ['flatten', 'Flatten the pages to images — strongest, but text becomes a picture'],
      ]} />
      {method === 'remove' && <Callout kind="info">
        Text, drawings and images under each area are deleted from the file, not just covered. A page where that cannot be
        done cleanly — an image only partly under an area, or content inside an embedded drawing — is flattened to an image
        instead, using the settings below.
      </Callout>}
      <div className="row">
        <Field label={method === 'remove' ? 'Quality for pages that must be flattened' : 'Output quality'} className="grow"><Select value={dpi} onChange={(v) => setDpi(Number(v))} options={QUALITY} /></Field>
      </div>
      <Checkbox label="Lossless (PNG) — keeps text edges sharp; larger file" checked={lossless} onChange={setLossless} />
      <Checkbox label="Re-recognise text on flattened pages so they stay searchable (slower)" checked={reOcr} onChange={setReOcr} />
      <Checkbox label="Also strip document metadata" checked={sanitize} onChange={setSanitize} />

      {prog && <Progress label={prog.label} value={prog.value} />}

      <Callout kind="warn">
        {method === 'remove'
          ? 'Content removal keeps supported pages sharp and searchable. Pages that require a fallback become images; their text is selectable only if you enable re-recognition.'
          : 'All marked pages become images. Their text is selectable only if you enable re-recognition, and vector artwork loses sharpness at high zoom.'}
        {' '}Check the result before saving. Pages without marks keep their page content.
      </Callout>
    </Modal>
  );
}
