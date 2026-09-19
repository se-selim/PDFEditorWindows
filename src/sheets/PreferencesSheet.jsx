import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Input, Select, Checkbox, Tabs, Callout } from '../components/ui.jsx';
import { useStore } from '../state/store.js';
import AISettingsSheet from './AISettingsSheet.jsx';

export default function PreferencesSheet() {
  const settings = useStore((s) => s.settings);
  const helpers = useStore((s) => s.helpers);
  const appInfo = useStore((s) => s.appInfo);
  const { closeSheet, saveSettings, refreshHelpers, openSheet } = useStore();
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
        <Callout kind="info">Fit-width is applied when a document opens; the default zoom is used for “Actual size”-relative steps.</Callout>
      </>}
      {tab === 'ai' && <AISettingsSheet embedded onDone={() => {}} />}
      {tab === 'engines' && <>
        <p>External engines are discovered automatically: bundled copies first, then standard install locations, then PATH.</p>
        <table className="props"><tbody>
          <tr><th>qpdf</th><td>{helpers.qpdf ? <><b>Found</b> · {helpers.qpdf}{ver.qpdf && <><br /><span className="muted">{ver.qpdf}</span></>}</> : <span className="warn-text">Not found — {helpers.qpdfHint}</span>}</td></tr>
          <tr><th>LibreOffice</th><td>{helpers.soffice ? <><b>Found</b> · {helpers.soffice}{ver.soffice && <><br /><span className="muted">{ver.soffice}</span></>}</> : <span className="warn-text">Not found — {helpers.sofficeHint}</span>}</td></tr>
          <tr><th>OCR</th><td><b>Built in</b> · tesseract.js with bundled English data</td></tr>
          <tr><th>App</th><td>PDF Editor {appInfo?.version} · Electron {appInfo?.electron} · Chromium {appInfo?.chrome}</td></tr>
        </tbody></table>
        <Button icon="RefreshCw" onClick={check}>Check engines</Button>
      </>}
      {tab === 'license' && <Button variant="primary" icon="BadgeCheck" onClick={() => openSheet('license')}>Open licence panel</Button>}
    </Modal>
  );
}
