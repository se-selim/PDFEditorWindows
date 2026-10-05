import React, { useMemo, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Select, Radio, Row } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { marked } from 'marked';
import { deliver, api, readPathBytes, baseName } from './common.js';

const CSS = `body{font-family:'Segoe UI',Helvetica,Arial,sans-serif;font-size:12.5pt;line-height:1.55;color:#1f2937;max-width:100%;margin:0}h1,h2,h3{line-height:1.25;margin:1.3em 0 .5em}h1{font-size:2em;border-bottom:2px solid #e5e7eb;padding-bottom:.2em}h2{font-size:1.5em}h3{font-size:1.2em}code{font-family:Consolas,Menlo,monospace;background:#f3f4f6;padding:.1em .3em;border-radius:3px;font-size:.9em}pre{background:#111827;color:#e5e7eb;padding:12px 14px;border-radius:6px;overflow:auto}pre code{background:none;color:inherit}blockquote{border-left:4px solid #d1d5db;margin:1em 0;padding:.2em 1em;color:#4b5563}table{border-collapse:collapse;width:100%;margin:1em 0}th,td{border:1px solid #d1d5db;padding:6px 10px;text-align:left}th{background:#f3f4f6}img{max-width:100%}hr{border:0;border-top:1px solid #e5e7eb;margin:2em 0}a{color:#2563eb}`;

export default function MarkdownSheet() {
  const tab = useActive();
  const { closeSheet, toast, busy } = useActions('closeSheet', 'toast', 'busy');
  const [md, setMd] = useState('# Title\n\nWrite **Markdown** on the left — the preview updates live.\n\n- Lists\n- `code`\n- [links](https://example.com)\n\n| Column | Value |\n|---|---|\n| A | 1 |\n');
  const [pageSize, setPageSize] = useState('A4');
  const [out, setOut] = useState('newTab');
  const html = useMemo(() => { try { return marked.parse(md, { gfm: true, breaks: false }); } catch { return ''; } }, [md]);
  const doc = `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>${html}</body></html>`;
  const open = async () => { const [p] = (await api().openFiles({ filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }] })) || []; if (p) setMd(new TextDecoder().decode(await readPathBytes(p))); };
  const run = async () => {
    try {
      const buf = await busy('Rendering PDF…', () => window.pdfEditor.htmlToPdf(doc, { pageSize, margin: 0.7 }));
      closeSheet();
      await deliver(new Uint8Array(buf), { tab, name: 'markdown.pdf', mode: out, label: 'Markdown to PDF' });
    } catch (e) { toast(`Render failed: ${e.message}`, { error: true }); }
  };
  return (
    <Modal title="Markdown to PDF" icon="FileText" onClose={closeSheet} width={1000} tall
      footer={<><Button icon="FolderOpen" onClick={open}>Open .md…</Button><span style={{ flex: 1 }} /><Select value={pageSize} onChange={setPageSize} options={['A4', 'Letter', 'Legal']} /><Radio name="out" value={out} onChange={setOut} options={[['newTab', 'Open in tab'], ['save', 'Save as…']]} /><Button variant="primary" icon="FileText" onClick={run}>Create PDF</Button></>}>
      <div className="split-pane">
        <textarea className="input textarea mono" value={md} onChange={(e) => setMd(e.target.value)} spellCheck={false} />
        <iframe title="preview" className="md-preview" sandbox="" srcDoc={doc} />
      </div>
    </Modal>
  );
}
