import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Select, Radio, Input } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { insertBlankPage } from '../core/pdfOps.js';
import { pageOp } from '../state/menuActions.js';
import { PAGE_SIZES } from '../core/util.js';

export default function BlankPageSheet() {
  const tab = useActive();
  const { closeSheet } = useActions('closeSheet');
  const [where, setWhere] = useState('after');
  const [size, setSize] = useState('same');
  const [landscape, setLandscape] = useState('no');
  const [count, setCount] = useState(1);
  const run = async () => {
    closeSheet();
    let dims = null;
    if (size !== 'same') { dims = [...PAGE_SIZES[size]]; if (landscape === 'yes') dims.reverse(); }
    const at = where === 'after' ? tab.page : where === 'before' ? tab.page - 1 : where === 'start' ? 0 : tab.numPages;
    await pageOp('Insert blank page', async (b) => { let out = b; for (let i = 0; i < Math.max(1, count); i++) out = await insertBlankPage(out, at, dims); return out; }, { page: at + 1 });
  };
  return (
    <Modal title="Insert Blank Page" icon="FilePlus" onClose={closeSheet} width={440}
      footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" onClick={run}>Insert</Button></>}>
      <Radio name="where" vertical value={where} onChange={setWhere} options={[['after', `After page ${tab.page}`], ['before', `Before page ${tab.page}`], ['start', 'At the beginning'], ['end', 'At the end']]} />
      <div className="grid-2"><Field label="Size"><Select value={size} onChange={setSize} options={[['same', 'Same as current page'], ...Object.keys(PAGE_SIZES).map((k) => [k, k])]} /></Field>{size !== 'same' && <Field label="Orientation"><Select value={landscape} onChange={setLandscape} options={[['no', 'Portrait'], ['yes', 'Landscape']]} /></Field>}</div>
      <Field label="Number of pages"><Input type="number" min={1} max={100} value={count} onChange={(e) => setCount(Number(e.target.value) || 1)} style={{ width: 90 }} /></Field>
    </Modal>
  );
}
