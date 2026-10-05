import React, { useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Input } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { getInfo } from '../core/pdfEngine.js';
import { setMetadata, stripMetadata } from '../core/pdfOps.js';
import { pageOp } from '../state/menuActions.js';

export default function MetadataSheet({ initial }) {
  const tab = useActive();
  const { closeSheet } = useActions('closeSheet');
  const [m, setM] = useState({ title: '', author: '', subject: '', keywords: '', creator: '', ...(initial || {}) });
  useEffect(() => { getInfo(tab.pdf).then((i) => setM((x) => ({ title: i.title, author: i.author, subject: i.subject, keywords: i.keywords, creator: i.creator, ...(initial || {}) }))); }, [tab.pdf]); // eslint-disable-line
  const f = (k) => ({ value: m[k], onChange: (e) => setM({ ...m, [k]: e.target.value }) });
  return (
    <Modal title="Document Metadata" icon="Info" onClose={closeSheet} width={520}
      footer={<><Button variant="danger-ghost" icon="Eraser" onClick={async () => { closeSheet(); await pageOp('Remove metadata', stripMetadata); }}>Remove all</Button><span style={{ flex: 1 }} /><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" onClick={async () => { closeSheet(); await pageOp('Edit metadata', (b) => setMetadata(b, m)); }}>Save</Button></>}>
      <Field label="Title"><Input autoFocus {...f('title')} /></Field>
      <Field label="Author"><Input {...f('author')} /></Field>
      <Field label="Subject"><Input {...f('subject')} /></Field>
      <Field label="Keywords" hint="Comma-separated"><Input {...f('keywords')} /></Field>
      <Field label="Creator application"><Input {...f('creator')} /></Field>
    </Modal>
  );
}
