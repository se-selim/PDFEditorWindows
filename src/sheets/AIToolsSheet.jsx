import React, { useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Icon, Segmented, Callout, Input, Field } from '../components/ui.jsx';
import { useStore, useActive, useActions } from '../state/store.js';
import { buildContext, promptBody, truncationNote, TOOLS_SYSTEM, complete, TASKS, SCOPES, parseMetadata, parseBookmarks } from '../core/ai.js';
import { marked } from 'marked';
import AISettingsSheet from './AISettingsSheet.jsx';
import AIContentReport from '../components/AIContentReport.jsx';
import { setMetadata, setOutline } from '../core/pdfOps.js';
import { pageOp } from '../state/menuActions.js';
import { saveBytesAs, suggestName } from './common.js';
import { parseTables, buildXlsx } from '../core/aiFeatures.js';

export default function AIToolsSheet() {
  const tab = useActive();
  const ai = useStore((s) => s.settings.ai);
  const selectedText = useStore((s) => s.ui.selectedText);
  const { closeSheet, toast, openSheet } = useActions('closeSheet', 'toast', 'openSheet');
  const [task, setTask] = useState(TASKS[0]);
  const [scope, setScope] = useState('document');
  const [input, setInput] = useState('');
  const [output, setOutput] = useState('');
  const [loading, setLoading] = useState(false);
  const [ctx, setCtx] = useState(null);
  const [ready, setReady] = useState(null);
  const [parsed, setParsed] = useState(null);
  const [reportContent, setReportContent] = useState(null);
  useEffect(() => { window.pdfEditor.secretHas(`ai:${ai.provider}`).then((h) => setReady(h || ai.provider === 'ollama' || (ai.provider === 'custom' && !ai.customRequiresKey))); }, [ai.provider, ai.customRequiresKey]);
  const run = async () => {
    setLoading(true); setOutput(''); setParsed(null);
    try {
      const c = await buildContext(tab.pdf, scope, tab.page, selectedText);
      setCtx(c);
      if (!c.text.trim()) throw new Error('No text found in this scope. Run OCR first if this is a scanned document.');
      const instruction = typeof task.instruction === 'function' ? task.instruction(input, tab.numPages) : task.instruction;
      const reply = await complete(ai, TOOLS_SYSTEM, [{ role: 'user', content: promptBody(instruction, c) }]);
      setOutput(reply);
      if (task.id === 'metadata') setParsed(parseMetadata(reply));
      if (task.id === 'bookmarks') setParsed(parseBookmarks(reply, tab.numPages));
      if (task.id === 'extractData') setParsed(parseTables(reply));
    } catch (e) { setOutput(`⚠️ ${e.message}`); }
    finally { setLoading(false); }
  };
  const saveExcel = async () => {
    const bytes = await buildXlsx(parsed);
    const p = await saveBytesAs(bytes, { defaultPath: suggestName(tab, 'tables', 'xlsx'), filters: [{ name: 'Excel workbook', extensions: ['xlsx'] }] });
    if (p) toast(`Saved ${parsed.length} table${parsed.length === 1 ? '' : 's'} to Excel`, { icon: 'check' });
  };
  const applyWrite = async () => {
    if (task.id === 'metadata' && parsed) { closeSheet(); await pageOp('AI metadata', (b) => setMetadata(b, parsed)); toast('Metadata written into the PDF', { icon: 'check' }); }
    if (task.id === 'bookmarks' && parsed?.length) { closeSheet(); await pageOp('AI bookmarks', (b) => setOutline(b, parsed.map((x) => ({ ...x, items: [] })))); toast(`${parsed.length} bookmarks added`, { icon: 'check' }); }
  };
  return (
    <><Modal title="AI Tools" icon="WandSparkles" subtitle={`${ai.provider} · ${ai.model}`} onClose={closeSheet} width={900} tall
      footer={ready ? <><Segmented size="sm" value={scope} onChange={setScope} options={SCOPES.map((s) => [s.id, s.label])} /><span style={{ flex: 1 }} />{output && !output.startsWith('⚠️') && <><Button icon="Copy" onClick={async () => { await window.pdfEditor.clipboardWriteText(output); toast('Copied', { icon: 'check' }); }}>Copy</Button><Button icon="Download" onClick={async () => { const ext = task.output === 'data' ? 'csv' : 'md'; const p = await saveBytesAs(new TextEncoder().encode(output), { defaultPath: suggestName(tab, task.id, ext), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] }); if (p) toast('Saved', { icon: 'check' }); }}>Save…</Button></>}{task.id === 'extractData' && parsed?.length > 0 && <Button variant="primary" icon="Sheet" onClick={saveExcel}>Save as Excel</Button>}{task.writes && parsed && <Button variant="primary" icon="FilePen" onClick={applyWrite}>{task.id === 'metadata' ? 'Write metadata into PDF' : `Add ${parsed.length} bookmarks`}</Button>}{(!task.writes || !parsed) && <Button variant="primary" icon="Sparkles" onClick={run} loading={loading} disabled={task.needsInput && !input.trim()}>Run {task.title}</Button>}</> : null}>
      {ready === false ? <><Callout kind="pro">Choose a provider and paste your API key to enable AI tools.</Callout><AISettingsSheet embedded onDone={() => setReady(true)} /></> : (
        <div className="ai-tools">
          <div className="ai-task-list">{TASKS.map((t) => <button key={t.id} className={`ai-task ${task.id === t.id ? 'on' : ''}`} onClick={() => { setTask(t); setOutput(''); setParsed(null); }}><Icon name={{ 'align-left': 'AlignLeft', list: 'List', 'check-square': 'SquareCheck', globe: 'Globe', 'spell-check': 'SpellCheck', lightbulb: 'Lightbulb', table: 'Table', tag: 'Tag', bookmark: 'Bookmark', file: 'FileSignature' }[t.icon] || 'Sparkles'} size={15} /><span><b>{t.title}</b><small>{t.subtitle}</small></span></button>)}</div>
          <div className="ai-task-body">
            {task.description && <Callout kind="info">{task.description}</Callout>}
            {task.needsInput && <Field label={task.needsInput}><Input value={input} onChange={(e) => setInput(e.target.value)} placeholder="e.g. Spanish" /></Field>}
            {loading && <div className="ai-msg assistant"><Icon name="Loader2" size={16} className="spin" /> Working on {ctx?.label || 'the document'}…</div>}
            {output && <div className={`ai-output ${task.output === 'data' ? 'mono' : ''}`}>{task.output === 'data' ? <pre>{output}</pre> : <div className="md" dangerouslySetInnerHTML={{ __html: marked.parse(output) }} />}</div>}
            {output && !output.startsWith('⚠️') && <Button size="sm" icon="Flag" onClick={() => setReportContent(output)}>Report response</Button>}
            {ctx && truncationNote(ctx) && <Callout kind="warn">{truncationNote(ctx)}</Callout>}
            {task.id === 'metadata' && parsed && <Callout kind="success">Title: {parsed.title} · Subject: {parsed.subject} · Keywords: {parsed.keywords}</Callout>}
            {task.id === 'extractData' && parsed && <Callout kind={parsed.length ? 'success' : 'info'}>{parsed.length ? `${parsed.length} table${parsed.length === 1 ? '' : 's'} found (${parsed.map((t) => `${t.title}: ${t.rows.length - 1} rows`).join(' · ')}).` : 'No tables were found in this scope.'}</Callout>}
            {task.id === 'bookmarks' && parsed && <Callout kind={parsed.length ? 'success' : 'warn'}>{parsed.length ? `${parsed.length} entries parsed — review above, then add.` : 'Could not parse a table of contents from the reply.'}</Callout>}
            {!output && !loading && <div className="empty small"><Icon name="WandSparkles" size={26} /><small>Pick a task and a scope, then run it. Output can be copied, saved, or (for metadata and bookmarks) written straight into the PDF.</small></div>}
          </div>
        </div>
      )}
    </Modal>{reportContent !== null && <AIContentReport content={reportContent} provider={ai.provider} model={ai.model} onClose={() => setReportContent(null)} />}</>
  );
}
