import React, { useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Select, Field } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { getAnnotationsList } from '../core/pdfEngine.js';
import { saveBytesAs, suggestName, api } from './common.js';
import { escapeHtml } from '../core/util.js';

export default function AnnotSummarySheet() {
  const tab = useActive();
  const { closeSheet, toast } = useActions('closeSheet', 'toast');
  const [list, setList] = useState([]);
  const [fmt, setFmt] = useState('md');
  useEffect(() => { getAnnotationsList(tab.pdf).then((ex) => setList([...tab.annots.map((a) => ({ page: a.page, subtype: a.type, contents: a.text || a.contents || '', author: a.author, modified: new Date(a.created).toISOString() })), ...ex].sort((a, b) => a.page - b.page))); }, [tab]);
  const text = () => {
    if (fmt === 'csv') return 'page,type,author,date,contents\n' + list.map((a) => [a.page, a.subtype, a.author, a.modified, a.contents].map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    if (fmt === 'html') return `<!doctype html><meta charset="utf-8"><title>Annotations — ${escapeHtml(tab.name)}</title><style>body{font-family:Segoe UI,sans-serif;max-width:800px;margin:30px auto}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top}</style><h1>${escapeHtml(tab.name)}</h1><table><tr><th>Page</th><th>Type</th><th>Author</th><th>Contents</th></tr>${list.map((a) => `<tr><td>${a.page}</td><td>${escapeHtml(a.subtype)}</td><td>${escapeHtml(a.author)}</td><td>${escapeHtml(a.contents)}</td></tr>`).join('')}</table>`;
    let out = `# Annotations — ${tab.name}\n\n${list.length} annotations\n`;
    let last = 0;
    for (const a of list) { if (a.page !== last) { out += `\n## Page ${a.page}\n\n`; last = a.page; } out += `- **${a.subtype}**${a.author ? ` (${a.author})` : ''}${a.contents ? `: ${a.contents}` : ''}\n`; }
    return out;
  };
  return (
    <Modal title="Annotation Summary" icon="ClipboardList" subtitle={`${list.length} annotations in ${tab.name}`} onClose={closeSheet} width={640} tall
      footer={<><Field inline label="Format"><Select value={fmt} onChange={setFmt} options={[['md', 'Markdown'], ['csv', 'CSV'], ['html', 'HTML']]} /></Field><span style={{ flex: 1 }} /><Button icon="Copy" onClick={async () => { await api().clipboardWriteText(text()); toast('Copied', { icon: 'check' }); }}>Copy</Button><Button variant="primary" icon="Download" onClick={async () => { const p = await saveBytesAs(new TextEncoder().encode(text()), { defaultPath: suggestName(tab, 'annotations', fmt), filters: [{ name: fmt.toUpperCase(), extensions: [fmt] }] }); if (p) toast('Saved', { icon: 'check' }); }}>Save…</Button></>}>
      <pre className="summary-pre">{text()}</pre>
    </Modal>
  );
}
