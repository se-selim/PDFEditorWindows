import React, { useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { getInfo, parsePdfDate } from '../core/pdfEngine.js';
import { formatBytes } from '../core/util.js';

export default function PropertiesSheet() {
  const tab = useActive();
  const { closeSheet, openSheet } = useActions('closeSheet', 'openSheet');
  const [info, setInfo] = useState(null);
  useEffect(() => { getInfo(tab.pdf).then(setInfo); }, [tab.pdf]);
  const rows = info ? [
    ['File', tab.name], ['Location', tab.path || '(unsaved)'], ['Size', formatBytes(tab.fileSize)], ['Pages', tab.numPages],
    ['Page size', `${(info.pageSize.width / 72 * 25.4).toFixed(0)} × ${(info.pageSize.height / 72 * 25.4).toFixed(0)} mm (${(info.pageSize.width / 72).toFixed(2)} × ${(info.pageSize.height / 72).toFixed(2)} in)`],
    ['Title', info.title], ['Author', info.author], ['Subject', info.subject], ['Keywords', info.keywords], ['Creator', info.creator], ['Producer', info.producer],
    ['Created', parsePdfDate(info.created)?.toLocaleString() || ''], ['Modified', parsePdfDate(info.modified)?.toLocaleString() || ''],
    ['PDF version', info.version], ['Fast web view', info.linearized ? 'Yes' : 'No'], ['Forms', info.acroForm ? (info.xfa ? 'AcroForm + XFA' : 'AcroForm') : 'None'], ['Encrypted', tab.password ? 'Yes (opened with password)' : 'No'],
  ] : [];
  return (
    <Modal title="Document Properties" icon="Info" onClose={closeSheet} width={560}
      footer={<><Button icon="Pencil" onClick={() => openSheet('metadata')}>Edit metadata</Button><span style={{ flex: 1 }} /><Button variant="primary" onClick={closeSheet}>Close</Button></>}>
      <table className="props"><tbody>{rows.map(([k, v]) => <tr key={k}><th>{k}</th><td>{String(v ?? '') || <span className="muted">—</span>}</td></tr>)}</tbody></table>
    </Modal>
  );
}
