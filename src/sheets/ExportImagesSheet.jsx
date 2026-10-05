import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Input, Select, Slider } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { renderPageToCanvas } from '../core/pdfEngine.js';
import { encodeCanvas } from '../core/images.js';
import { api, stripExt } from './common.js';
import { parsePageRange } from '../core/util.js';

export default function ExportImagesSheet() {
  const tab = useActive();
  const { closeSheet, toast, busy } = useActions('closeSheet', 'toast', 'busy');
  const [fmt, setFmt] = useState('png');
  const [dpi, setDpi] = useState(150);
  const [quality, setQuality] = useState(0.9);
  const [pages, setPages] = useState(`1-${tab.numPages}`);
  const run = async () => {
    const list = parsePageRange(pages, tab.numPages);
    if (!list.length) return toast('Enter a valid page range', { error: true });
    const dir = await api().chooseFolder({ title: 'Choose an output folder' });
    if (!dir) return;
    try {
      await busy('Exporting pages…', async (update) => {
        const base = stripExt(tab.name);
        for (let i = 0; i < list.length; i++) {
          update(`Page ${list[i]} (${i + 1}/${list.length})…`, i / list.length);
          const page = await tab.pdf.getPage(list[i]);
          const { canvas } = await renderPageToCanvas(page, { scale: dpi / 72 });
          const enc = await encodeCanvas(canvas, fmt, { quality });
          canvas.width = canvas.height = 0;
          await api().writeFile(await api().pathJoin(dir, `${base}-${String(list[i]).padStart(3, '0')}.${enc.ext}`), enc.bytes);
        }
      });
      closeSheet(); toast(`${list.length} images exported`, { icon: 'check' }); api().openPath(dir);
    } catch (e) { toast(`Export failed: ${e.message}`, { error: true }); }
  };
  return (
    <Modal title="Export Pages as Images" icon="Image" onClose={closeSheet} width={480}
      footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" icon="Image" onClick={run}>Export</Button></>}>
      <div className="grid-2">
        <Field label="Format"><Select value={fmt} onChange={setFmt} options={[['png', 'PNG'], ['jpg', 'JPEG'], ['webp', 'WEBP'], ['tiff', 'TIFF']]} /></Field>
        <Field label="Resolution"><Select value={String(dpi)} onChange={(v) => setDpi(Number(v))} options={[['72', '72 dpi (screen)'], ['150', '150 dpi'], ['200', '200 dpi'], ['300', '300 dpi (print)'], ['600', '600 dpi']]} /></Field>
      </div>
      {(fmt === 'jpg' || fmt === 'webp') && <Slider label="Quality" min={0.3} max={1} step={0.05} value={quality} onChange={setQuality} format={(v) => `${Math.round(v * 100)}%`} />}
      <Field label="Pages"><Input value={pages} onChange={(e) => setPages(e.target.value)} /></Field>
    </Modal>
  );
}
