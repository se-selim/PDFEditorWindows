import React, { useEffect, useRef, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Icon, Select, Field, Callout, Radio } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { imagesToPdf } from '../core/pdfOps.js';
import { canvasToBytes } from '../core/util.js';
import { deliver } from './common.js';

export default function CameraSheet() {
  const tab = useActive();
  const { closeSheet, toast, busy } = useActions('closeSheet', 'toast', 'busy');
  const video = useRef(null);
  const [devices, setDevices] = useState([]);
  const [deviceId, setDeviceId] = useState('');
  const [shots, setShots] = useState([]);
  const [err, setErr] = useState('');
  const [enhance, setEnhance] = useState('doc');
  const [out, setOut] = useState('newTab');
  const streamRef = useRef(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: deviceId ? { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } } : { width: { ideal: 1920 }, height: { ideal: 1080 }, facingMode: 'environment' }, audio: false });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream; if (video.current) video.current.srcObject = stream;
        const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
        setDevices(list); setErr('');
      } catch (e) { setErr(e.message || 'Camera not available'); }
    })();
    return () => { cancelled = true; streamRef.current?.getTracks().forEach((t) => t.stop()); };
  }, [deviceId]);
  const capture = () => {
    const v = video.current; if (!v?.videoWidth) return;
    const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
    const ctx = c.getContext('2d'); ctx.drawImage(v, 0, 0);
    if (enhance !== 'none') {
      const img = ctx.getImageData(0, 0, c.width, c.height); const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        let r = d[i], g = d[i + 1], b = d[i + 2];
        if (enhance === 'gray' || enhance === 'doc') { const y = 0.299 * r + 0.587 * g + 0.114 * b; r = g = b = y; }
        if (enhance === 'doc') { const v2 = Math.max(0, Math.min(255, (r - 110) * 1.7 + 128)); r = g = b = v2; }
        d[i] = r; d[i + 1] = g; d[i + 2] = b;
      }
      ctx.putImageData(img, 0, 0);
    }
    setShots((s) => [...s, { canvas: c, thumb: c.toDataURL('image/jpeg', 0.5) }]);
  };
  const finish = async () => {
    try {
      const bytes = await busy('Building PDF…', async () => imagesToPdf(await Promise.all(shots.map(async (s) => ({ bytes: await canvasToBytes(s.canvas, 'image/jpeg', 0.9), type: 'jpg', width: s.canvas.width, height: s.canvas.height }))), { pageSize: 'A4', margin: 0, landscape: 'auto', fit: 'contain' }));
      closeSheet();
      await deliver(bytes, { tab, name: `scan-${new Date().toISOString().slice(0, 10)}.pdf`, mode: out, label: 'Scan' });
    } catch (e) { toast(e.message, { error: true }); }
  };
  return (
    <Modal title="Scan with Camera" icon="Camera" subtitle="Capture pages with a webcam or document camera." onClose={closeSheet} width={820} tall
      footer={<><Field inline label="Enhance"><Select value={enhance} onChange={setEnhance} options={[['doc', 'Document (B&W)'], ['gray', 'Grayscale'], ['none', 'Colour']]} /></Field><Radio name="out" value={out} onChange={setOut} options={[['newTab', 'Open in tab'], ['save', 'Save as…']]} /><span style={{ flex: 1 }} /><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" icon="FileText" disabled={!shots.length} onClick={finish}>Create PDF ({shots.length})</Button></>}>
      {err && <Callout kind="error">Could not start the camera: {err}. Check Windows Settings → Privacy → Camera.</Callout>}
      <div className="cam-layout">
        <div className="cam-stage"><video ref={video} autoPlay playsInline muted /><button className="cam-shutter" onClick={capture} title="Capture (Space)"><Icon name="Aperture" size={28} /></button></div>
        <div className="cam-side">
          {devices.length > 1 && <Select value={deviceId} onChange={setDeviceId} options={[['', 'Default camera'], ...devices.map((d) => [d.deviceId, d.label || 'Camera'])]} />}
          <div className="cam-shots">{shots.map((s, i) => <div key={i} className="cam-shot"><img src={s.thumb} alt="" /><span>{i + 1}</span><button onClick={() => setShots((x) => x.filter((_, j) => j !== i))}><Icon name="X" size={12} /></button></div>)}{!shots.length && <div className="empty small"><Icon name="Images" size={22} /><small>Captured pages appear here</small></div>}</div>
        </div>
      </div>
    </Modal>
  );
}
