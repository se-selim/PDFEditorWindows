import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout, Radio, FileDrop, Icon } from '../components/ui.jsx';
import { useStore, useActive, useActions } from '../state/store.js';
import { linearize, repair, check } from '../core/qpdf.js';
import { repairWithPdfLib } from '../core/pdfOps.js';
import { st, deliver, suggestName, readPathBytes, baseName } from './common.js';
import { formatBytes } from '../core/util.js';

export default function QpdfSheet({ sheetId }) {
  const isRepair = sheetId === 'repair';
  const tab = useActive();
  const helpers = useStore((s) => s.helpers);
  const { closeSheet, toast, busy, refreshHelpers } = useActions('closeSheet', 'toast', 'busy', 'refreshHelpers');
  const [mode, setMode] = useState(isRepair ? 'newTab' : 'replace');
  const [file, setFile] = useState(null);
  const [report, setReport] = useState(null);
  const source = async () => (file ? readPathBytes(file) : st().exportBytes(tab.id));
  const run = async () => {
    try {
      const src = await source();
      const bytes = await busy(isRepair ? 'Rebuilding document structure…' : 'Linearizing…', async () => {
        if (!isRepair) return linearize(src);
        if (helpers.qpdf) { try { return await repair(src); } catch (e) { console.warn('qpdf repair failed, falling back', e); } }
        return repairWithPdfLib(src);
      });
      closeSheet();
      await deliver(bytes, { tab: file ? null : tab, name: suggestName(file ? { name: baseName(file) } : tab, isRepair ? 'repaired' : 'web'), mode: file && mode === 'replace' ? 'newTab' : mode, label: isRepair ? 'Repair' : 'Web-optimize' });
      toast(isRepair ? `Repaired (${formatBytes(bytes.length)})` : `Linearized for fast web view (${formatBytes(bytes.length)})`, { icon: 'check' });
    } catch (e) { toast(`${isRepair ? 'Repair' : 'Linearize'} failed: ${e.message}`, { error: true }); }
  };
  const doCheck = async () => { try { const r = await busy('Checking…', async () => check(await source())); setReport(r); } catch (e) { toast(e.message, { error: true }); } };
  return (
    <Modal title={isRepair ? 'Repair PDF' : 'Web-Optimize (Linearize)'} icon={isRepair ? 'Wrench' : 'Zap'} onClose={closeSheet} width={540}
      subtitle={isRepair ? 'Rebuild the cross-reference table and object structure of a damaged file.' : 'Reorder objects so the first page displays before the whole file has downloaded.'}
      footer={<>{helpers.qpdf && <Button icon="Stethoscope" onClick={doCheck} disabled={!file && !tab?.pdf}>Check</Button>}<span style={{ flex: 1 }} /><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" onClick={run} disabled={(!file && !tab?.pdf) || (!isRepair && !helpers.qpdf)}>{isRepair ? 'Repair' : 'Linearize'}</Button></>}>
      {!helpers.qpdf && <Callout kind={isRepair ? 'info' : 'warn'}><b>qpdf was not found.</b> {isRepair ? 'A basic structural rewrite will be used instead.' : ''} {helpers.qpdfHint} <Button size="sm" icon="RefreshCw" onClick={refreshHelpers}>Check again</Button></Callout>}
      {isRepair && <FileDrop kind="pdf" multiple={false} onFiles={(p) => setFile(p[0])} label={file ? baseName(file) : tab?.pdf ? `Using “${tab.name}” — or choose a file that won't open` : 'Choose the damaged PDF'} />}
      {report && <div className={`log ${report.ok ? '' : 'err'}`}><div className={report.ok ? 'ok' : 'err'}><Icon name={report.ok ? 'CircleCheck' : 'TriangleAlert'} size={13} /> {report.ok ? 'No structural problems found' : 'Problems found'}</div><pre>{report.output.slice(0, 1500)}</pre></div>}
      <Radio name="mode" value={mode} onChange={setMode} options={[['replace', 'Replace current document'], ['newTab', 'Open in new tab'], ['save', 'Save as…']]} />
    </Modal>
  );
}
