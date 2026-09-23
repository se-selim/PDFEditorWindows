import React, { useCallback, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout, Checkbox, Empty, Field, Icon, Input, Select, Tabs } from '../components/ui.jsx';
import { useStore, useActive } from '../state/store.js';
import { findRedactionTargets, marksForMatches, REDACT_PATTERNS } from '../core/redact.js';
import { parsePageRange } from '../core/util.js';

export default function SearchRedactSheet() {
  const tab = useActive();
  const { closeSheet, toast, patchTab, setUi, goToPage } = useStore();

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
    setSearching(true); setError(''); setMatches(null);
    try {
      const range = pages.trim() ? parsePageRange(pages, tab.numPages) : null;
      if (range && !range.length) throw new Error('That page range is empty.');
      const found = await findRedactionTargets(tab.pdf, {
        mode, query, patternId, caseSensitive, wholeWord,
        pages: range,
      });
      setMatches(found);
      setChosen(new Set(found.map((_, i) => i)));
      if (!found.length) toast('Nothing matched.', { error: true });
    } catch (e) {
      setError(e.message);
      setMatches([]);
    } finally { setSearching(false); }
  }, [tab, mode, query, patternId, caseSensitive, wholeWord, pages, toast]);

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
        <Button icon="Search" onClick={search} loading={searching} disabled={!tab?.pdf}>Find</Button>
        <span style={{ flex: 1 }} />
        <Button onClick={closeSheet}>Cancel</Button>
        <Button variant="primary" icon="EyeOff" onClick={markChosen} disabled={!chosen.size}>
          {chosen.size ? `Mark ${chosen.size} match${chosen.size === 1 ? '' : 'es'}` : 'Mark matches'}
        </Button>
      </>}>

      <Tabs value={mode} onChange={(v) => { setMode(v); setMatches(null); }}
        tabs={[['text', 'Text', 'Type'], ['pattern', 'Pattern', 'ScanSearch'], ['regex', 'Regular expression', 'Regex']]} />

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
