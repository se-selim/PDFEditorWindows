import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Select, Slider, Checkbox, Radio, FileDrop, Input } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { overlay } from '../core/pdfOps.js';
import { st, deliver, suggestName, readPathBytes, baseName } from './common.js';
import { parsePageRange } from '../core/util.js';

export default function OverlaySheet() {
  const tab = useActive();
  const { closeSheet, toast, busy } = useActions('closeSheet', 'toast', 'busy');
  const [file, setFile] = useState(null);
  const [opacity, setOpacity] = useState(0.5);
  const [align, setAlign] = useState('center');
  const [scale, setScale] = useState(1);
  const [under, setUnder] = useState(false);
  const [repeat, setRepeat] = useState(true);
  const [pages, setPages] = useState('');
  const [out, setOut] = useState('replace');
  const run = async () => {
    if (!file) return;
    try {
      const bytes = await busy('Applying overlay…', async () => overlay(await st().exportBytes(tab.id), await readPathBytes(file), { opacity, align, scale, under, repeat, pages: pages.trim() ? parsePageRange(pages, tab.numPages) : 'all' }));
      closeSheet();
      await deliver(bytes, { tab, name: suggestName(tab, 'overlay'), mode: out, label: 'Overlay' });
    } catch (e) { toast(`Overlay failed: ${e.message}`, { error: true }); }
  };
  return (
    <Modal title="PDF Overlay" icon="Layers" subtitle="Stamp a letterhead, watermark page or form on top of (or under) the pages." onClose={closeSheet} width={560}
      footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" onClick={run} disabled={!file}>Apply overlay</Button></>}>
      <FileDrop kind="pdf" multiple={false} onFiles={(p) => setFile(p[0])} label={file ? baseName(file) : 'Choose the overlay PDF'} />
      <Slider label="Opacity" min={0.05} max={1} step={0.05} value={opacity} onChange={setOpacity} format={(v) => `${Math.round(v * 100)}%`} />
      <Slider label="Scale" min={0.1} max={2} step={0.05} value={scale} onChange={setScale} format={(v) => `${Math.round(v * 100)}%`} />
      <Field label="Alignment"><Select value={align} onChange={setAlign} options={[['center', 'Centre'], ['top-left', 'Top left'], ['top-right', 'Top right'], ['bottom-left', 'Bottom left'], ['bottom-right', 'Bottom right'], ['top', 'Top centre'], ['bottom', 'Bottom centre']]} /></Field>
      <Field label="Pages (blank = all)"><Input value={pages} onChange={(e) => setPages(e.target.value)} placeholder="e.g. 1, 3-5" /></Field>
      <Checkbox label="Repeat the overlay's pages cyclically (else page N over page N only)" checked={repeat} onChange={setRepeat} />
      <Checkbox label="Place underneath the page content (letterhead)" checked={under} onChange={setUnder} />
      <Radio name="out" value={out} onChange={setOut} options={[['replace', 'Replace current document'], ['newTab', 'Open in new tab'], ['save', 'Save as…']]} />
    </Modal>
  );
}
