import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Icon, FileDrop, Field, Select, Callout, Checkbox } from '../components/ui.jsx';
import { useStore, useActive, useActions } from '../state/store.js';
import { api, st, baseName, stripExt } from './common.js';
import { runHelper } from '../core/tasks.js';

const TO_PDF = ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'html', 'htm', 'epub', 'svg', 'md', 'csv', 'jpg', 'jpeg', 'png', 'tif', 'tiff'];
const FROM_PDF = [['docx', 'Word (.docx)', 'docx:MS Word 2007 XML'], ['odt', 'OpenDocument Text (.odt)', 'odt:writer8'], ['rtf', 'Rich Text (.rtf)', 'rtf:Rich Text Format'], ['html', 'HTML (.html)', 'html:HTML (StarWriter)'], ['txt', 'Plain text (.txt)', 'txt:Text (encoded):UTF8'], ['epub', 'EPUB (.epub)', 'epub:EPUB'], ['pptx', 'PowerPoint (.pptx)', 'pptx:Impress MS PowerPoint 2007 XML'], ['png', 'PNG image (first page)', 'png:writer_png_Export']];

export default function ConvertSheet({ initialFiles = null }) {
  const tab = useActive();
  const helpers = useStore((s) => s.helpers);
  const { closeSheet, toast, busy, openPath, refreshHelpers } = useActions('closeSheet', 'toast', 'busy', 'openPath', 'refreshHelpers');
  const [files, setFiles] = useState(() => (initialFiles?.length ? initialFiles : tab?.path ? [tab.path] : []));
  const [target, setTarget] = useState('docx');
  const [pdfa, setPdfa] = useState(false);
  const [openAfter, setOpenAfter] = useState(true);
  const [log, setLog] = useState([]);
  const allPdf = files.length && files.every((f) => /\.pdf$/i.test(f));
  const run = async () => {
    const dir = await api().chooseFolder({ title: 'Choose an output folder' });
    if (!dir) return;
    const results = [];
    try {
      await busy('Converting with LibreOffice…', async (update) => {
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          update(`Converting ${baseName(f)} (${i + 1}/${files.length})…`, i / files.length);
          const isPdf = /\.pdf$/i.test(f);
          let filter, ext;
          if (isPdf) { const t = FROM_PDF.find((x) => x[0] === target); filter = t[2]; ext = t[0]; }
          else { filter = pdfa ? 'pdf:writer_pdf_Export:{"SelectPdfVersion":{"type":"long","value":"1"}}' : 'pdf'; ext = 'pdf'; }
          const args = [];
          // PDF import filter depends on the target application: Impress for
          // slide output, Writer for everything else. The wrong one yields an
          // empty file, so pick explicitly rather than relying on a default.
          if (isPdf) args.push(ext === 'pptx' ? '--infilter=impress_pdf_import' : '--infilter=writer_pdf_import');
          args.push('--convert-to', filter, '--outdir', dir, f);
          try {
            const staging = await api().tempDir();
            try {
              args[args.indexOf('--outdir') + 1] = staging;
              await runHelper(api(), 'soffice', args, {}, update.signal);
              // LibreOffice exits 0 even when a filter rejects the document, so
              // confirm the file is really there before reporting success.
              const staged = await api().pathJoin(staging, `${stripExt(baseName(f))}.${ext}`);
              const info = await api().stat(staged);
              if (!info.exists || !info.size) throw new Error('LibreOffice produced no output for this file (unsupported content or filter).');
              const out = await api().pathJoin(dir, `${stripExt(baseName(f))}.${ext}`);
              if (out.toLowerCase() === f.toLowerCase()) throw new Error('Choose a different output folder to preserve the source file.');
              const bytes = await api().readFile(staged);
              update.checkpoint();
              await api().writeFile(out, bytes);
              results.push({ f, ok: true, out });
            } finally { await api().remove(staging); }
          } catch (e) { update.checkpoint(); results.push({ f, ok: false, err: e.message }); }
        }
      }, { cancellable: true });
      setLog(results);
      const ok = results.filter((r) => r.ok);
      toast(`${ok.length} of ${results.length} files converted`, { icon: ok.length ? 'check' : undefined, error: !ok.length });
      if (ok.length) {
        if (openAfter && ok.length === 1 && ok[0].out.endsWith('.pdf')) { closeSheet(); openPath(ok[0].out); }
        else api().openPath(dir);
      }
    } catch (e) { setLog(results); toast(`Conversion failed: ${e.message}`, { error: true }); }
  };
  return (
    <Modal title="Convert Documents" icon="ArrowLeftRight" subtitle="Office ↔ PDF using LibreOffice. Word, Excel, PowerPoint, ODF, RTF, HTML, EPUB, Markdown, images → PDF, and PDF → Word/ODT/RTF/HTML/EPUB." onClose={closeSheet} width={620}
      footer={<><Button onClick={closeSheet}>Close</Button><Button variant="primary" icon="ArrowLeftRight" onClick={run} disabled={!files.length || !helpers.soffice}>Convert {files.length || ''}</Button></>}>
      {!helpers.soffice && <Callout kind="warn"><b>LibreOffice was not found.</b> {helpers.sofficeHint} <Button size="sm" onClick={refreshHelpers} icon="RefreshCw">Check again</Button></Callout>}
      <FileDrop kind="office" onFiles={(p) => setFiles((f) => [...new Set([...f, ...p])])} label="Add documents to convert" hint={`Supported: ${TO_PDF.slice(0, 9).join(', ')}, … and PDF`} />
      <div className="file-list">
        {files.map((f, i) => <div key={f} className="file-row"><Icon name={/\.pdf$/i.test(f) ? 'FileText' : 'File'} size={15} /><span className="file-name" title={f}>{baseName(f)}</span><button onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}><Icon name="X" size={13} /></button></div>)}
      </div>
      {allPdf ? <Field label="Convert PDF to"><Select value={target} onChange={setTarget} options={FROM_PDF.map((x) => [x[0], x[1]])} /></Field>
        : files.length > 0 && <Checkbox label="Export as PDF/A-1b (archival)" checked={pdfa} onChange={setPdfa} />}
      {files.length > 0 && !allPdf && <Checkbox label="Open the converted PDF when done" checked={openAfter} onChange={setOpenAfter} />}
      {log.length > 0 && <div className="log">{log.map((r, i) => <div key={i} className={r.ok ? 'ok' : 'err'}><Icon name={r.ok ? 'CircleCheck' : 'CircleX'} size={13} /> {baseName(r.f)}{r.ok ? '' : ` — ${r.err.split('\n')[0]}`}</div>)}</div>}
    </Modal>
  );
}
