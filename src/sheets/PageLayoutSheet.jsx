import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Tabs, Field, Select, Radio, Checkbox } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { nUp, resizePages, halvePages } from '../core/pdfOps.js';
import { st, deliver, suggestName } from './common.js';
import { PAGE_SIZES } from '../core/util.js';

export default function PageLayoutSheet() {
  const tab = useActive();
  const { closeSheet, toast, busy } = useActions('closeSheet', 'toast', 'busy');
  const [mode, setMode] = useState('nup');
  const [per, setPer] = useState('2');
  const [size, setSize] = useState('A4');
  const [landscape, setLandscape] = useState(false);
  const [fit, setFit] = useState('fit');
  const [dir, setDir] = useState('h');
  const [out, setOut] = useState('newTab');
  const grids = { 2: [2, 1], 4: [2, 2], 6: [3, 2], 8: [4, 2], 9: [3, 3], 16: [4, 4] };
  const run = async () => {
    try {
      const bytes = await busy('Building layout…', async () => {
        const src = await st().exportBytes(tab.id);
        if (mode === 'nup') { const [c, r] = grids[per]; return nUp(src, { cols: c, rows: r, pageSize: size, landscape: c > r }); }
        if (mode === 'resize') return resizePages(src, { pageSize: size, landscape, mode: fit });
        return halvePages(src, { horizontal: dir === 'h' });
      });
      closeSheet();
      await deliver(bytes, { tab, name: suggestName(tab, mode), mode: out, label: 'Page layout' });
    } catch (e) { toast(`Layout failed: ${e.message}`, { error: true }); }
  };
  return (
    <Modal title="Page Layout" icon="LayoutGrid" onClose={closeSheet} width={560}
      footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" onClick={run}>Apply</Button></>}>
      <Tabs value={mode} onChange={setMode} tabs={[['nup', 'Pages per Sheet', 'LayoutGrid'], ['resize', 'Change Size', 'Scaling'], ['halve', 'Halve Pages', 'SquareSplitHorizontal']]} />
      {mode === 'nup' && <>
        <Field label="Pages per sheet"><Select value={per} onChange={setPer} options={['2', '4', '6', '8', '9', '16']} /></Field>
        <Field label="Sheet size"><Select value={size} onChange={setSize} options={Object.keys(PAGE_SIZES)} /></Field>
      </>}
      {mode === 'resize' && <>
        <Field label="New page size"><Select value={size} onChange={setSize} options={Object.keys(PAGE_SIZES)} /></Field>
        <Checkbox label="Landscape" checked={landscape} onChange={setLandscape} />
        <Radio name="fit" value={fit} onChange={setFit} options={[['fit', 'Scale to fit (keep proportions)'], ['stretch', 'Stretch to fill']]} />
      </>}
      {mode === 'halve' && <Radio name="dir" vertical value={dir} onChange={setDir} options={[['h', 'Split left / right', 'For scanned double-page spreads'], ['v', 'Split top / bottom', 'For 2-up printouts']]} />}
      <Radio name="out" value={out} onChange={setOut} options={[['newTab', 'Open in new tab'], ['replace', 'Replace current document'], ['save', 'Save as…']]} />
    </Modal>
  );
}
