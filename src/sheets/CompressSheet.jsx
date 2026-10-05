import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Icon, Callout, Checkbox, Slider, Radio } from '../components/ui.jsx';
import { useStore, useActive, useActions } from '../state/store.js';
import { PRESETS, compress } from '../core/compress.js';
import { st, deliver, suggestName } from './common.js';
import { formatBytes } from '../core/util.js';
import { loadDocument } from '../core/pdfEngine.js';

export default function CompressSheet() {
  const tab = useActive();
  const helpers = useStore((s) => s.helpers);
  const { closeSheet, toast, busy } = useActions('closeSheet', 'toast', 'busy');
  const [preset, setPreset] = useState('medium');
  const [custom, setCustom] = useState(false);
  const [quality, setQuality] = useState(0.6);
  const [mode, setMode] = useState('replace');
  const [result, setResult] = useState(null);
  const run = async () => {
    try {
      const r = await busy('Compressing…', async (update) => {
        const bytes = await st().exportBytes(tab.id);
        const pdf = bytes === tab.bytes ? tab.pdf : await loadDocument(bytes, tab.password);
        try { return await compress(bytes, pdf, preset, { quality: custom ? quality : undefined, onProgress: update, signal: update.signal }); }
        finally { if (pdf !== tab.pdf) await pdf.destroy(); }
      }, { cancellable: true });
      setResult(r);
      if (r.after >= r.before * 0.995) { toast('This file is already as small as it gets — no smaller result was produced.', { ms: 5000 }); return; }
      closeSheet();
      await deliver(r.bytes, { tab, name: suggestName(tab, 'compressed'), mode, label: 'Compress' });
      toast(`Compressed ${formatBytes(r.before)} → ${formatBytes(r.after)} (${Math.round((1 - r.after / r.before) * 100)}% smaller)`, { icon: 'check', ms: 5000 });
    } catch (e) { toast(`Compression failed: ${e.message}`, { error: true }); }
  };
  return (
    <Modal title="Compress PDF" icon="FileDown" subtitle={`${tab.name} · ${formatBytes(tab.fileSize)}`} onClose={closeSheet} width={600}
      footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" icon="FileDown" onClick={run}>Compress</Button></>}>
      <div className="preset-list">
        {PRESETS.map((p) => (
          <button key={p.id} className={`preset ${preset === p.id ? 'on' : ''}`} onClick={() => setPreset(p.id)}>
            <Icon name={p.id === 'maximum' ? 'Zap' : p.id === 'high' ? 'FileDown' : p.id === 'medium' ? 'Gauge' : 'ShieldCheck'} size={18} />
            <span><b>{p.name}</b><small>{p.desc}</small></span>
          </button>
        ))}
      </div>
      {preset !== 'lossless' && <>
        <Checkbox label="Custom image quality" checked={custom} onChange={setCustom} />
        {custom && <Slider label="JPEG quality" min={0.2} max={0.95} step={0.05} value={quality} onChange={setQuality} format={(v) => `${Math.round(v * 100)}%`} />}
      </>}
      {!helpers.qpdf && <Callout kind="warn">qpdf was not found, so the lossless pass uses a basic rewrite. {helpers.qpdfHint}</Callout>}
      <Callout kind="info">Both a lossless pass and (for lossy presets) an image pass run — the smaller valid result wins.</Callout>
      <Radio name="mode" value={mode} onChange={setMode} options={[['replace', 'Replace current document'], ['newTab', 'Open in new tab'], ['save', 'Save as…']]} />
      {result && result.after >= result.before * 0.995 && <Callout kind="success">Already optimal: {formatBytes(result.before)} → {formatBytes(result.after)}.</Callout>}
    </Modal>
  );
}
