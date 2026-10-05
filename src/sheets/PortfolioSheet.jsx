import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout, Empty, Field, Icon, Input, Select } from '../components/ui.jsx';
import { useActions } from '../state/store.js';
import { createPortfolio, VIEWS } from '../core/portfolio.js';
import { formatBytes } from '../core/util.js';
import { api, baseName, readPathBytes, saveBytesAs } from './common.js';

export default function PortfolioSheet() {
  const { closeSheet, toast, busy, openBytes } = useActions('closeSheet', 'toast', 'busy', 'openBytes');
  const [files, setFiles] = useState([]);     // [{ path, name, bytes, description }]
  const [title, setTitle] = useState('Portfolio');
  const [view, setView] = useState('D');

  const add = async () => {
    const paths = await api().openFiles({ kind: 'any', multi: true, title: 'Add files to the portfolio' });
    if (!paths?.length) return;
    const next = [];
    for (const path of paths) {
      try { next.push({ path, name: baseName(path), bytes: await readPathBytes(path), description: '' }); }
      catch (e) { toast(`Skipped ${baseName(path)}: ${e.message}`, { error: true }); }
    }
    setFiles((cur) => [...cur, ...next.filter((n) => !cur.some((c) => c.name.toLowerCase() === n.name.toLowerCase()))]);
    const dupes = next.filter((n) => files.some((c) => c.name.toLowerCase() === n.name.toLowerCase()));
    if (dupes.length) toast(`${dupes.length} file${dupes.length === 1 ? ' has' : 's have'} a name already in the portfolio and ${dupes.length === 1 ? 'was' : 'were'} skipped.`, { error: true });
  };

  const create = async (open) => {
    try {
      const bytes = await busy('Building portfolio…', () => createPortfolio(files, { title: title.trim() || 'Portfolio', view }));
      const name = `${(title.trim() || 'Portfolio').replace(/[\\/:*?"<>|]+/g, ' ')}.pdf`;
      if (open) await openBytes(bytes, { name, newTab: true });
      else { const p = await saveBytesAs(bytes, { defaultPath: name }); if (!p) return; toast(`Saved ${baseName(p)}`, { icon: 'check' }); }
      closeSheet();
    } catch (e) { toast(e.message, { error: true }); }
  };

  const total = files.reduce((n, f) => n + f.bytes.length, 0);

  return (
    <Modal title="PDF Portfolio" icon="FolderArchive" width={680} tall
      subtitle="Bundle files of any type into one PDF, with a cover sheet for readers that do not support portfolios."
      onClose={closeSheet}
      footer={<>
        <Button icon="FilePlus" onClick={add}>Add files…</Button>
        <span style={{ flex: 1 }} />
        <Button onClick={closeSheet}>Cancel</Button>
        <Button icon="ExternalLink" onClick={() => create(true)} disabled={!files.length}>Create &amp; open</Button>
        <Button variant="primary" icon="Save" onClick={() => create(false)} disabled={!files.length}>Create &amp; save…</Button>
      </>}>
      <div className="row">
        <Field label="Title" className="grow"><Input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Opens as" className="grow"><Select value={view} onChange={setView} options={VIEWS} /></Field>
      </div>
      {!files.length && <Empty icon="FolderArchive" title="No files yet" hint="Add documents, spreadsheets, images, email — anything. Each keeps its original format." />}
      {files.map((f, i) => (
        <div className="form-row" key={f.path}>
          <Icon name={/\.pdf$/i.test(f.name) ? 'FileText' : 'File'} size={15} />
          <span className="form-name" style={{ minWidth: 160 }} title={f.path}>{f.name}</span>
          <Input className="grow" value={f.description} placeholder="Description (optional)"
            onChange={(e) => setFiles((fs) => fs.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
          <span className="form-type">{formatBytes(f.bytes.length)}</span>
          <button className="icon-button" onClick={() => setFiles((fs) => fs.filter((_, j) => j !== i))} title="Remove"><Icon name="Trash2" size={14} /></button>
        </div>
      ))}
      {files.length > 0 && <Callout kind="info">{files.length} file{files.length === 1 ? '' : 's'}, {formatBytes(total)} in total. Recipients open them from the attachments panel of any PDF reader.</Callout>}
    </Modal>
  );
}
