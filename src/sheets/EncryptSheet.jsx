import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Input, Checkbox, Callout, Radio } from '../components/ui.jsx';
import { useStore, useActive, useActions } from '../state/store.js';
import { encrypt } from '../core/qpdf.js';
import { st, saveBytesAs, suggestName } from './common.js';

export default function EncryptSheet() {
  const tab = useActive();
  const helpers = useStore((s) => s.helpers);
  const { closeSheet, toast, busy, refreshHelpers } = useActions('closeSheet', 'toast', 'busy', 'refreshHelpers');
  const [user, setUser] = useState(''); const [user2, setUser2] = useState(''); const [owner, setOwner] = useState('');
  const [print, setPrint] = useState(true); const [copy, setCopy] = useState(true); const [annotate, setAnnotate] = useState(true); const [modify, setModify] = useState(false);
  const [bits, setBits] = useState('256');
  const run = async () => {
    if (user !== user2) return toast('Passwords do not match', { error: true });
    if (!user && !owner) return toast('Enter an open password or an owner password', { error: true });
    try {
      const bytes = await busy('Encrypting…', async () => encrypt(await st().exportBytes(tab.id), { userPassword: user, ownerPassword: owner, allowPrint: print, allowCopy: copy, allowAnnotate: annotate, allowModify: modify, bits: Number(bits), currentPassword: tab.password }));
      const p = await saveBytesAs(bytes, { defaultPath: suggestName(tab, 'protected') });
      if (p) { closeSheet(); toast('Encrypted copy saved', { icon: 'check' }); }
    } catch (e) { toast(`Encryption failed: ${e.message}`, { error: true }); }
  };
  return (
    <Modal title="Encrypt & Protect" icon="LockKeyhole" subtitle="AES-256 encryption via qpdf. The encrypted copy is saved as a new file." onClose={closeSheet} width={540}
      footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" icon="LockKeyhole" onClick={run} disabled={!helpers.qpdf}>Encrypt & save…</Button></>}>
      {!helpers.qpdf && <Callout kind="warn"><b>qpdf was not found.</b> {helpers.qpdfHint} <Button size="sm" icon="RefreshCw" onClick={refreshHelpers}>Check again</Button></Callout>}
      <Field label="Open password (required to open the document)"><Input type="password" value={user} onChange={(e) => setUser(e.target.value)} autoFocus /></Field>
      <Field label="Confirm open password"><Input type="password" value={user2} onChange={(e) => setUser2(e.target.value)} /></Field>
      <Field label="Owner password (to change permissions; defaults to the open password)"><Input type="password" value={owner} onChange={(e) => setOwner(e.target.value)} /></Field>
      <div className="grid-2">
        <Checkbox label="Allow printing" checked={print} onChange={setPrint} /><Checkbox label="Allow copying text" checked={copy} onChange={setCopy} />
        <Checkbox label="Allow annotations & forms" checked={annotate} onChange={setAnnotate} /><Checkbox label="Allow page edits" checked={modify} onChange={setModify} />
      </div>
      <Radio name="bits" value={bits} onChange={setBits} options={[['256', 'AES-256 (recommended)'], ['128', 'AES-128 (older readers)']]} />
    </Modal>
  );
}
