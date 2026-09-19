import React, { useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Icon } from '../components/ui.jsx';
import { useStore } from '../state/store.js';

export default function AboutSheet({ sheetId }) {
  const appInfo = useStore((s) => s.appInfo);
  const { closeSheet, openSheet } = useStore();
  const [text, setText] = useState('');
  useEffect(() => { if (sheetId === 'thirdParty') window.pdfEditor.thirdPartyLicenses().then(setText); }, [sheetId]);
  if (sheetId === 'thirdParty') return <Modal title="Third-Party Licences" icon="Scale" onClose={closeSheet} width={720} tall footer={<Button variant="primary" onClick={closeSheet}>Close</Button>}><pre className="summary-pre">{text}</pre></Modal>;
  return (
    <Modal title="About PDF Editor" icon="Info" onClose={closeSheet} width={460} footer={<><Button onClick={() => openSheet('thirdParty')}>Third-party licences</Button><span style={{ flex: 1 }} /><Button variant="primary" onClick={closeSheet}>Close</Button></>}>
      <div className="about"><div className="welcome-logo"><Icon name="FileText" size={30} /></div><h2>PDF Editor for Windows</h2><p>Version {appInfo?.version} · Electron {appInfo?.electron}</p><p className="muted">A local-first PDF editor. No account, no telemetry — everything runs on this PC. The optional AI tools use the provider and key you choose.</p><p className="muted">© 2026 SK Systems LLC. All rights reserved.</p><Button size="sm" icon="Globe" onClick={() => window.pdfEditor.openExternal('https://se-selim.github.io/PDFEditorApp/')}>Website</Button></div>
    </Modal>
  );
}
