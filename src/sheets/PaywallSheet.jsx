import React from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Icon, Callout } from '../components/ui.jsx';
import { useStore, useActions } from '../state/store.js';
import { PRO_FEATURES, PRO_PITCH } from '../core/license.js';

export default function PaywallSheet({ feature }) {
  const license = useStore((s) => s.license);
  const { closeSheet, openSheet } = useActions('closeSheet', 'openSheet');
  const f = PRO_FEATURES[feature] || { title: 'This tool', pitch: '' };
  return (
    <Modal title={PRO_PITCH.headline} icon="Sparkles" onClose={closeSheet} width={520} className="paywall"
      footer={<><Button onClick={closeSheet}>Not now</Button><Button icon="KeyRound" onClick={() => openSheet('license')}>Enter licence key</Button><Button variant="primary" icon="ShoppingCart" onClick={() => window.pdfEditor.openExternal(PRO_PITCH.purchaseUrl)}>Buy Pro — {PRO_PITCH.price}</Button></>}>
      <div className="paywall-feature"><Icon name="LockKeyhole" size={20} /><div><b>{f.title}</b> is a Pro tool.<br /><span className="muted">{f.pitch}</span></div></div>
      {license.trial.started && !license.trial.active && <Callout kind="warn">Your 7-day trial has ended. Everything you made is still yours and every free tool keeps working.</Callout>}
      <ul className="pitch-list">{PRO_PITCH.bullets.map(([, t]) => <li key={t}><Icon name="Check" size={14} /> {t}</li>)}</ul>
      <p className="muted">{PRO_PITCH.reassurance} One licence covers Windows and macOS.</p>
    </Modal>
  );
}
