import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Icon, FileDrop, Field, Select, Slider, Callout } from '../components/ui.jsx';
import { useActions } from '../state/store.js';
import { decodeImage, encodeCanvas } from '../core/images.js';
import { api, readPathBytes, baseName, stripExt } from './common.js';

export default function ImageConvertSheet() {
  const { closeSheet, toast, busy } = useActions('closeSheet', 'toast', 'busy');
  const [files, setFiles] = useState([]);
  const [fmt, setFmt] = useState('jpg');
  const [quality, setQuality] = useState(0.9);
  const [maxDim, setMaxDim] = useState('0');
  const [log, setLog] = useState([]);
  const run = async () => {
    const dir = await api().chooseFolder({ title: 'Choose an output folder' });
    if (!dir) return;
    const results = [];
    await busy('Converting images…', async (update) => {
      for (let i = 0; i < files.length; i++) {
        update(`${baseName(files[i])} (${i + 1}/${files.length})`, i / files.length);
        try {
          let canvas = await decodeImage(await readPathBytes(files[i]), files[i]);
          const cap = Number(maxDim);
          if (cap > 0 && Math.max(canvas.width, canvas.height) > cap) { const s = cap / Math.max(canvas.width, canvas.height); const c2 = document.createElement('canvas'); c2.width = Math.round(canvas.width * s); c2.height = Math.round(canvas.height * s); c2.getContext('2d').drawImage(canvas, 0, 0, c2.width, c2.height); canvas = c2; }
          const enc = await encodeCanvas(canvas, fmt, { quality });
          await api().writeFile(await api().pathJoin(dir, `${stripExt(baseName(files[i]))}.${enc.ext}`), enc.bytes);
          results.push({ f: files[i], ok: true });
        } catch (e) { results.push({ f: files[i], ok: false, err: e.message }); }
      }
    });
    setLog(results);
    const ok = results.filter((r) => r.ok).length;
    toast(`${ok} of ${results.length} images converted`, { icon: 'check' });
    if (ok) api().openPath(dir);
  };
  return (
    <Modal title="Convert Images" icon="ImageDown" subtitle="HEIC · WEBP · PNG · JPG · TIFF · GIF · BMP · SVG · AVIF → JPG / PNG / WEBP / TIFF (batch)" onClose={closeSheet} width={600}
      footer={<><Button onClick={closeSheet}>Close</Button><Button variant="primary" icon="ImageDown" onClick={run} disabled={!files.length}>Convert {files.length || ''}</Button></>}>
      <FileDrop kind="images" onFiles={(p) => setFiles((f) => [...new Set([...f, ...p])])} label="Add images" />
      <div className="file-list">{files.map((f, i) => <div key={f} className="file-row"><Icon name="Image" size={15} /><span className="file-name">{baseName(f)}</span><button onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}><Icon name="X" size={13} /></button></div>)}</div>
      <div className="grid-2">
        <Field label="Output format"><Select value={fmt} onChange={setFmt} options={[['jpg', 'JPEG'], ['png', 'PNG'], ['webp', 'WEBP'], ['tiff', 'TIFF']]} /></Field>
        <Field label="Max dimension (px, 0 = keep)"><Select value={maxDim} onChange={setMaxDim} options={[['0', 'Original'], ['4096', '4096'], ['2048', '2048'], ['1600', '1600'], ['1024', '1024'], ['800', '800']]} /></Field>
      </div>
      {(fmt === 'jpg' || fmt === 'webp') && <Slider label="Quality" min={0.3} max={1} step={0.05} value={quality} onChange={setQuality} format={(v) => `${Math.round(v * 100)}%`} />}
      {log.length > 0 && <div className="log">{log.map((r, i) => <div key={i} className={r.ok ? 'ok' : 'err'}><Icon name={r.ok ? 'CircleCheck' : 'CircleX'} size={13} /> {baseName(r.f)}{r.ok ? '' : ` — ${r.err}`}</div>)}</div>}
      <Callout kind="info">Transparency is preserved for PNG/WEBP; JPEG output is composited on white.</Callout>
    </Modal>
  );
}
