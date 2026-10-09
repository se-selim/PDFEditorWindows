import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, TextArea, Callout, Icon } from '../components/ui.jsx';
import { useStore, useActions } from '../state/store.js';
import { PRO_PITCH } from '../core/license.js';

export default function LicenseSheet() {
  const license = useStore((s) => s.license);
  const { closeSheet, toast, refreshLicense } = useActions('closeSheet', 'toast', 'refreshLicense');
  const [key, setKey] = useState('');
  const [err, setErr] = useState('');
  const activate = async () => {
    const r = await window.pdfEditor.licenseActivate(key);
    if (!r.ok) { setErr(r.error); return; }
    await refreshLicense(); setErr(''); setKey('');
    toast(`Pro activated for ${r.license.email}`, { icon: 'sparkles', ms: 5000 });
  };
  const l = license.license;
  return (
    <Modal title="Licence" icon="BadgeCheck" onClose={closeSheet} width={540} footer={<><Button variant="primary" onClick={closeSheet}>Done</Button></>}>
      {l ? <>
        <Callout kind="success"><b>SKPdfEditor Pro is active.</b><br />Licensed to {l.email} · order {l.orderId} · {l.seats} machines · covers version {l.maxMajorVersion}.x</Callout>
        <p className="muted">Licences are verified offline with an Ed25519 signature. There is no licence server, so Pro keeps working without a network.</p>
        <Button variant="danger-ghost" icon="LogOut" onClick={async () => { await window.pdfEditor.licenseDeactivate(); await refreshLicense(); toast('Licence removed from this PC'); }}>Remove licence from this PC</Button>
      </> : <>
        {license.trial.active ? <Callout kind="pro"><b>Pro trial</b> — {license.trial.daysRemaining} day{license.trial.daysRemaining === 1 ? '' : 's'} left. Every tool is unlocked until {new Date(license.trial.expiresAt).toLocaleDateString()}.</Callout>
          : license.trial.started ? <Callout kind="warn">Your 7-day trial has ended. Reading, annotating and page management stay free forever.</Callout>
          : <Callout kind="info">Free tier. A 7-day Pro trial starts the first time you use a Pro tool — no card, no account.</Callout>}
        <div className="pitch"><h3>{PRO_PITCH.headline} — {PRO_PITCH.price}</h3><ul>{PRO_PITCH.bullets.map(([, t]) => <li key={t}><Icon name="Check" size={14} /> {t}</li>)}</ul><p className="muted">{PRO_PITCH.reassurance}</p><Button variant="primary" icon="ShoppingCart" onClick={() => window.pdfEditor.openExternal(PRO_PITCH.purchaseUrl)}>Buy Pro</Button></div>
        <Field label="Already have a key? Paste it here (including the PDFED1. prefix)"><TextArea rows={3} value={key} onChange={(e) => { setKey(e.target.value); setErr(''); }} placeholder="PDFED1.…" className="mono" /></Field>
        {err && <Callout kind="error">{err}</Callout>}
        {license.licenseError && !err && <Callout kind="error">Saved key problem: {license.licenseError}</Callout>}
        <Button variant="primary" icon="KeyRound" onClick={activate} disabled={!key.trim()}>Activate</Button>
        {license.usingDevKey && <p className="muted small">Development build: licences signed with the development key are accepted.</p>}
      </>}
    </Modal>
  );
}
