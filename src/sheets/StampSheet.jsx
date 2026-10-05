import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Input, ColorSwatch, Slider } from '../components/ui.jsx';
import { useActions } from '../state/store.js';

const PRESETS = [['APPROVED', '#16a34a'], ['REJECTED', '#dc2626'], ['CONFIDENTIAL', '#dc2626'], ['DRAFT', '#f97316'], ['FINAL', '#2563eb'], ['REVIEWED', '#7c3aed'], ['COMPLETED', '#16a34a'], ['FOR REVIEW', '#0891b2'], ['NOT APPROVED', '#dc2626'], ['VOID', '#6b7280'], ['PAID', '#16a34a'], ['COPY', '#6b7280'], ['URGENT', '#dc2626'], ['SIGNED', '#2563eb']];

export default function StampSheet() {
  const { closeSheet, setUi, setTool, toast } = useActions('closeSheet', 'setUi', 'setTool', 'toast');
  const [text, setText] = useState('APPROVED');
  const [color, setColor] = useState('#16a34a');
  const [rotation, setRotation] = useState(0);
  const [opacity, setOpacity] = useState(1);
  const apply = () => {
    const t = text.trim().toUpperCase() || 'STAMP';
    const w = Math.max(120, t.length * 16 + 40);
    setUi({ placing: { type: 'stamp', label: 'the stamp', width: w, height: 48, data: { text: t, color, rotation, opacity } } });
    setTool('place'); closeSheet(); toast('Click on the page to place the stamp', { icon: 'check' });
  };
  return (
    <Modal title="Stamp" icon="Stamp" onClose={closeSheet} width={560}
      footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" icon="MousePointerClick" onClick={apply}>Place on page</Button></>}>
      <div className="stamp-grid">{PRESETS.map(([t, c]) => <button key={t} className={`stamp-preset ${text === t ? 'on' : ''}`} style={{ color: c, borderColor: c }} onClick={() => { setText(t); setColor(c); }}>{t}</button>)}</div>
      <Field label="Custom text"><Input value={text} onChange={(e) => setText(e.target.value)} maxLength={40} /></Field>
      <ColorSwatch label="Colour" value={color} onChange={setColor} presets={['#16a34a', '#dc2626', '#f97316', '#2563eb', '#7c3aed', '#0891b2', '#6b7280', '#111111']} />
      <div className="grid-2"><Slider label="Rotation" min={-45} max={45} step={5} value={rotation} onChange={setRotation} format={(v) => `${v}°`} /><Slider label="Opacity" min={0.2} max={1} step={0.05} value={opacity} onChange={setOpacity} format={(v) => `${Math.round(v * 100)}%`} /></div>
      <div className="stamp-preview"><span style={{ color, borderColor: color, transform: `rotate(${-rotation}deg)`, opacity }}>{text.toUpperCase() || 'STAMP'}</span></div>
    </Modal>
  );
}
