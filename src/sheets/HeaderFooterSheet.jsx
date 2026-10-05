import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Tabs, Field, Input, Select, Slider, ColorSwatch, Callout } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { addHeaderFooter, addWatermark } from '../core/pdfOps.js';
import { pageOp } from '../state/menuActions.js';
import { parsePageRange } from '../core/util.js';

export default function HeaderFooterSheet() {
  const tab = useActive();
  const { closeSheet } = useActions('closeSheet');
  const [mode, setMode] = useState('hf');
  const [header, setHeader] = useState('');
  const [footer, setFooter] = useState('Page {page} of {total}');
  const [hAlign, setHAlign] = useState('center'); const [fAlign, setFAlign] = useState('center');
  const [size, setSize] = useState(10); const [margin, setMargin] = useState(28); const [color, setColor] = useState('#444444');
  const [pages, setPages] = useState('');
  const [wm, setWm] = useState('CONFIDENTIAL'); const [wmSize, setWmSize] = useState(60); const [wmOp, setWmOp] = useState(0.2); const [wmColor, setWmColor] = useState('#ff0000'); const [angle, setAngle] = useState(45);
  const run = async () => {
    const range = pages.trim() ? parsePageRange(pages, tab.numPages) : 'all';
    closeSheet();
    if (mode === 'hf') await pageOp('Header & footer', (b) => addHeaderFooter(b, { header, footer, headerAlign: hAlign, footerAlign: fAlign, fontSize: size, margin, color, pages: range }));
    else await pageOp('Watermark', (b) => addWatermark(b, { text: wm, fontSize: wmSize, opacity: wmOp, color: wmColor, angle, pages: range }));
  };
  const aligns = [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']];
  return (
    <Modal title="Header, Footer & Watermark" icon="AlignVerticalSpaceAround" onClose={closeSheet} width={580}
      footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" onClick={run}>Apply</Button></>}>
      <Tabs value={mode} onChange={setMode} tabs={[['hf', 'Header & Footer', 'AlignVerticalSpaceAround'], ['wm', 'Watermark', 'Droplets']]} />
      {mode === 'hf' ? <>
        <Callout kind="info">Placeholders: <code>{'{page}'}</code>, <code>{'{total}'}</code>, <code>{'{date}'}</code></Callout>
        <div className="grid-2"><Field label="Header text"><Input value={header} onChange={(e) => setHeader(e.target.value)} placeholder="e.g. Quarterly report — {date}" /></Field><Field label="Align"><Select value={hAlign} onChange={setHAlign} options={aligns} /></Field></div>
        <div className="grid-2"><Field label="Footer text"><Input value={footer} onChange={(e) => setFooter(e.target.value)} /></Field><Field label="Align"><Select value={fAlign} onChange={setFAlign} options={aligns} /></Field></div>
        <div className="grid-2"><Slider label="Font size" min={6} max={24} step={1} value={size} onChange={setSize} format={(v) => `${v} pt`} /><Slider label="Margin" min={10} max={80} step={2} value={margin} onChange={setMargin} format={(v) => `${v} pt`} /></div>
        <ColorSwatch label="Colour" value={color} onChange={setColor} presets={['#444444', '#000000', '#888888', '#2563eb', '#dc2626']} />
      </> : <>
        <Field label="Watermark text"><Input value={wm} onChange={(e) => setWm(e.target.value)} /></Field>
        <div className="grid-2"><Slider label="Size" min={20} max={160} step={2} value={wmSize} onChange={setWmSize} format={(v) => `${v} pt`} /><Slider label="Opacity" min={0.05} max={1} step={0.05} value={wmOp} onChange={setWmOp} format={(v) => `${Math.round(v * 100)}%`} /></div>
        <Slider label="Angle" min={-90} max={90} step={5} value={angle} onChange={setAngle} format={(v) => `${v}°`} />
        <ColorSwatch label="Colour" value={wmColor} onChange={setWmColor} presets={['#ff0000', '#888888', '#000000', '#2563eb', '#16a34a']} />
      </>}
      <Field label="Pages (blank = all)"><Input value={pages} onChange={(e) => setPages(e.target.value)} placeholder="e.g. 2-" /></Field>
    </Modal>
  );
}
