import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Input, Select, Checkbox, Radio, Callout } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { deliver } from './common.js';

export default function WebpageSheet() {
  const tab = useActive();
  const { closeSheet, toast, busy } = useActions('closeSheet', 'toast', 'busy');
  const [url, setUrl] = useState('https://');
  const [pageSize, setPageSize] = useState('A4');
  const [landscape, setLandscape] = useState(false);
  const [bg, setBg] = useState(true);
  const [out, setOut] = useState('newTab');
  const run = async () => {
    let u = url.trim();
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    try {
      const buf = await busy('Loading page and rendering…', () => window.pdfEditor.urlToPdf(u, { pageSize, landscape, printBackground: bg }));
      closeSheet();
      const host = new URL(u).hostname.replace(/^www\./, '');
      await deliver(new Uint8Array(buf), { tab, name: `${host}.pdf`, mode: out, label: 'Webpage to PDF' });
    } catch (e) { toast(`Capture failed: ${e.message}`, { error: true }); }
  };
  return (
    <Modal title="Webpage to PDF" icon="Globe" subtitle="Loads the page in a hidden browser window and prints it to PDF." onClose={closeSheet} width={520}
      footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" icon="Globe" onClick={run} disabled={url.length < 5}>Convert</Button></>}>
      <Field label="URL"><Input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && run()} placeholder="https://example.com/article" /></Field>
      <div className="grid-2">
        <Field label="Paper"><Select value={pageSize} onChange={setPageSize} options={['A4', 'Letter', 'Legal', 'A3', 'Tabloid']} /></Field>
        <Field label="Orientation"><Select value={landscape ? 'l' : 'p'} onChange={(v) => setLandscape(v === 'l')} options={[['p', 'Portrait'], ['l', 'Landscape']]} /></Field>
      </div>
      <Checkbox label="Print background colours and images" checked={bg} onChange={setBg} />
      <Radio name="out" value={out} onChange={setOut} options={[['newTab', 'Open in new tab'], ['save', 'Save as…']]} />
      <Callout kind="info">Pages that require a login cannot be captured. Nothing else leaves your PC.</Callout>
    </Modal>
  );
}
