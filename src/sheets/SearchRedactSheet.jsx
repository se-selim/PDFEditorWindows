import React, { useCallback, useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout, Checkbox, Empty, Field, Icon, Input, Select, Tabs } from '../components/ui.jsx';
import { useStore, useActive, useActions } from '../state/store.js';
import { findRedactionTargets, marksForMatches, REDACT_PATTERNS, buildMatcher, joinItems, matchesOnPage } from '../core/redact.js';
import { parsePageRange } from '../core/util.js';
import { complete, TOOLS_SYSTEM } from '../core/ai.js';
import { PII_TYPES, chunkPages, piiPrompt, parsePii } from '../core/aiFeatures.js';

const PII_LABEL = Object.fromEntries(PII_TYPES.map(([id, label]) => [id, label.split(' (')[0]]));
const LOCAL_PROVIDERS = new Set(['ollama']);

export default function SearchRedactSheet() {
  const tab = useActive();
  const { closeSheet, toast, patchTab, setUi, goToPage, openSheet } = useActions('closeSheet', 'toast', 'patchTab', 'setUi', 'goToPage', 'openSheet');
  const ai = useStore((s) => s.settings.ai);
  const [piiTypes, setPiiTypes] = useState(() => new Set(['name', 'address', 'email', 'phone', 'id', 'account', 'dob']));
  const [aiReady, setAiReady] = useState(null);
  const [progress, setProgress] = useState('');
  const [aiNote, setAiNote] = useState('');
  useEffect(() => {
    window.pdfEditor.secretHas(`ai:${ai.provider}`)
      .then((h) => setAiReady(h || ai.provider === 'ollama' || (ai.provider === 'custom' && !ai.customRequiresKey)))
      .catch(() => setAiReady(false));
  }, [ai.provider, ai.customRequiresKey]);

  /**
   * Ask the AI which personal details are on each page, keep only what really
   * is there, then find those exact strings with the normal redaction search —
   * so every box comes from the text layer, never from the model.
   */
  const findWithAi = async (range) => {
    const types = [...piiTypes];
    if (!types.length) throw new Error('Choose at least one kind of information to look for.');
    const texts = [], itemsByPage = [];
    for (let p = 1; p <= tab.numPages; p++) {
      const included = !range || range.includes(p);
      const items = included ? (await (await tab.pdf.getPage(p)).getTextContent()).items : [];
      itemsByPage.push(items);
      texts.push(included ? joinItems(items).text : '');
    }
    if (!texts.some((t) => t.trim())) throw new Error('These pages have no text layer. Run OCR first.');
    const chunks = chunkPages(texts);
    const found = [];
    let rejected = 0, unreadable = 0;
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      setProgress(`Reading pages ${c[0].page}–${c.at(-1).page} (${i + 1} of ${chunks.length})…`);
      const reply = await complete(ai, TOOLS_SYSTEM, [{ role: 'user', content: piiPrompt(c, types) }], 8192);
      const r = parsePii(reply, texts, types);
      found.push(...r.items); rejected += r.rejected; if (r.unreadable) unreadable++;
    }
    const key = (t) => t.replace(/\s+/g, ' ');
    const typeOf = new Map(found.map((f) => [key(f.text), f.type]));
    const out = [];
    for (let p = 1; p <= tab.numPages; p++) {
      const literals = found.filter((f) => f.page === p).map((f) => f.text);
      if (!literals.length) continue;
      for (const m of matchesOnPage(itemsByPage[p - 1], buildMatcher({ mode: 'literals', literals }), { page: p })) {
        out.push({ ...m, type: typeOf.get(key(m.text)) || 'other' });
      }
    }
    const notes = [];
    if (rejected) notes.push(`${rejected} suggestion${rejected === 1 ? ' was' : 's were'} discarded because ${rejected === 1 ? 'it does' : 'they do'} not appear on the page the AI named.`);
    if (unreadable) notes.push(`${unreadable} of ${chunks.length} request${chunks.length === 1 ? '' : 's'} returned an answer that could not be read, so those pages may have been missed — run the search again.`);
    setAiNote(notes.join(' '));
    return out;
  };

  const [mode, setMode] = useState('text');
  const [query, setQuery] = useState('');
  const [patternId, setPatternId] = useState(REDACT_PATTERNS[0][0]);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [pages, setPages] = useState('');
  const [matches, setMatches] = useState(null);
  const [chosen, setChosen] = useState(new Set());
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');

  const search = useCallback(async () => {
    if (!tab?.pdf) return;
    setSearching(true); setError(''); setMatches(null); setAiNote('');
    try {
      const range = pages.trim() ? parsePageRange(pages, tab.numPages) : null;
      if (range && !range.length) throw new Error('That page range is empty.');
      const found = mode === 'ai'
        ? await findWithAi(range)
        : await findRedactionTargets(tab.pdf, {
          mode, query, patternId, caseSensitive, wholeWord,
          pages: range,
        });
      setMatches(found);
      setChosen(new Set(found.map((_, i) => i)));
      if (!found.length) toast('Nothing matched.', { error: true });
    } catch (e) {
      setError(e.message);
      setMatches([]);
    } finally { setSearching(false); setProgress(''); }
  }, [tab, mode, query, patternId, caseSensitive, wholeWord, pages, toast, piiTypes, ai]); // eslint-disable-line

  const toggle = (i) => setChosen((c) => {
    const next = new Set(c);
    if (next.has(i)) next.delete(i); else next.add(i);
    return next;
  });

  const markChosen = () => {
    const picked = (matches || []).filter((_, i) => chosen.has(i));
    if (!picked.length) return;
    const marks = marksForMatches(picked).map((m) => ({
      ...m, id: `rdx-${Math.random().toString(36).slice(2)}`, created: Date.now(),
    }));
    patchTab(tab.id, (t) => ({
      annots: [...t.annots, ...marks],
      undo: [...t.undo, { bytes: t.bytes, annots: t.annots, page: t.page, label: 'Mark for redaction' }].slice(-50),
      redo: [], dirty: true,
    }));
    setUi({ ribbonTab: 'protect' });
    closeSheet();
    toast(`${picked.length} match${picked.length === 1 ? '' : 'es'} marked — review the boxes, then Apply Redactions.`, { icon: 'check', ms: 6000 });
  };

  const totalBoxes = (matches || []).filter((_, i) => chosen.has(i)).reduce((n, m) => n + m.rects.length, 0);

  return (
    <Modal title="Find & Redact" icon="ScanSearch" width={720} tall
      subtitle="Find sensitive text across the document and mark every occurrence for redaction."
      onClose={closeSheet}
      footer={<>
        <Button icon={mode === 'ai' ? 'Sparkles' : 'Search'} loading={searching} disabled={!tab?.pdf || (mode === 'ai' && !aiReady)}
          onClick={() => (mode === 'ai' ? useStore.getState().requirePro('aiTools', search) : search())}>{mode === 'ai' ? 'Find with AI' : 'Find'}</Button>
        <span style={{ flex: 1 }} />
        <Button onClick={closeSheet}>Cancel</Button>
        <Button variant="primary" icon="EyeOff" onClick={markChosen} disabled={!chosen.size}>
          {chosen.size ? `Mark ${chosen.size} match${chosen.size === 1 ? '' : 'es'}` : 'Mark matches'}
        </Button>
      </>}>

      <Tabs value={mode} onChange={(v) => { setMode(v); setMatches(null); }}
        tabs={[['text', 'Text', 'Type'], ['pattern', 'Pattern', 'ScanSearch'], ['regex', 'Regular expression', 'Regex'], ['ai', 'Personal data (AI)', 'Sparkles']]} />

      {mode === 'ai' && <>
        <Field label="Look for">
          <div className="pii-types">
            {PII_TYPES.map(([id, label]) => (
              <Checkbox key={id} label={label} checked={piiTypes.has(id)}
                onChange={(on) => setPiiTypes((t) => { const n = new Set(t); if (on) n.add(id); else n.delete(id); return n; })} />
            ))}
          </div>
        </Field>
        {aiReady === false
          ? <Callout kind="pro">Set up an AI provider first. <Button size="sm" onClick={() => openSheet('aiSettings')}>AI settings…</Button></Callout>
          : <Callout kind={LOCAL_PROVIDERS.has(ai.provider) ? 'info' : 'warn'}>
            {LOCAL_PROVIDERS.has(ai.provider)
              ? 'The page text is read by your local model and does not leave this computer.'
              : <>The text of the selected pages — including the personal data you want to hide — is sent to <b>{ai.provider}</b>. For confidential documents, use a local model (Ollama) in AI settings.</>}
            {' '}Every suggestion is checked against the page, and nothing is marked until you choose.
          </Callout>}
        {progress && <Callout kind="info"><Icon name="Loader2" size={13} className="spin" /> {progress}</Callout>}
      </>}

      {mode === 'text' && <>
        <Field label="Find this text"><Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') search(); }} placeholder="e.g. a name, an account number" /></Field>
        <div className="row">
          <Checkbox label="Match case" checked={caseSensitive} onChange={setCaseSensitive} />
          <Checkbox label="Whole words only" checked={wholeWord} onChange={setWholeWord} />
        </div>
      </>}

      {mode === 'pattern' && <Field label="What to look for" hint="Patterns are matched case-sensitively where that matters.">
        <Select value={patternId} onChange={setPatternId} options={REDACT_PATTERNS.map(([id, label]) => [id, label])} />
      </Field>}

      {mode === 'regex' && <>
        <Field label="Regular expression" hint="JavaScript syntax. Matched globally across each page's text.">
          <Input value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') search(); }} placeholder={String.raw`\bRef-\d{6}\b`} className="mono" />
        </Field>
        <Checkbox label="Match case" checked={caseSensitive} onChange={setCaseSensitive} />
      </>}

      <Field label="Pages" hint={`Leave empty for the whole document (1–${tab?.numPages || 1}).`}>
        <Input value={pages} onChange={(e) => setPages(e.target.value)} placeholder="e.g. 1-5, 8" />
      </Field>

      {error && <Callout kind="error">{error}</Callout>}
      {aiNote && <Callout kind="info">{aiNote}</Callout>}

      {matches && matches.length > 0 && <>
        <div className="row">
          <h4 className="form-heading" style={{ margin: 0 }}>{matches.length} match{matches.length === 1 ? '' : 'es'}</h4>
          <span style={{ flex: 1 }} />
          <Button size="sm" onClick={() => setChosen(new Set(matches.map((_, i) => i)))}>Select all</Button>
          <Button size="sm" onClick={() => setChosen(new Set())}>Select none</Button>
        </div>
        <div className="match-list">
          {matches.map((m, i) => (
            <div className={`form-row ${chosen.has(i) ? 'on' : ''}`} key={`${m.page}-${i}`}>
              <Checkbox label="" checked={chosen.has(i)} onChange={() => toggle(i)} />
              <span className="form-page">p{m.page}</span>
              <span className="match-text">{m.text}</span>
              {m.type && <span className="form-flag">{PII_LABEL[m.type] || m.type}</span>}
              <span className="match-snippet grow" title={m.snippet}>{m.snippet}</span>
              {m.rects.length > 1 && <span className="form-flag">{m.rects.length} boxes</span>}
              <button className="icon-button" title="Go to this page" onClick={() => goToPage(m.page)}><Icon name="Crosshair" size={14} /></button>
            </div>
          ))}
        </div>
        <Callout kind="warn">
          Marking adds {totalBoxes} black box{totalBoxes === 1 ? '' : 'es'} you can still move or delete.
          Nothing is removed until you run <b>Apply Redactions</b> from the Protect tab.
        </Callout>
      </>}

      {matches && matches.length === 0 && !error && <Empty icon="SearchX" title="No matches" hint="Try a different pattern, or widen the page range." />}
      {!matches && !error && <Callout kind="info">
        Text is found from the document&rsquo;s text layer. Scanned pages have none until you run OCR, so
        run that first if this document is a scan.
      </Callout>}
    </Modal>
  );
}
