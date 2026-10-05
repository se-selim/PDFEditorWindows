import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Select, Input, Radio, Callout, Progress } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { recognizePage, LANGUAGES } from '../core/ocr.js';
import { addTextLayer } from '../core/pdfOps.js';
import { st, saveBytesAs, suggestName, api } from './common.js';
import { parsePageRange } from '../core/util.js';

export default function OcrSheet() {
  const tab = useActive();
  const { closeSheet, toast, replaceBytes, busy } = useActions('closeSheet', 'toast', 'replaceBytes', 'busy');
  const [lang, setLang] = useState('eng');
  const [pages, setPages] = useState(String(tab.page));
  const [output, setOutput] = useState('layer');
  const [prog, setProg] = useState(null);
  const [text, setText] = useState('');
  const [running, setRunning] = useState(false);
  const run = async () => {
    const list = parsePageRange(pages, tab.numPages);
    if (!list.length) return toast('Enter a valid page range', { error: true });
    setRunning(true); setText('');
    try {
      await busy('Recognising text…', async (update) => {
        let bytes = await st().exportBytes(tab.id);
        let all = '';
        for (let i = 0; i < list.length; i++) {
          update(`Recognising page ${list[i]} (${i + 1}/${list.length})…`, i / list.length);
          const p = list[i];
          setProg({ label: `Page ${p} (${i + 1}/${list.length}) — loading engine…`, value: i / list.length });
          const r = await recognizePage(tab.pdf, p, { lang, signal: update.signal, onProgress: (s, v) => {
            if (update.signal.aborted) return;
            update(`Page ${p} — ${s}`, (i + (v || 0)) / list.length);
            setProg({ label: `Page ${p} (${i + 1}/${list.length}) — ${s}`, value: (i + (v || 0)) / list.length });
          } });
          all += (i ? '\n\n' : '') + `--- Page ${p} ---\n${r.text.trim()}`;
          if (output === 'layer') bytes = await addTextLayer(bytes, p - 1, r.words, r.scale, r.height);
        }
        setText(all); setProg(null);
        if (output === 'layer') { await replaceBytes(tab.id, bytes, { label: 'OCR text layer', signal: update.signal }); toast(`Searchable text added to ${list.length} page${list.length === 1 ? '' : 's'}`, { icon: 'check' }); }
      }, { cancellable: true });
    } catch (e) { toast(`OCR failed: ${e.message}`, { error: true }); setProg(null); }
    finally { setRunning(false); }
  };
  return (
    <Modal title="OCR — Recognise Text" icon="ScanText" subtitle="Runs Tesseract locally. English is bundled; other languages download once on first use." onClose={closeSheet} width={640} tall
      footer={<><Button onClick={closeSheet}>Close</Button>{text && <><Button icon="Copy" onClick={async () => { await api().clipboardWriteText(text); toast('Copied', { icon: 'check' }); }}>Copy text</Button><Button icon="Download" onClick={async () => { const p = await saveBytesAs(new TextEncoder().encode(text), { defaultPath: suggestName(tab, 'ocr', 'txt'), filters: [{ name: 'Text', extensions: ['txt'] }] }); if (p) toast('Saved', { icon: 'check' }); }}>Save .txt</Button></>}<Button variant="primary" icon="ScanText" onClick={run} loading={running}>Recognise</Button></>}>
      <div className="grid-2"><Field label="Language"><Select value={lang} onChange={setLang} options={LANGUAGES} /></Field><Field label="Pages"><Input value={pages} onChange={(e) => setPages(e.target.value)} placeholder={`1-${tab.numPages}`} /></Field></div>
      <Radio name="out" vertical value={output} onChange={setOutput} options={[['layer', 'Make the PDF searchable', 'Adds an invisible text layer over the scanned image so text can be selected, searched and copied'], ['text', 'Extract text only', 'Show the recognised text below to copy or save']]} />
      {prog && <Progress label={prog.label} value={prog.value} />}
      {text && <pre className="summary-pre">{text}</pre>}
      {!text && !prog && <Callout kind="info">Best results on 200–300 dpi scans. Photos of documents work too. Larger page ranges take proportionally longer.</Callout>}
    </Modal>
  );
}
