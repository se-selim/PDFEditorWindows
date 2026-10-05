import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Icon, FileDrop, Field, Select, Radio, Input } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { imagesToPdf } from '../core/pdfOps.js';
import { imageForPdf } from '../core/images.js';
import { readPathBytes, baseName, deliver } from './common.js';
import { PAGE_SIZES } from '../core/util.js';

export default function ImagesToPdfSheet({ initialFiles = [] }) {
  const tab = useActive();
  const { closeSheet, toast, busy } = useActions('closeSheet', 'toast', 'busy');
  const [files, setFiles] = useState(initialFiles);
  const [pageSize, setPageSize] = useState('fit');
  const [margin, setMargin] = useState(0);
  const [landscape, setLandscape] = useState('auto');
  const [out, setOut] = useState('newTab');
  const move = (i, d) => setFiles((f) => { const c = [...f]; const [x] = c.splice(i, 1); c.splice(i + d, 0, x); return c; });
  const run = async () => {
    try {
      const bytes = await busy('Building PDF…', async (update) => {
        const imgs = [];
        for (let i = 0; i < files.length; i++) { update(`Decoding ${baseName(files[i])}…`, i / files.length); imgs.push(await imageForPdf(await readPathBytes(files[i]), files[i])); }
        return imagesToPdf(imgs, { pageSize, margin: Number(margin) || 0, landscape: landscape === 'auto' ? 'auto' : landscape === 'yes' });
      });
      closeSheet();
      await deliver(bytes, { tab, name: 'images.pdf', mode: out, label: 'Images to PDF' });
    } catch (e) { toast(`Failed: ${e.message}`, { error: true }); }
  };
  return (
    <Modal title="Images to PDF" icon="Images" subtitle="JPG, PNG, HEIC, TIFF, WEBP, SVG, GIF, BMP, AVIF — one image per page." onClose={closeSheet} width={600}
      footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" icon="Images" onClick={run} disabled={!files.length}>Create PDF</Button></>}>
      <FileDrop kind="images" onFiles={(p) => setFiles((f) => [...f, ...p])} label="Add images" />
      <div className="file-list">
        {files.map((f, i) => <div key={f + i} className="file-row"><span className="file-idx">{i + 1}</span><Icon name="Image" size={15} /><span className="file-name" title={f}>{baseName(f)}</span>
          <button onClick={() => move(i, -1)} disabled={i === 0}><Icon name="ArrowUp" size={13} /></button><button onClick={() => move(i, 1)} disabled={i === files.length - 1}><Icon name="ArrowDown" size={13} /></button><button onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}><Icon name="X" size={13} /></button></div>)}
      </div>
      <div className="grid-2">
        <Field label="Page size"><Select value={pageSize} onChange={setPageSize} options={[['fit', 'Fit to image'], ...Object.keys(PAGE_SIZES).map((k) => [k, k])]} /></Field>
        <Field label="Margin (pt)"><Input type="number" min={0} value={margin} onChange={(e) => setMargin(e.target.value)} /></Field>
      </div>
      {pageSize !== 'fit' && <Field label="Orientation"><Select value={landscape} onChange={setLandscape} options={[['auto', 'Automatic'], ['no', 'Portrait'], ['yes', 'Landscape']]} /></Field>}
      <Radio name="out" value={out} onChange={setOut} options={[['newTab', 'Open in new tab'], ['save', 'Save as…'], ...(tab?.pdf ? [['replace', 'Replace current document']] : [])]} />
    </Modal>
  );
}
