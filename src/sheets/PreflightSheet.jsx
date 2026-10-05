import React, { useCallback, useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout, Empty, Field, Icon, Select, Tabs } from '../components/ui.jsx';
import { useStore, useActive, useActions } from '../state/store.js';
import { inventory, judge, PROFILES, STATUS } from '../core/preflight.js';
import { convertToPdfA, parseVeraPdfReport, veraFlavour } from '../core/pdfa.js';
import { api, deliver, suggestName } from './common.js';

const ICON = { pass: 'CircleCheck', fail: 'CircleX', warn: 'TriangleAlert', info: 'Info' };

function CheckRow({ check }) {
  const [open, setOpen] = useState(false);
  const hasItems = check.items?.length > 0;
  return (
    <div className={`a11y-row a11y-${check.status === 'info' ? 'skip' : check.status}`}>
      <Icon name={ICON[check.status] || 'Circle'} size={16} />
      <div className="a11y-body">
        <strong>{check.title}</strong>
        <small>{check.detail}</small>
        {hasItems && open && <ul className="pf-items">{check.items.slice(0, 40).map((it, i) => <li key={i}>{it}</li>)}{check.items.length > 40 && <li>…and {check.items.length - 40} more</li>}</ul>}
      </div>
      {hasItems && <Button size="sm" onClick={() => setOpen(!open)}>{open ? 'Hide' : `Details (${check.items.length})`}</Button>}
    </div>
  );
}

export default function PreflightSheet({ mode: initialMode = 'preflight' }) {
  const tab = useActive();
  const { closeSheet, toast, busy } = useActions('closeSheet', 'toast', 'busy');
  const [mode, setMode] = useState(initialMode);
  const [profile, setProfile] = useState(initialMode === 'pdfa' ? 'pdfa' : 'print');
  const [inv, setInv] = useState(null);
  const [part, setPart] = useState(2);
  const [result, setResult] = useState(null);       // PDF/A conversion outcome
  const [target, setTarget] = useState('save');
  const [vera, setVera] = useState(null);           // { path } when installed
  const [veraReport, setVeraReport] = useState(null);
  const [working, setWorking] = useState(false);

  const scan = useCallback(async () => {
    if (!tab?.bytes) return;
    try { setInv(await inventory(await useStore.getState().exportBytes(tab.id))); }
    catch (e) { toast(`Could not inspect this document: ${e.message}`, { error: true }); }
  }, [tab?.bytes, tab?.id, toast]);

  useEffect(() => { scan(); }, [scan]);
  useEffect(() => { api().locateHelper('verapdf').then((r) => setVera(r?.path ? r : null)).catch(() => setVera(null)); }, []);

  const report = inv ? judge(inv, profile) : null;

  const convert = async () => {
    setWorking(true); setVeraReport(null);
    try {
      const r = await busy(`Converting to PDF/A-${part}b…`, async () => convertToPdfA(await useStore.getState().exportBytes(tab.id), { part }));
      setResult(r);
    } catch (e) { toast(e.message, { error: true }); }
    finally { setWorking(false); }
  };

  const keep = async () => {
    if (!result) return;
    const how = await deliver(result.bytes, { tab, name: suggestName(tab, `pdfa-${part}b`), mode: target, label: `PDF/A-${part}b` });
    if (how) closeSheet();
  };

  const validateWithVera = async () => {
    if (!vera) return;
    setWorking(true);
    try {
      const bytes = result?.bytes || await useStore.getState().exportBytes(tab.id);
      const file = await api().tempFile(bytes, 'pdf');
      const out = await busy('Validating with veraPDF…', () => api().runHelper('verapdf', ['--flavour', veraFlavour(part), '--format', 'json', file]));
      setVeraReport(parseVeraPdfReport(out.stdout));
    } catch (e) { toast(`veraPDF: ${e.message.split('\n')[0]}`, { error: true }); }
    finally { setWorking(false); }
  };

  return (
    <Modal title={mode === 'pdfa' ? 'PDF/A' : 'Preflight'} icon={mode === 'pdfa' ? 'Archive' : 'ClipboardCheck'} width={740} tall
      subtitle={mode === 'pdfa'
        ? 'Make the document fit for long-term archiving, and see exactly what could not be fixed.'
        : 'Check the document against what a printer, an archive or a screen needs before sending it.'}
      onClose={closeSheet}
      footer={mode === 'preflight'
        ? <><Button icon="RefreshCw" onClick={scan}>Re-check</Button><span style={{ flex: 1 }} /><Button onClick={closeSheet}>Close</Button></>
        : <>
          {vera && <Button icon="ShieldCheck" onClick={validateWithVera} loading={working}>Validate with veraPDF</Button>}
          <span style={{ flex: 1 }} />
          {result && <Field label="Keep result" inline><Select value={target} onChange={setTarget} options={[['save', 'Save as a new file'], ['replace', 'Replace the open document'], ['newTab', 'Open in a new tab']]} /></Field>}
          <Button onClick={closeSheet}>Close</Button>
          {result
            ? <Button variant="primary" icon="Check" onClick={keep}>Keep</Button>
            : <Button variant="primary" icon="Archive" onClick={convert} loading={working} disabled={!tab?.pdf}>Convert</Button>}
        </>}>

      <Tabs value={mode} onChange={(m) => { setMode(m); if (m === 'pdfa') setProfile('pdfa'); }} tabs={[['preflight', 'Preflight', 'ClipboardCheck'], ['pdfa', 'Convert to PDF/A', 'Archive']]} />

      {mode === 'preflight' && <>
        <Field label="Check for"><Select value={profile} onChange={setProfile} options={PROFILES.map(([id, label]) => [id, label])} /></Field>
        <Callout kind="info">{PROFILES.find(([id]) => id === profile)?.[2]}</Callout>
        {!report && <Empty icon="Loader2" title="Inspecting…" />}
        {report && <>
          <Callout kind={report.failed ? 'error' : report.warnings ? 'warn' : 'success'}>
            <b>{report.passed} of {report.total} checks pass.</b>
            {report.failed > 0 && ` ${report.failed} must be fixed.`}
            {report.warnings > 0 && ` ${report.warnings} worth a look.`}
          </Callout>
          {report.checks.map((c) => <CheckRow key={c.id} check={c} />)}
          <div className="pf-summary">
            <span><Icon name="Type" size={13} /> {inv.fonts.length} font{inv.fonts.length === 1 ? '' : 's'}</span>
            <span><Icon name="Image" size={13} /> {inv.images.length} image placement{inv.images.length === 1 ? '' : 's'}</span>
            <span><Icon name="Palette" size={13} /> {inv.colourSpaces.join(', ') || 'no image colour'}</span>
            <span><Icon name="FileText" size={13} /> PDF {inv.header || '?'}</span>
          </div>
        </>}
      </>}

      {mode === 'pdfa' && <>
        <Field label="Standard">
          <Select value={part} onChange={(v) => { setPart(Number(v)); setResult(null); setVeraReport(null); }}
            options={[[2, 'PDF/A-2b — archiving (attachments removed)'], [3, 'PDF/A-3b — archiving with attachments kept']]} />
        </Field>
        {!result && <Callout kind="info">
          Conversion adds an sRGB output intent, PDF/A identification and matching metadata, and a file identifier; it
          removes scripts and anything PDF/A forbids. Standard fonts used without embedding (Helvetica/Arial, Times,
          Courier, Symbol) are embedded with free replacements that keep the same character widths. Any other missing
          font cannot be supplied — you will be told, and the result will not be conforming.
        </Callout>}
        {result && <>
          <Callout kind={result.blockers.length ? 'error' : 'success'}>
            {result.blockers.length
              ? <><b>Not conforming.</b> The file declares PDF/A-{part}b, but {result.blockers.length} requirement{result.blockers.length === 1 ? '' : 's'} could not be met. Do not submit it as PDF/A.</>
              : <><b>PDF/A-{part}b requirements checked here all pass.</b> For formal submission, confirm with an independent validator{vera ? ' — veraPDF is installed below.' : '.'}</>}
          </Callout>
          {result.blockers.map((b) => <CheckRow key={b.id} check={b} />)}
          <h4 className="form-heading">What was changed</h4>
          <ul className="pf-items">{result.changes.map((c, i) => <li key={i}>{c}</li>)}</ul>
        </>}
        {veraReport && <>
          <h4 className="form-heading">veraPDF — {veraReport.profile || `PDF/A-${part}b`}</h4>
          <Callout kind={veraReport.compliant ? 'success' : 'error'}>
            {veraReport.compliant ? 'veraPDF reports the file compliant.' : `veraPDF found ${veraReport.failures.length} failed rule${veraReport.failures.length === 1 ? '' : 's'}.`}
          </Callout>
          {veraReport.failures.length > 0 && <ul className="pf-items">
            {veraReport.failures.map((f, i) => <li key={i}><b>{f.clause}{f.test !== '' ? `-${f.test}` : ''}</b> ({f.count}×) {f.description}</li>)}
          </ul>}
        </>}
        {!vera && <Callout kind="info">
          Independent validation: install veraPDF (free; needs Java) and a <b>Validate with veraPDF</b> button appears here.
        </Callout>}
      </>}
    </Modal>
  );
}
