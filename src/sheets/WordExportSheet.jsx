import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Radio, Checkbox, Callout } from '../components/ui.jsx';
import { useStore, useActive, useActions } from '../state/store.js';
import { pageLines } from '../core/pdfEngine.js';
import { toMarkdown, toHtml, toRtf, toPlainText, toDocx } from '../core/textExport.js';
import { saveBytesAs, suggestName, stripExt, api } from './common.js';

const FORMATS = [['docx', 'Word (.docx)', 'Real Word document with headings and lists'], ['md', 'Markdown (.md)', 'Clean text with formatting — great for notes apps & GitHub'], ['rtf', 'Rich Text (.rtf)', 'Opens in Word, WordPad, Pages'], ['html', 'HTML (.html)', 'Web-ready with structure and basic styling'], ['txt', 'Plain text (.txt)', 'Raw extracted text, no styling']];

export default function WordExportSheet() {
  const tab = useActive();
  const helpers = useStore((s) => s.helpers);
  const { closeSheet, toast, busy, openSheet } = useActions('closeSheet', 'toast', 'busy', 'openSheet');
  const [fmt, setFmt] = useState('docx');
  const [breaks, setBreaks] = useState(true);
  const run = async () => {
    try {
      const bytes = await busy('Extracting text…', async (update) => {
        const pages = [];
        for (let i = 1; i <= tab.numPages; i++) { update(`Reading page ${i}/${tab.numPages}…`, i / tab.numPages); pages.push(await pageLines(await tab.pdf.getPage(i))); }
        const title = stripExt(tab.name);
        if (fmt === 'docx') return toDocx(pages, title);
        const text = fmt === 'md' ? toMarkdown(pages, { pageBreaks: breaks }) : fmt === 'html' ? toHtml(pages, title) : fmt === 'rtf' ? toRtf(pages) : toPlainText(pages);
        return new TextEncoder().encode(text);
      });
      const p = await saveBytesAs(bytes, { defaultPath: suggestName(tab, '', fmt), filters: [{ name: FORMATS.find((f) => f[0] === fmt)[1], extensions: [fmt] }] });
      if (p) { closeSheet(); toast(`Exported ${p.split(/[\\/]/).pop()}`, { icon: 'check' }); }
    } catch (e) { toast(`Export failed: ${e.message}`, { error: true }); }
  };
  return (
    <Modal title="Export to Word / Text" icon="FileType" subtitle="Rebuilds the document text with headings, paragraphs and lists detected from font sizes." onClose={closeSheet} width={560}
      footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" icon="Download" onClick={run}>Export…</Button></>}>
      <Radio name="fmt" vertical value={fmt} onChange={setFmt} options={FORMATS} />
      {fmt === 'md' && <Checkbox label="Insert a horizontal rule between pages" checked={breaks} onChange={setBreaks} />}
      <Callout kind="info">For layout-faithful conversion (columns, tables, images) use <b>Convert Documents</b>{helpers.soffice ? '' : ' after installing LibreOffice'}. <Button size="sm" onClick={() => openSheet('convert')}>Open</Button></Callout>
    </Modal>
  );
}
