import React, { useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Icon } from '../components/ui.jsx';
import { useStore, useActions } from '../state/store.js';

export default function AboutSheet({ sheetId }) {
  const appInfo = useStore((s) => s.appInfo);
  const { closeSheet, openSheet } = useActions('closeSheet', 'openSheet');
  const [text, setText] = useState('');
  useEffect(() => {
    let active = true;
    setText('');
    const read = sheetId === 'privacy' ? window.pdfEditor.privacyPolicy : sheetId === 'thirdParty' ? window.pdfEditor.thirdPartyLicenses : null;
    if (read) read().then((value) => { if (active) setText(value); }).catch(() => { if (active) setText('Could not load this information. Please contact the publisher.'); });
    return () => { active = false; };
  }, [sheetId]);
  if (sheetId === 'privacy') return <Modal title="Privacy Policy" icon="Shield" onClose={closeSheet} width={720} tall footer={<Button variant="primary" onClick={closeSheet}>Close</Button>}><pre className="summary-pre">{text}</pre></Modal>;
  if (sheetId === 'thirdParty') return <Modal title="Third-Party Licences" icon="Scale" onClose={closeSheet} width={720} tall footer={<Button variant="primary" onClick={closeSheet}>Close</Button>}><pre className="summary-pre">{text}</pre></Modal>;
  return (
    <Modal title="About SKPdfEditor" icon="Info" onClose={closeSheet} width={460} footer={<><Button onClick={() => openSheet('privacy')}>Privacy</Button><Button onClick={() => openSheet('thirdParty')}>Third-party licences</Button><span style={{ flex: 1 }} /><Button variant="primary" onClick={closeSheet}>Close</Button></>}>
      <div className="about"><div className="welcome-logo"><Icon name="FileText" size={30} /></div><h2>SKPdfEditor for Windows</h2><p>Version {appInfo?.version} · Electron {appInfo?.electron}</p><p className="muted">A local-first PDF editor. No account, no telemetry — everything runs on this PC. The optional AI tools use the provider and key you choose.</p><p className="muted">© 2026 SK Systems LLC. All rights reserved.</p><Button size="sm" icon="Globe" onClick={() => window.pdfEditor.openExternal('https://se-selim.github.io/PDFEditorApp/')}>Website</Button></div>
    </Modal>
  );
}
