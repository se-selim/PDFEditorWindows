import React, { useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Select, Checkbox, Empty, Icon } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { extractPageImages } from '../core/pdfEngine.js';
import { encodeCanvas } from '../core/images.js';
import { api, stripExt } from './common.js';

export default function ExtractImagesSheet() {
  const tab = useActive();
  const { closeSheet, toast, busy } = useActions('closeSheet', 'toast', 'busy');
  const [images, setImages] = useState(null);
  const [sel, setSel] = useState(new Set());
  const [fmt, setFmt] = useState('png');
  const [minSize, setMinSize] = useState(32);
  useEffect(() => {
    let c = false;
    (async () => {
      const out = [];
      await busy('Scanning pages for images…', async (update) => {
        for (let p = 1; p <= tab.numPages; p++) {
          update(`Page ${p}/${tab.numPages}…`, p / tab.numPages);
          const page = await tab.pdf.getPage(p);
          for (const im of await extractPageImages(page)) out.push({ ...im, page: p, thumb: thumbOf(im.canvas) });
          if (c) return;
        }
      });
      if (!c) { setImages(out); setSel(new Set(out.map((_, i) => i))); }
    })().catch((e) => toast(e.message, { error: true }));
    return () => { c = true; };
  }, [tab.pdf]); // eslint-disable-line
  const visible = (images || []).map((im, i) => ({ ...im, i })).filter((im) => im.width >= minSize && im.height >= minSize);
  const run = async () => {
    const dir = await api().chooseFolder({ title: 'Choose an output folder' });
    if (!dir) return;
    let n = 0;
    await busy('Saving images…', async () => {
      for (const im of visible) { if (!sel.has(im.i)) continue; const enc = await encodeCanvas(im.canvas, fmt, { quality: 0.92 }); await api().writeFile(await api().pathJoin(dir, `${stripExt(tab.name)}-p${im.page}-${++n}.${enc.ext}`), enc.bytes); }
    });
    closeSheet(); toast(`${n} images saved`, { icon: 'check' }); api().openPath(dir);
  };
  return (
    <Modal title="Extract Images" icon="ImagePlus" subtitle={images ? `${visible.length} images found` : 'Scanning…'} onClose={closeSheet} width={760} tall
      footer={<><Field inline label="Format"><Select value={fmt} onChange={setFmt} options={[['png', 'PNG'], ['jpg', 'JPEG'], ['webp', 'WEBP']]} /></Field><Field inline label="Min size"><Select value={String(minSize)} onChange={(v) => setMinSize(Number(v))} options={[['0', 'All'], ['32', '32 px'], ['100', '100 px'], ['300', '300 px']]} /></Field><span style={{ flex: 1 }} /><Button onClick={() => setSel(new Set(visible.map((v) => v.i)))}>Select all</Button><Button variant="primary" icon="Download" onClick={run} disabled={!sel.size}>Save {sel.size}</Button></>}>
      {images && !visible.length && <Empty icon="ImageOff" title="No embedded images" hint="Pages that are pure vector or text contain no extractable images. Use Export Pages as Images instead." />}
      <div className="img-grid">
        {visible.map((im) => (
          <label key={im.i} className={`img-tile ${sel.has(im.i) ? 'on' : ''}`}>
            <input type="checkbox" checked={sel.has(im.i)} onChange={(e) => setSel((s) => { const n = new Set(s); e.target.checked ? n.add(im.i) : n.delete(im.i); return n; })} />
            <img src={im.thumb} alt="" /><span>p.{im.page} · {im.width}×{im.height}</span>
          </label>
        ))}
      </div>
    </Modal>
  );
}
function thumbOf(canvas) { const t = document.createElement('canvas'); const s = Math.min(1, 160 / Math.max(canvas.width, canvas.height)); t.width = Math.max(1, canvas.width * s); t.height = Math.max(1, canvas.height * s); t.getContext('2d').drawImage(canvas, 0, 0, t.width, t.height); return t.toDataURL('image/jpeg', 0.7); }
