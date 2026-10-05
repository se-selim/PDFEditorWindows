import React, { useEffect, useRef, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Icon, Segmented, Callout } from '../components/ui.jsx';
import { useStore, useActive, useActions } from '../state/store.js';
import { buildContext, promptBody, truncationNote, ASSISTANT_SYSTEM, complete, SCOPES } from '../core/ai.js';
import { marked } from 'marked';
import AISettingsSheet from './AISettingsSheet.jsx';
import AIContentReport from '../components/AIContentReport.jsx';

export default function AIAssistantSheet({ prompt }) {
  const tab = useActive();
  const ai = useStore((s) => s.settings.ai);
  const selectedText = useStore((s) => s.ui.selectedText);
  const { closeSheet, toast } = useActions('closeSheet', 'toast');
  const [scope, setScope] = useState(selectedText ? 'selection' : 'page');
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState(prompt || '');
  const [loading, setLoading] = useState(false);
  const [ctxInfo, setCtxInfo] = useState(null);
  const [ready, setReady] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [reportContent, setReportContent] = useState(null);
  const listRef = useRef(null);
  const checkReady = () => window.pdfEditor.secretHas(`ai:${ai.provider}`).then((h) => setReady(h || ai.provider === 'ollama' || (ai.provider === 'custom' && !ai.customRequiresKey)));
  useEffect(() => { checkReady(); }, [ai.provider, ai.customRequiresKey]); // eslint-disable-line
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [messages, loading]);
  const send = async () => {
    const q = input.trim(); if (!q || loading) return;
    setInput(''); setLoading(true);
    const next = [...messages, { role: 'user', content: q }];
    setMessages(next);
    try {
      const ctx = await buildContext(tab.pdf, scope, tab.page, selectedText);
      setCtxInfo(ctx);
      if (!ctx.text.trim()) throw new Error(scope === 'selection' ? 'Select some text on the page first (Select tool), or choose another scope.' : 'No text found in this scope. Run OCR first if this is a scanned document.');
      // First turn carries the document; later turns rely on history.
      const outbound = next.map((m, i) => (i === next.length - 1 ? { role: 'user', content: promptBody(m.content, ctx) } : m));
      const reply = await complete(ai, ASSISTANT_SYSTEM, outbound);
      setMessages([...next, { role: 'assistant', content: reply }]);
    } catch (e) { setMessages([...next, { role: 'assistant', content: `⚠️ ${e.message}`, error: true }]); }
    finally { setLoading(false); }
  };
  return (
    <><Modal title="AI Assistant" icon="Sparkles" subtitle={`${ai.provider} · ${ai.model}`} onClose={closeSheet} width={760} tall className="ai-sheet"
      footer={ready ? <div className="ai-input"><Segmented size="sm" value={scope} onChange={setScope} options={SCOPES.map((s) => [s.id, s.label])} /><textarea rows={2} value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask about the document… (Enter to send, Shift+Enter for a new line)" onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} /><Button variant="primary" icon="Send" onClick={send} loading={loading} disabled={!input.trim()}>Send</Button></div> : null}>
      {ready === false || showSettings ? <>
        {ready === false && <Callout kind="pro">Choose a provider and paste your API key to enable AI. Keys are stored encrypted and only sent to the provider you choose. Pick Ollama for a fully offline model.</Callout>}
        <AISettingsSheet embedded onDone={() => { setShowSettings(false); checkReady(); }} />
      </> : <>
        <div className="ai-messages" ref={listRef}>
          {!messages.length && <div className="ai-hello"><Icon name="Sparkles" size={28} /><p>Ask anything about <b>{tab.name}</b>. Scope: <b>{SCOPES.find((s) => s.id === scope)?.label}</b>.</p><div className="ai-chips">{['Summarise this page in 3 sentences', 'What are the key dates and numbers?', 'Explain this in plain language', 'List any action items'].map((c) => <button key={c} onClick={() => setInput(c)}>{c}</button>)}</div></div>}
          {messages.map((m, i) => <div key={i} className={`ai-msg ${m.role} ${m.error ? 'error' : ''}`}>{m.role === 'assistant' ? <div className="md" dangerouslySetInnerHTML={{ __html: marked.parse(m.content) }} /> : <div>{m.content}</div>}{m.role === 'assistant' && !m.error && <button className="ai-copy" onClick={async () => { await window.pdfEditor.clipboardWriteText(m.content); toast('Copied', { icon: 'check' }); }}><Icon name="Copy" size={12} /></button>}</div>)}
          {loading && <div className="ai-msg assistant"><Icon name="Loader2" size={16} className="spin" /> Thinking…</div>}
          {ctxInfo && truncationNote(ctxInfo) && <Callout kind="warn">{truncationNote(ctxInfo)}</Callout>}
        </div>
        <div className="ai-foot-links"><button onClick={() => setShowSettings(true)}><Icon name="Settings2" size={12} /> Provider settings</button><button onClick={() => setMessages([])} disabled={!messages.length}><Icon name="Eraser" size={12} /> Clear chat</button>{messages.some((message) => message.role === 'assistant' && !message.error) && <button onClick={() => setReportContent(messages.findLast((message) => message.role === 'assistant' && !message.error).content)}><Icon name="Flag" size={12} /> Report last response</button>}</div>
      </>}
    </Modal>{reportContent !== null && <AIContentReport content={reportContent} provider={ai.provider} model={ai.model} onClose={() => setReportContent(null)} />}</>
  );
}
