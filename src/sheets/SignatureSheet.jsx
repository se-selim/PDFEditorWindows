import React, { useEffect, useRef, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Tabs, Field, Input, Select, Checkbox, Empty, Icon, ColorSwatch } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { decodeImage, removeWhiteBackground, trimTransparent } from '../core/images.js';
import { api, readPathBytes } from './common.js';

const FONTS = ['Segoe Script', 'Brush Script MT', 'Lucida Handwriting', 'Freestyle Script', 'Snell Roundhand', 'Apple Chancery', 'Savoye LET', 'cursive'];
const loadSaved = () => { try { return JSON.parse(localStorage.getItem('pdfeditor.signatures') || '[]'); } catch { return []; } };
const store = (l) => localStorage.setItem('pdfeditor.signatures', JSON.stringify(l.slice(0, 12)));

export default function SignatureSheet() {
  const tab = useActive();
  const { closeSheet, toast, setUi, setTool } = useActions('closeSheet', 'toast', 'setUi', 'setTool');
  const [mode, setMode] = useState('draw');
  const [color, setColor] = useState('#1a237e');
  const [width, setWidth] = useState(2.5);
  const [typed, setTyped] = useState('');
  const [font, setFont] = useState(FONTS[0]);
  const [upload, setUpload] = useState(null); // canvas
  const [removeBg, setRemoveBg] = useState(true);
  const [saved, setSaved] = useState(loadSaved);
  const [pick, setPick] = useState(null);
  const [remember, setRemember] = useState(true);
  const canvasRef = useRef(null); const drawing = useRef(null); const [hasInk, setHasInk] = useState(false);
  useEffect(() => { const c = canvasRef.current; if (!c) return; c.width = 800; c.height = 260; const ctx = c.getContext('2d'); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; }, [mode]);
  const pos = (e) => { const r = canvasRef.current.getBoundingClientRect(); return [(e.clientX - r.left) * (canvasRef.current.width / r.width), (e.clientY - r.top) * (canvasRef.current.height / r.height)]; };
  const down = (e) => { e.preventDefault(); canvasRef.current.setPointerCapture(e.pointerId); drawing.current = pos(e); };
  const move = (e) => { if (!drawing.current) return; const ctx = canvasRef.current.getContext('2d'); const [x, y] = pos(e); ctx.strokeStyle = color; ctx.lineWidth = width * 2.5 * (e.pressure ? 0.5 + e.pressure : 1); ctx.beginPath(); ctx.moveTo(...drawing.current); ctx.lineTo(x, y); ctx.stroke(); drawing.current = [x, y]; setHasInk(true); };
  const up = () => { drawing.current = null; };
  const clear = () => { const c = canvasRef.current; c.getContext('2d').clearRect(0, 0, c.width, c.height); setHasInk(false); };
  const typedCanvas = () => { const c = document.createElement('canvas'); c.width = 900; c.height = 240; const ctx = c.getContext('2d'); ctx.font = `110px "${font}", cursive`; ctx.fillStyle = color; ctx.textBaseline = 'middle'; ctx.fillText(typed, 30, 120); return trimTransparent(c, 10); };
  const pickFile = async () => { const [p] = (await api().openFiles({ kind: 'images' })) || []; if (!p) return; let c = await decodeImage(await readPathBytes(p), p); setUpload(c); };
  const finalCanvas = () => {
    if (mode === 'draw') return hasInk ? trimTransparent(canvasRef.current, 8) : null;
    if (mode === 'type') return typed.trim() ? typedCanvas() : null;
    if (mode === 'upload') { if (!upload) return null; const c = document.createElement('canvas'); c.width = upload.width; c.height = upload.height; c.getContext('2d').drawImage(upload, 0, 0); return trimTransparent(removeBg ? removeWhiteBackground(c) : c, 4); }
    return null;
  };
  const place = (dataUrl, w, h) => {
    const targetW = 180; const scale = targetW / w;
    setUi({ placing: { type: 'signature', label: 'your signature', width: targetW, height: h * scale, data: { imageDataUrl: dataUrl, opacity: 1 } } });
    setTool('place'); closeSheet(); toast('Click on the page where the signature should go', { icon: 'check' });
  };
  const apply = () => {
    if (mode === 'saved') { if (pick == null) return; const s = saved[pick]; return place(s.dataUrl, s.w, s.h); }
    const c = finalCanvas(); if (!c) return toast('Nothing to place yet', { error: true });
    const dataUrl = c.toDataURL('image/png');
    if (remember) { const l = [{ dataUrl, w: c.width, h: c.height, when: Date.now() }, ...saved]; store(l); setSaved(l); }
    place(dataUrl, c.width, c.height);
  };
  return (
    <Modal title="Signature" icon="PenLine" subtitle="Draw, type or upload a signature, then click on the page to place it. Drag the corners to resize." onClose={closeSheet} width={640}
      footer={<><Checkbox label="Save to my signatures" checked={remember} onChange={setRemember} /><span style={{ flex: 1 }} /><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" icon="MousePointerClick" onClick={apply}>Place on page</Button></>}>
      <Tabs value={mode} onChange={setMode} tabs={[['draw', 'Draw', 'Pencil'], ['type', 'Type', 'Type'], ['upload', 'Upload', 'Upload'], ['saved', 'Saved', 'Bookmark']]} />
      {mode === 'draw' && <>
        <div className="sig-pad"><canvas ref={canvasRef} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up} /><span className="sig-line" /></div>
        <div className="row" style={{ gap: 14 }}><ColorSwatch value={color} onChange={setColor} presets={['#1a237e', '#000000', '#0d47a1', '#b71c1c', '#1b5e20']} /><label className="slider" style={{ width: 140 }}><span className="field-label">Pen {width}</span><input type="range" min="1" max="5" step="0.5" value={width} onChange={(e) => setWidth(Number(e.target.value))} /></label><Button size="sm" icon="Eraser" onClick={clear}>Clear</Button></div>
      </>}
      {mode === 'type' && <>
        <Field label="Your name"><Input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Jane Doe" /></Field>
        <Field label="Font"><Select value={font} onChange={setFont} options={FONTS} /></Field>
        <div className="sig-preview" style={{ fontFamily: `"${font}", cursive`, color }}>{typed || 'Preview'}</div>
        <ColorSwatch value={color} onChange={setColor} presets={['#1a237e', '#000000', '#0d47a1', '#b71c1c', '#1b5e20']} />
      </>}
      {mode === 'upload' && <>
        <div className="row"><Button icon="FolderOpen" onClick={pickFile}>Choose image…</Button><Checkbox label="Remove white background" checked={removeBg} onChange={setRemoveBg} /></div>
        {upload ? <div className="sig-preview checker"><img src={upload.toDataURL()} alt="" style={{ maxHeight: 140 }} /></div> : <Empty icon="Image" title="No image chosen" hint="A photo or scan of your signature on white paper works best." />}
      </>}
      {mode === 'saved' && (saved.length ? <div className="sig-grid">{saved.map((s, i) => <button key={s.when} className={`sig-tile ${pick === i ? 'on' : ''}`} onClick={() => setPick(i)}><img src={s.dataUrl} alt="" /><span className="sig-del" onClick={(e) => { e.stopPropagation(); const l = saved.filter((_, j) => j !== i); store(l); setSaved(l); setPick(null); }}><Icon name="X" size={12} /></span></button>)}</div>
        : <Empty icon="Bookmark" title="No saved signatures" hint="Signatures you create with “Save to my signatures” appear here." />)}
    </Modal>
  );
}
