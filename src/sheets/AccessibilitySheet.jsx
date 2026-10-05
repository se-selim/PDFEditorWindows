import React, { useCallback, useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout, Empty, Field, Icon, Input, Select, TextArea } from '../components/ui.jsx';
import { useStore, useActive, useActions } from '../state/store.js';
import { pageOp } from '../state/menuActions.js';
import {
  auditDocument, autoTag, setLanguage, setTitle, setDisplayDocTitle,
  listFigures, setFigureAlts, locateFigures, SEVERITY,
} from '../core/accessibility.js';
import { complete } from '../core/ai.js';
import { ALT_SYSTEM, altTextPrompt, parseAltText } from '../core/aiFeatures.js';

/** The figure's region of the page as a PNG (base64), at most ~1024 px on its long side. */
async function figureImage(pdf, loc) {
  const { renderPageToCanvas, pageText } = await import('../core/pdfEngine.js');
  const page = await pdf.getPage(loc.page);
  const [x1, y1, x2, y2] = loc.rect;
  const scale = Math.max(1, Math.min(3, 1024 / Math.max(1, x2 - x1, y2 - y1)));
  const { canvas, viewport } = await renderPageToCanvas(page, { scale, annotations: false });
  const [a, b] = viewport.convertToViewportPoint(x1, y1);
  const [c, d] = viewport.convertToViewportPoint(x2, y2);
  const left = Math.max(0, Math.floor(Math.min(a, c))), top = Math.max(0, Math.floor(Math.min(b, d)));
  const w = Math.min(canvas.width - left, Math.ceil(Math.abs(c - a))), h = Math.min(canvas.height - top, Math.ceil(Math.abs(d - b)));
  if (w < 4 || h < 4) throw new Error('This figure is too small to describe.');
  const crop = document.createElement('canvas');
  crop.width = w; crop.height = h;
  crop.getContext('2d').drawImage(canvas, left, top, w, h, 0, 0, w, h);
  return { data: crop.toDataURL('image/png').split(',')[1], context: await pageText(page) };
}
import { listFieldsDetailed, setTabOrder } from '../core/formOps.js';
import { stripExt } from './common.js';

const LANGUAGES = [
  ['en-US', 'English (United States)'], ['en-GB', 'English (United Kingdom)'], ['fr-FR', 'French'],
  ['de-DE', 'German'], ['es-ES', 'Spanish'], ['it-IT', 'Italian'], ['pt-BR', 'Portuguese (Brazil)'],
  ['nl-NL', 'Dutch'], ['pl-PL', 'Polish'], ['sv-SE', 'Swedish'], ['ar', 'Arabic'], ['bn-BD', 'Bengali'],
  ['hi-IN', 'Hindi'], ['ja-JP', 'Japanese'], ['ko-KR', 'Korean'], ['zh-CN', 'Chinese (Simplified)'],
];

const ICON = { pass: 'CircleCheck', fail: 'CircleX', warn: 'TriangleAlert', skip: 'CircleDashed' };

function CheckRow({ check, onFix, busy }) {
  return (
    <div className={`a11y-row a11y-${check.status}`}>
      <Icon name={ICON[check.status] || 'Circle'} size={16} />
      <div className="a11y-body">
        <strong>{check.title}</strong>
        <small>{check.detail}</small>
        {check.why && check.status !== SEVERITY.pass && <em>{check.why}</em>}
      </div>
      {check.fix && check.status !== SEVERITY.pass && (
        <Button size="sm" icon="Wrench" onClick={() => onFix(check.fix)} disabled={busy}>Fix</Button>
      )}
    </div>
  );
}

export default function AccessibilitySheet() {
  const tab = useActive();
  const { closeSheet, toast, busy, openSheet, replaceBytes } = useActions('closeSheet', 'toast', 'busy', 'openSheet', 'replaceBytes');
  const ai = useStore((s) => s.settings.ai);
  const [locations, setLocations] = useState([]);
  const [suggesting, setSuggesting] = useState(new Set());
  const [decorative, setDecorative] = useState(new Set());

  const [report, setReport] = useState(null);
  const [figures, setFigures] = useState([]);
  const [alts, setAlts] = useState({});
  const [lang, setLang] = useState('en-US');
  const [title, setTitleText] = useState('');
  const [working, setWorking] = useState(false);

  const run = useCallback(async () => {
    if (!tab?.bytes) return;
    try {
      const [r, f, locs] = await Promise.all([auditDocument(tab.bytes, { pdf: tab.pdf }), listFigures(tab.bytes), locateFigures(tab.bytes).catch(() => [])]);
      setReport(r);
      setFigures(f);
      setLocations(locs);
      setAlts(Object.fromEntries(f.map((x) => [x.index, x.alt])));
      if (!title) setTitleText(stripExt(tab.name || 'Document'));
    } catch (e) { toast(`Could not check this document: ${e.message}`, { error: true }); }
  }, [tab?.bytes, tab?.pdf, tab?.name, title, toast]);

  useEffect(() => { run(); }, [run]);

  /** Apply a fix to the document, then re-run the audit against the new bytes. */
  const apply = async (label, produce) => {
    setWorking(true);
    try {
      await busy(label, () => replaceBytes(tab.id, produce, { label }));
      toast(`${label} — done`, { icon: 'check' });
    } catch (e) {
      toast(`${label} failed: ${e.message}`, { error: true });
    } finally { setWorking(false); }
  };

  const onFix = async (fix) => {
    if (fix === 'autoTag') {
      let result = null;
      try {
        await apply('Tag document', async (b) => { result = await autoTag(b); return result.bytes; });
      } catch (e) {
        if (e.code !== 'NOTHING_TO_TAG') throw e;
      }
      if (result) {
        toast(result.pagesSkipped
          ? `Tagged ${result.elements} elements on ${result.pagesTagged} pages; ${result.pagesSkipped} page${result.pagesSkipped === 1 ? '' : 's'} had nothing taggable.`
          : `Tagged ${result.elements} elements across ${result.pagesTagged} page${result.pagesTagged === 1 ? '' : 's'}.`,
        { icon: 'check', ms: 6000 });
      }
      return;
    }
    if (fix === 'setLanguage') return apply('Set language', (b) => setLanguage(b, lang));
    if (fix === 'setTitle') return apply('Set title', (b) => setTitle(b, title));
    if (fix === 'setDisplayDocTitle') return apply('Show title', (b) => setDisplayDocTitle(b, true));
    if (fix === 'setTabOrder') {
      return apply('Set tab order', async (b) => {
        const fields = await listFieldsDetailed(b);
        const pages = [...new Set(fields.map((f) => f.page))];
        let out = b;
        for (const p of pages) {
          const onPage = fields.filter((f) => f.page === p).sort((a, c) => {
            const ay = a.rect?.[3] ?? 0, cy = c.rect?.[3] ?? 0;
            if (Math.abs(ay - cy) > 8) return cy - ay;
            return (a.rect?.[0] ?? 0) - (c.rect?.[0] ?? 0);
          });
          out = await setTabOrder(out, p - 1, onPage.map((f) => f.name));
        }
        return out;
      });
    }
    if (fix === 'ocr') { closeSheet(); openSheet('ocr'); return; }
    if (fix === 'altText') { document.querySelector('.a11y-alt')?.scrollIntoView({ behavior: 'smooth' }); return; }
    return undefined;
  };

  /** Describe figures with the AI provider; results only fill the fields for review. */
  const suggest = (indexes) => useStore.getState().requirePro('aiTools', async () => {
    const ready = await window.pdfEditor.secretHas(`ai:${ai.provider}`).catch(() => false);
    if (!ready && ai.provider !== 'ollama' && !(ai.provider === 'custom' && !ai.customRequiresKey)) { openSheet('aiSettings'); return; }
    let failed = 0;
    for (const i of indexes) {
      const loc = locations[i];
      if (!loc?.rect) { failed++; continue; }
      setSuggesting((s) => new Set(s).add(i));
      try {
        const { data, context } = await figureImage(tab.pdf, loc);
        const reply = await complete(ai, ALT_SYSTEM, [{ role: 'user', content: [{ type: 'image', mediaType: 'image/png', data }, { type: 'text', text: altTextPrompt(context) }] }], 1024);
        const { alt, decorative: deco } = parseAltText(reply);
        setAlts((a) => ({ ...a, [i]: alt }));
        setDecorative((d) => { const n = new Set(d); if (deco) n.add(i); else n.delete(i); return n; });
      } catch (e) {
        failed++;
        toast(`Figure ${i + 1}: ${e.message}`, { error: true, ms: 6000 });
      } finally { setSuggesting((s) => { const n = new Set(s); n.delete(i); return n; }); }
    }
    if (!failed && indexes.length > 1) toast('Suggestions filled in — review them, then save.', { icon: 'check' });
  });

  const saveAlts = async () => {
    await apply('Set alternative text', async (b) => (await setFigureAlts(b, alts)).bytes);
  };

  const fixAllSimple = async () => {
    await apply('Accessibility fixes', async (b) => {
      let out = b;
      const r = await auditDocument(out);
      const failing = new Set(r.checks.filter((c) => c.status === SEVERITY.fail).map((c) => c.id));
      if (failing.has('tagged')) out = (await autoTag(out)).bytes;
      if (failing.has('lang')) out = await setLanguage(out, lang);
      if (failing.has('title')) out = await setTitle(out, title);
      else if (failing.has('displayDocTitle')) out = await setDisplayDocTitle(out, true);
      return out;
    });
  };

  const missingAlt = figures.filter((f) => !f.hasAlt).length;

  return (
    <Modal title="Accessibility" icon="Accessibility" width={720} tall
      subtitle="Check this document against what screen readers and PDF/UA need, and fix what can be fixed automatically."
      onClose={closeSheet}
      footer={<>
        <Button icon="RefreshCw" onClick={run} disabled={working}>Re-check</Button>
        <span style={{ flex: 1 }} />
        <Button onClick={closeSheet}>Close</Button>
        <Button variant="primary" icon="Wand" onClick={fixAllSimple} loading={working}
          disabled={!report || report.failed === 0}>Fix what can be fixed</Button>
      </>}>

      {!report && <Empty icon="Loader2" title="Checking…" />}

      {report && <>
        <Callout kind={report.failed ? 'warn' : 'success'}>
          <b>{report.passed} of {report.total} checks pass.</b>
          {report.failed > 0 && ` ${report.failed} need attention.`}
          {report.warnings > 0 && ` ${report.warnings} advisory.`}
        </Callout>

        <div className="row">
          <Field label="Document language" className="grow"><Select value={lang} onChange={setLang} options={LANGUAGES} /></Field>
          <Field label="Document title" className="grow"><Input value={title} onChange={(e) => setTitleText(e.target.value)} placeholder="What this document is" /></Field>
        </div>

        {report.checks.map((c) => <CheckRow key={c.id} check={c} onFix={onFix} busy={working} />)}

        {figures.length > 0 && <div className="a11y-alt">
          <h4 className="form-heading">Alternative text — {figures.length} figure{figures.length === 1 ? '' : 's'}{missingAlt ? `, ${missingAlt} missing` : ''}</h4>
          <Callout kind="info">
            Describe what each image conveys. If an image is purely decorative, leave it empty and mark it
            as an artifact in a full remediation pass.
          </Callout>
          <div className="row">
            <Button size="sm" icon="Sparkles" disabled={working || suggesting.size > 0 || !figures.some((f) => !alts[f.index] && locations[f.index]?.rect)}
              onClick={() => suggest(figures.filter((f) => !alts[f.index] && locations[f.index]?.rect).map((f) => f.index))}>
              Suggest all missing with AI
            </Button>
            <small className="muted">Each figure's image and its page text are sent to {ai.provider}. Suggestions fill the fields; nothing is saved until you do.</small>
          </div>
          {figures.map((f) => (
            <Field key={f.index} label={`Figure ${f.index + 1}${locations[f.index]?.page ? ` (page ${locations[f.index].page})` : ''}${f.hasAlt ? '' : ' — no description'}${decorative.has(f.index) ? ' — looks decorative' : ''}`}>
              <div className="alt-row">
                <TextArea rows={2} value={alts[f.index] ?? ''} placeholder="e.g. Bar chart showing revenue rising from 2024 to 2026"
                  onChange={(e) => setAlts((a) => ({ ...a, [f.index]: e.target.value }))} />
                <Button size="sm" icon="Sparkles" loading={suggesting.has(f.index)} disabled={!locations[f.index]?.rect || working}
                  title={locations[f.index]?.rect ? 'Describe this figure with AI' : 'This figure could not be located on its page'}
                  onClick={() => suggest([f.index])}>Suggest</Button>
              </div>
            </Field>
          ))}
          <Button icon="Check" onClick={saveAlts} disabled={working}>Save alternative text</Button>
        </div>}

        <Callout kind="info">
          These checks cover the failures behind most remediation work. They are not a full PDF/UA
          conformance claim — for that, run the file through a dedicated validator. Automatic tagging
          infers structure from layout, so heading levels and reading order are worth a human review.
        </Callout>
      </>}
    </Modal>
  );
}
