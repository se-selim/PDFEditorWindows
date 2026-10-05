import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Input, Callout } from '../components/ui.jsx';
import { useStore, useActive, useActions } from '../state/store.js';
import { decrypt } from '../core/qpdf.js';
import { st, saveBytesAs, suggestName } from './common.js';

export default function UnlockSheet({ pending, wrong }) {
  const tab = useActive();
  const helpers = useStore((s) => s.helpers);
  const { closeSheet, toast, busy, openBytes } = useActions('closeSheet', 'toast', 'busy', 'openBytes');
  const [pw, setPw] = useState('');
  // Mode 1: a locked file is being opened → ask for the password.
  if (pending) {
    const submit = async () => { closeSheet(); await openBytes(pending.bytes, { name: pending.name, path: pending.path, replaceTabId: pending.replaceTabId, password: pw }); };
    return (
      <Modal title="Password Required" icon="LockKeyhole" subtitle={pending.name} onClose={closeSheet} width={420}
        footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" onClick={submit} disabled={!pw}>Open</Button></>}>
        {wrong && <Callout kind="error">That password was not accepted. Try again.</Callout>}
        <Field label="This document is protected. Enter the password to open it."><Input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && pw && submit()} /></Field>
      </Modal>
    );
  }
  // Mode 2: remove protection from the open document.
  const run = async () => {
    try {
      const bytes = await busy('Removing protection…', async () => decrypt(await st().exportBytes(tab.id), pw || tab.password || ''));
      const p = await saveBytesAs(bytes, { defaultPath: suggestName(tab, 'unlocked') });
      if (p) { closeSheet(); toast('Unlocked copy saved', { icon: 'check' }); }
    } catch (e) { toast(`Unlock failed: ${e.message}`, { error: true }); }
  };
  return (
    <Modal title="Unlock PDF" icon="LockKeyholeOpen" subtitle="Saves a copy with encryption and permission restrictions removed." onClose={closeSheet} width={460}
      footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" icon="LockKeyholeOpen" onClick={run} disabled={!helpers.qpdf}>Unlock & save…</Button></>}>
      {!helpers.qpdf && <Callout kind="warn"><b>qpdf was not found.</b> {helpers.qpdfHint}</Callout>}
      {tab.password ? <Callout kind="info">The password you entered to open this file will be used.</Callout>
        : <Field label="Password (owner or open password, if any)"><Input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} /></Field>}
    </Modal>
  );
}
