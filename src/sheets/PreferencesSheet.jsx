import React, { useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Input, Select, Checkbox, Tabs, Callout } from '../components/ui.jsx';
import { useStore, useActions } from '../state/store.js';
import AISettingsSheet from './AISettingsSheet.jsx';

/** Explorer right-click commands: "Combine with SKPdfEditor", "Convert to PDF with SKPdfEditor". */
function ExplorerIntegration() {
  const [state, setState] = useState(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { window.pdfEditor.shellStatus?.().then(setState).catch(() => setState({ supported: false })); }, []);
  if (!state?.supported) return null;
  const act = async (fn) => {
    setWorking(true); setError('');
    try { setState(await fn()); } catch (e) { setError(String(e.message || e).replace(/^Error invoking remote method '[^']+':s*(Error:s*)?/, '')); }
    finally { setWorking(false); }
  };
  return (
    <div className="pref-section">
      <h4 className="form-heading">Windows Explorer</h4>
      <p className="muted small">Adds <b>Combine with SKPdfEditor</b> for PDFs and <b>Convert to PDF with SKPdfEditor</b> for images, Office and text files to the right-click menu. On Windows 11 they appear under <i>Show more options</i>.</p>
      <div className="row">
        {state.installed
          ? <><span className="ok-text">Added{state.pointsHere === false ? ' (points to another copy of the app)' : ''}</span>
            <Button size="sm" onClick={() => act(window.pdfEditor.shellUnregister)} loading={working}>Remove from Explorer</Button>
            {state.pointsHere === false && <Button size="sm" onClick={() => act(window.pdfEditor.shellRegister)} loading={working}>Point to this copy</Button>}</>
          : <Button size="sm" icon="MousePointerClick" onClick={() => act(window.pdfEditor.shellRegister)} loading={working}>Add to Explorer right-click menu</Button>}
      </div>
      {error && <Callout kind="error">{error}</Callout>}
    </div>
  );
}

export default function PreferencesSheet() {
  const settings = useStore((s) => s.settings);
  const helpers = useStore((s) => s.helpers);
  const appInfo = useStore((s) => s.appInfo);
  const { closeSheet, saveSettings, refreshHelpers, openSheet } = useActions('closeSheet', 'saveSettings', 'refreshHelpers', 'openSheet');
  const [tab, setTab] = useState('general');
  const [ver, setVer] = useState({});
  const check = async () => { await refreshHelpers(); setVer({ qpdf: await window.pdfEditor.helperVersion('qpdf'), soffice: await window.pdfEditor.helperVersion('soffice') }); };
  return (
    <Modal title="Preferences" icon="Settings" onClose={closeSheet} width={600} tall footer={<Button variant="primary" onClick={closeSheet}>Done</Button>}>
      <Tabs value={tab} onChange={setTab} tabs={[['general', 'General', 'SlidersHorizontal'], ['ai', 'AI', 'Sparkles'], ['engines', 'Engines', 'Cpu'], ['license', 'Licence', 'BadgeCheck']]} />
      {tab === 'general' && <>
        <Field label="Theme"><Select value={settings.theme} onChange={(v) => saveSettings({ theme: v })} options={[['auto', 'Follow Windows'], ['light', 'Light'], ['dark', 'Dark']]} /></Field>
        <div className="grid-2">
          <Field label="Default zoom"><Select value={String(settings.defaultZoom)} onChange={(v) => saveSettings({ defaultZoom: Number(v) })} options={[['75', '75%'], ['100', '100%'], ['125', '125%'], ['150', '150%']]} /></Field>
          <Field label="Default page display"><Select value={settings.defaultDisplayMode} onChange={(v) => saveSettings({ defaultDisplayMode: v })} options={[['continuous', 'Continuous'], ['single', 'Single page'], ['two', 'Two pages'], ['twoContinuous', 'Two pages continuous']]} /></Field>
        </div>
        <Field label="Annotation author name" hint="Written into every annotation you create"><Input value={settings.author} onChange={(e) => saveSettings({ author: e.target.value })} placeholder="Your name" /></Field>
        <Checkbox label="Save encrypted recovery copies of unsaved documents" checked={settings.autoSave} onChange={(autoSave) => saveSettings({ autoSave })} />
        <p className="muted small">Recovery copies are saved after edits and checked every 15 seconds. Original files are changed only when you save.</p>
        <Callout kind="info">Fit-width is applied when a document opens; the default zoom is used for “Actual size”-relative steps.</Callout>
        <ExplorerIntegration />
      </>}
      {tab === 'ai' && <AISettingsSheet embedded onDone={() => {}} />}
      {tab === 'engines' && <>
        <p>External engines are discovered automatically: bundled copies first, then standard install locations, then PATH.</p>
        <table className="props"><tbody>
          <tr><th>qpdf</th><td>{helpers.qpdf ? <><b>Found</b> · {helpers.qpdf}{ver.qpdf && <><br /><span className="muted">{ver.qpdf}</span></>}</> : <span className="warn-text">Not found — {helpers.qpdfHint}</span>}</td></tr>
          <tr><th>LibreOffice</th><td>{helpers.soffice ? <><b>Found</b> · {helpers.soffice}{ver.soffice && <><br /><span className="muted">{ver.soffice}</span></>}</> : <span className="warn-text">Not found — {helpers.sofficeHint}</span>}</td></tr>
          <tr><th>OCR</th><td><b>Built in</b> · tesseract.js with bundled English data</td></tr>
          <tr><th>App</th><td>SKPdfEditor {appInfo?.version} · Electron {appInfo?.electron} · Chromium {appInfo?.chrome}</td></tr>
        </tbody></table>
        <Button icon="RefreshCw" onClick={check}>Check engines</Button>
      </>}
      {tab === 'license' && <Button variant="primary" icon="BadgeCheck" onClick={() => openSheet('license')}>Open licence panel</Button>}
    </Modal>
  );
}
