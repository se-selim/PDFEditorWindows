import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Icon, FileDrop, Radio } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { mergeDocuments } from '../core/pdfOps.js';
import { api, st, readPathBytes, baseName, deliver } from './common.js';

export default function MergeSheet({ initialFiles = null }) {
  const tab = useActive();
  const { closeSheet, toast, busy } = useActions('closeSheet', 'toast', 'busy');
  // files handed over from Explorer replace the default of "the open document"
  const [files, setFiles] = useState(() => (initialFiles?.length
    ? initialFiles.filter((p) => /.pdf$/i.test(p)).map((p) => ({ name: baseName(p), path: p }))
    : tab?.pdf ? [{ name: tab.name, path: tab.path, fromTab: tab.id }] : []));
  const [mode, setMode] = useState('newTab');
  const add = (paths) => setFiles((f) => [...f, ...paths.filter((p) => /\.pdf$/i.test(p)).map((p) => ({ name: baseName(p), path: p }))]);
  const move = (i, d) => setFiles((f) => { const c = [...f]; const [x] = c.splice(i, 1); c.splice(i + d, 0, x); return c; });
  const run = async () => {
    try {
      const bytes = await busy('Merging…', async () => {
        const list = [];
        for (const f of files) list.push({ bytes: f.fromTab ? await st().exportBytes(f.fromTab) : await readPathBytes(f.path) });
        return mergeDocuments(list);
      });
      closeSheet();
      await deliver(bytes, { tab, name: 'merged.pdf', mode, label: 'Merge' });
    } catch (e) { toast(`Merge failed: ${e.message}`, { error: true }); }
  };
  return (
    <Modal title="Merge PDFs" icon="GitMerge" subtitle="Combine several PDFs into one document, in the order shown." onClose={closeSheet} width={600}
      footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" icon="GitMerge" disabled={files.length < 2} onClick={run}>Merge {files.length} files</Button></>}>
      <FileDrop kind="pdf" onFiles={add} label="Add PDF files" hint="You can also drop PDFs here" />
      <div className="file-list">
        {files.map((f, i) => (
          <div key={i} className="file-row">
            <span className="file-idx">{i + 1}</span><Icon name="FileText" size={15} /><span className="file-name" title={f.path}>{f.name}</span>
            <button onClick={() => move(i, -1)} disabled={i === 0}><Icon name="ArrowUp" size={13} /></button>
            <button onClick={() => move(i, 1)} disabled={i === files.length - 1}><Icon name="ArrowDown" size={13} /></button>
            <button onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}><Icon name="X" size={13} /></button>
          </div>
        ))}
      </div>
      <Radio name="mergeMode" value={mode} onChange={setMode} options={[['newTab', 'Open in a new tab'], ['save', 'Save to a file'], ...(tab?.pdf ? [['replace', `Replace “${tab.name}”`]] : [])]} />
    </Modal>
  );
}
