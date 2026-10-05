import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Empty, Slider } from '../components/ui.jsx';
import { useActions } from '../state/store.js';
import { decodeImage } from '../core/images.js';
import { api, readPathBytes, baseName } from './common.js';

export default function InsertImageSheet() {
  const { closeSheet, setUi, setTool, toast } = useActions('closeSheet', 'setUi', 'setTool', 'toast');
  const [img, setImg] = useState(null);
  const [width, setWidth] = useState(200);
  const pick = async () => { const [p] = (await api().openFiles({ kind: 'images' })) || []; if (!p) return; try { const c = await decodeImage(await readPathBytes(p), p); setImg({ canvas: c, name: baseName(p) }); } catch (e) { toast(e.message, { error: true }); } };
  const pickClipboard = async () => { const d = await api().clipboardReadImage(); if (!d) return toast('No image on the clipboard', { error: true }); const im = new Image(); im.onload = () => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; c.getContext('2d').drawImage(im, 0, 0); setImg({ canvas: c, name: 'clipboard' }); }; im.src = d; };
  const apply = () => {
    const c = img.canvas; const isPhoto = c.width * c.height > 400 * 400;
    const dataUrl = isPhoto ? c.toDataURL('image/jpeg', 0.9) : c.toDataURL('image/png');
    setUi({ placing: { type: 'image', label: 'the image', width, height: width * (c.height / c.width), data: { imageDataUrl: dataUrl, opacity: 1 } } });
    setTool('place'); closeSheet();
  };
  return (
    <Modal title="Insert Image" icon="ImagePlus" onClose={closeSheet} width={520}
      footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" icon="MousePointerClick" onClick={apply} disabled={!img}>Place on page</Button></>}>
      <div className="row"><Button icon="FolderOpen" onClick={pick}>Choose image…</Button><Button icon="Clipboard" onClick={pickClipboard}>From clipboard</Button></div>
      {img ? <div className="sig-preview checker"><img src={img.canvas.toDataURL()} alt="" style={{ maxHeight: 200 }} /></div> : <Empty icon="Image" title="No image chosen" />}
      <Slider label="Width on page (pt)" min={40} max={600} step={10} value={width} onChange={setWidth} format={(v) => `${v} pt`} />
    </Modal>
  );
}
