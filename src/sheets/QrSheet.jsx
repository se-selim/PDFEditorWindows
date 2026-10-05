import React, { useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Input, Select, TextArea, ColorSwatch } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import QRCode from 'qrcode';
import { saveBytesAs, api } from './common.js';
import { dataUrlToBytes } from '../core/util.js';

export default function QrSheet() {
  const tab = useActive();
  const { closeSheet, toast, setUi, setTool } = useActions('closeSheet', 'toast', 'setUi', 'setTool');
  const [text, setText] = useState('https://');
  const [level, setLevel] = useState('M');
  const [dark, setDark] = useState('#000000'); const [light, setLight] = useState('#ffffff');
  const [url, setUrl] = useState('');
  useEffect(() => { if (!text) return setUrl(''); QRCode.toDataURL(text, { errorCorrectionLevel: level, width: 512, margin: 2, color: { dark, light } }).then(setUrl).catch(() => setUrl('')); }, [text, level, dark, light]);
  return (
    <Modal title="QR Code" icon="QrCode" onClose={closeSheet} width={620}
      footer={<><Button onClick={closeSheet}>Close</Button><Button icon="Copy" disabled={!url} onClick={async () => { await api().clipboardWriteImage(url); toast('Copied to clipboard', { icon: 'check' }); }}>Copy</Button><Button icon="Download" disabled={!url} onClick={async () => { const p = await saveBytesAs(dataUrlToBytes(url), { defaultPath: 'qr-code.png', filters: [{ name: 'PNG', extensions: ['png'] }] }); if (p) toast('Saved', { icon: 'check' }); }}>Save PNG</Button>{tab?.pdf && <Button variant="primary" icon="MousePointerClick" disabled={!url} onClick={() => { setUi({ placing: { type: 'image', label: 'the QR code', width: 120, height: 120, data: { imageDataUrl: url, opacity: 1 } } }); setTool('place'); closeSheet(); }}>Place on page</Button>}</>}>
      <div className="split-pane" style={{ gridTemplateColumns: '1fr 220px', minHeight: 0 }}>
        <div>
          <Field label="Content (URL, text, Wi-Fi, vCard…)"><TextArea rows={4} value={text} onChange={(e) => setText(e.target.value)} /></Field>
          <Field label="Error correction"><Select value={level} onChange={setLevel} options={[['L', 'Low (7%)'], ['M', 'Medium (15%)'], ['Q', 'Quartile (25%)'], ['H', 'High (30%)']]} /></Field>
          <ColorSwatch label="Foreground" value={dark} onChange={setDark} presets={['#000000', '#1e3a8a', '#7f1d1d', '#14532d', '#4c1d95']} />
          <ColorSwatch label="Background" value={light} onChange={setLight} presets={['#ffffff', '#fef9c3', '#e0f2fe', '#f3f4f6']} />
        </div>
        <div className="qr-preview">{url ? <img src={url} alt="QR" /> : <span>Enter content</span>}</div>
      </div>
    </Modal>
  );
}
