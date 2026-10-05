import React, { useEffect, useRef, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Checkbox, Callout } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { renderPageToCanvas } from '../core/pdfEngine.js';
import { cropPage, resetCrop } from '../core/pdfOps.js';
import { pageOp } from '../state/menuActions.js';

export default function CropSheet() {
  const tab = useActive();
  const { closeSheet } = useActions('closeSheet');
  const [img, setImg] = useState(null);
  const [box, setBox] = useState({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 }); // fractions of the page (viewport space)
  const [all, setAll] = useState(false);
  const drag = useRef(null);
  const wrap = useRef(null);
  const [viewport, setViewport] = useState(null);
  useEffect(() => { let c = false; tab.pdf.getPage(tab.page).then(async (p) => { const { canvas, viewport } = await renderPageToCanvas(p, { scale: 1.2 }); if (!c) { setImg(canvas.toDataURL()); setViewport(viewport); } }); return () => { c = true; }; }, [tab.pdf, tab.page]);
  const pos = (e) => { const r = wrap.current.getBoundingClientRect(); return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))]; };
  const down = (h) => (e) => { e.preventDefault(); e.stopPropagation(); const [x, y] = pos(e); drag.current = { h, x, y, box: { ...box } }; e.currentTarget.setPointerCapture(e.pointerId); };
  const move = (e) => {
    const d = drag.current; if (!d) return; const [x, y] = pos(e); const dx = x - d.x, dy = y - d.y; let b = { ...d.box };
    if (d.h === 'move') { b.x = Math.max(0, Math.min(1 - b.w, b.x + dx)); b.y = Math.max(0, Math.min(1 - b.h, b.y + dy)); }
    else {
      if (d.h.includes('w')) { b.x = Math.max(0, d.box.x + dx); b.w = d.box.w - (b.x - d.box.x); }
      if (d.h.includes('e')) b.w = Math.min(1 - b.x, d.box.w + dx);
      if (d.h.includes('n')) { b.y = Math.max(0, d.box.y + dy); b.h = d.box.h - (b.y - d.box.y); }
      if (d.h.includes('s')) b.h = Math.min(1 - b.y, d.box.h + dy);
      if (b.w < 0.05 || b.h < 0.05) return;
    }
    setBox(b);
  };
  const apply = async () => {
    const vw = viewport.width, vh = viewport.height;
    const p1 = viewport.convertToPdfPoint(box.x * vw, box.y * vh), p2 = viewport.convertToPdfPoint((box.x + box.w) * vw, (box.y + box.h) * vh);
    const rect = { x: Math.min(p1[0], p2[0]), y: Math.min(p1[1], p2[1]), width: Math.abs(p2[0] - p1[0]), height: Math.abs(p2[1] - p1[1]) };
    closeSheet();
    await pageOp(all ? 'Crop all pages' : 'Crop page', (b) => cropPage(b, tab.page - 1, rect, all));
  };
  const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  return (
    <Modal title="Crop Page" icon="Crop" subtitle={`Page ${tab.page} · drag the box or its handles`} onClose={closeSheet} width={720}
      footer={<><Button onClick={async () => { closeSheet(); await pageOp('Reset crop', (b) => resetCrop(b, tab.page - 1)); }}>Reset crop</Button><span style={{ flex: 1 }} /><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" icon="Crop" onClick={apply} disabled={!viewport}>Crop</Button></>}>
      <div className="crop-stage">
        {img && <div className="crop-wrap" ref={wrap} onPointerMove={move} onPointerUp={() => { drag.current = null; }}>
          <img src={img} alt="" draggable={false} />
          <div className="crop-shade" style={{ clipPath: `polygon(0 0,100% 0,100% 100%,0 100%,0 0, ${box.x * 100}% ${box.y * 100}%, ${box.x * 100}% ${(box.y + box.h) * 100}%, ${(box.x + box.w) * 100}% ${(box.y + box.h) * 100}%, ${(box.x + box.w) * 100}% ${box.y * 100}%, ${box.x * 100}% ${box.y * 100}%)` }} />
          <div className="crop-box" style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }} onPointerDown={down('move')}>
            {handles.map((h) => <div key={h} className={`crop-handle h-${h}`} onPointerDown={down(h)} />)}
          </div>
        </div>}
      </div>
      <Checkbox label="Apply the same crop to all pages" checked={all} onChange={setAll} />
      <Callout kind="info">Cropping sets the page's CropBox — the content is hidden, not deleted, and can be reset later.</Callout>
    </Modal>
  );
}
