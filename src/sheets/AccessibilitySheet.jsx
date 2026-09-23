import React, { useCallback, useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout, Empty, Field, Icon, Input, Select, TextArea } from '../components/ui.jsx';
import { useStore, useActive } from '../state/store.js';
import { pageOp } from '../state/menuActions.js';
import {
  auditDocument, autoTag, setLanguage, setTitle, setDisplayDocTitle,
  listFigures, setFigureAlts, SEVERITY,
} from '../core/accessibility.js';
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
  const { closeSheet, toast, busy, openSheet, replaceBytes } = useStore();

  const [report, setReport] = useState(null);
  const [figures, setFigures] = useState([]);
  const [alts, setAlts] = useState({});
  const [lang, setLang] = useState('en-US');
  const [title, setTitleText] = useState('');
  const [working, setWorking] = useState(false);

  const run = useCallback(async () => {
    if (!tab?.bytes) return;
    try {
      const [r, f] = await Promise.all([auditDocument(tab.bytes, { pdf: tab.pdf }), listFigures(tab.bytes)]);
      setReport(r);
      setFigures(f);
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
          {figures.map((f) => (
            <Field key={f.index} label={`Figure ${f.index + 1}${f.hasAlt ? '' : ' — no description'}`}>
              <TextArea rows={2} value={alts[f.index] ?? ''} placeholder="e.g. Bar chart showing revenue rising from 2024 to 2026"
                onChange={(e) => setAlts((a) => ({ ...a, [f.index]: e.target.value }))} />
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
