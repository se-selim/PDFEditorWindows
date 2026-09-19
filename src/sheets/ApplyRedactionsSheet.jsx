import React from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout } from '../components/ui.jsx';
import { useStore, useActive } from '../state/store.js';
import { rasterizePage, loadDocument } from '../core/pdfEngine.js';
import { replacePagesWithImages } from '../core/pdfOps.js';
import { writeAnnotations } from '../core/annotWriter.js';

export default function ApplyRedactionsSheet() {
  const tab = useActive();
  const { closeSheet, toast, busy, replaceBytes, patchTab } = useStore();
  const marks = tab.annots.filter((a) => a.type === 'redact');
  const pages = [...new Set(marks.map((m) => m.page))].sort((a, b) => a - b);
  const run = async () => {
    closeSheet();
    try {
      await busy('Applying redactions…', () => replaceBytes(tab.id, async (base) => {
        // base already has pending non-redaction annots written; render pages with black boxes burnt in
        const pdf = await loadDocument(base, tab.password);
        const out = [];
        for (const p of pages) {
          const page = await pdf.getPage(p);
          const r = await rasterizePage(pdf, p, { dpi: 200, mime: 'image/png' });
          const vp = page.getViewport({ scale: 200 / 72 });
          const img = new Image(); img.src = URL.createObjectURL(new Blob([r.bytes], { type: 'image/png' })); await img.decode();
          const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height;
          const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0); ctx.fillStyle = '#000';
          for (const m of marks.filter((x) => x.page === p)) {
            const a = vp.convertToViewportPoint(m.rect[0], m.rect[1]), b = vp.convertToViewportPoint(m.rect[2], m.rect[3]);
            ctx.fillRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
          }
          const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.92));
          out.push({ index: p - 1, bytes: new Uint8Array(await blob.arrayBuffer()), type: 'jpg', pointsWidth: r.pointsWidth, pointsHeight: r.pointsHeight });
          URL.revokeObjectURL(img.src);
        }
        pdf.destroy();
        return replacePagesWithImages(base, out);
      }, { label: 'Apply redactions' }));
      toast(`${marks.length} area${marks.length === 1 ? '' : 's'} permanently redacted on ${pages.length} page${pages.length === 1 ? '' : 's'}`, { icon: 'check' });
    } catch (e) { toast(`Redaction failed: ${e.message}`, { error: true }); }
  };
  // redact marks must not be written as annotations: strip them before replaceBytes writes pending annots
  const runStripped = async () => { patchTab(tab.id, { annots: tab.annots.filter((a) => a.type !== 'redact') }); await run(); };
  return (
    <Modal title="Apply Redactions" icon="ShieldCheck" onClose={closeSheet} width={480}
      footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="danger" icon="ShieldCheck" onClick={runStripped}>Redact permanently</Button></>}>
      <p><b>{marks.length}</b> marked area{marks.length === 1 ? '' : 's'} on page{pages.length === 1 ? '' : 's'} {pages.join(', ')} will be blacked out.</p>
      <Callout kind="warn">Affected pages are re-rendered as images so the underlying text and graphics are truly removed. Text on those pages will no longer be selectable or searchable (run OCR afterwards if needed).</Callout>
    </Modal>
  );
}
