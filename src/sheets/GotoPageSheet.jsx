import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Input } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';

export default function GotoPageSheet() {
  const tab = useActive();
  const { closeSheet, goToPage } = useActions('closeSheet', 'goToPage');
  const [v, setV] = useState(String(tab.page));
  const go = () => { const n = parseInt(v, 10); if (n >= 1 && n <= tab.numPages) { goToPage(n); closeSheet(); } };
  return (
    <Modal title="Go to Page" icon="Hash" onClose={closeSheet} width={340} footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" onClick={go}>Go</Button></>}>
      <Field label={`Page number (1–${tab.numPages})`}><Input autoFocus type="number" min={1} max={tab.numPages} value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} /></Field>
    </Modal>
  );
}
