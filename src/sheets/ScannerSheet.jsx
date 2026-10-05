import React, { useEffect, useMemo, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout, Checkbox, Empty, Field, Icon, Select } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { api } from './common.js';

const MODES = [['color', 'Colour'], ['gray', 'Greyscale'], ['bw', 'Black & white (smallest)']];
const RESOLUTIONS = [[150, '150 dpi — screen'], [200, '200 dpi — documents'], [300, '300 dpi — best for OCR'], [600, '600 dpi — photos, fine print']];
const clean = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');

export default function ScannerSheet() {
  const tab = useActive();
  const { closeSheet, toast, busy, openBytes, replaceBytes } = useActions('closeSheet', 'toast', 'busy', 'openBytes', 'replaceBytes');
  const [devices, setDevices] = useState(null);
  const [deviceId, setDeviceId] = useState('');
  const [caps, setCaps] = useState(null);
  const [source, setSource] = useState('flatbed');
  const [duplex, setDuplex] = useState(false);
  const [mode, setMode] = useState('color');
  const [dpi, setDpi] = useState(300);
  const [pages, setPages] = useState([]);           // { bytes, type, dpi, url }
  const [scanning, setScanning] = useState(false);
  const [ocr, setOcr] = useState(true);
  const [error, setError] = useState('');

  const refresh = async () => {
    setDevices(null); setError('');
    try {
      const list = await api().scanList();
      setDevices(list);
      setDeviceId((cur) => (list.some((d) => d.id === cur) ? cur : list[0]?.id || ''));
    } catch (e) { setDevices([]); setError(clean(e)); }
  };
  useEffect(() => { refresh(); }, []);

  useEffect(() => {
    if (!deviceId) { setCaps(null); return; }
    let alive = true;
    setCaps('checking');
    api().scanCaps(deviceId).then((c) => { if (alive) { setCaps(c); if (c.known && !c.flatbed && c.feeder) setSource('feeder'); if (c.known && !c.feeder) setSource('flatbed'); } })
      .catch(() => { if (alive) setCaps({ known: false, flatbed: true, feeder: true, duplex: false, offline: true }); });
    return () => { alive = false; };
  }, [deviceId]);

  useEffect(() => () => pages.forEach((p) => URL.revokeObjectURL(p.url)), []); // eslint-disable-line

  const add = (list, usedDpi) => setPages((cur) => [...cur, ...list.map((p) => ({
    ...p, bytes: new Uint8Array(p.bytes), dpi: usedDpi,
    url: URL.createObjectURL(new Blob([new Uint8Array(p.bytes)], { type: p.type === 'png' ? 'image/png' : 'image/jpeg' })),
  }))]);

  const scan = async () => {
    setScanning(true); setError('');
    try {
      const r = await api().scanAcquire({ deviceId, dpi, mode, source, duplex: source === 'feeder' && duplex });
      add(r.pages, r.dpi);
      if (!r.pages.length) setError('The scanner returned no pages.');
    } catch (e) { setError(clean(e)); }
    finally { setScanning(false); }
  };
  const scanWithDialog = async () => {
    setScanning(true); setError('');
    try { const r = await api().scanDialog(); add(r.pages, null); }
    catch (e) { setError(clean(e)); }
    finally { setScanning(false); }
  };

  const move = (i, d) => setPages((p) => { const n = [...p]; const j = i + d; if (j < 0 || j >= n.length) return p; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const remove = (i) => setPages((p) => { URL.revokeObjectURL(p[i].url); return p.filter((_, k) => k !== i); });

  const build = async (update) => {
    const { imagesToPdf, addTextLayer } = await import('../core/pdfOps.js');
    let bytes = await imagesToPdf(pages.map((p) => ({ bytes: p.bytes, type: p.type, dpi: p.dpi || 150 })));
    if (ocr) {
      const { loadDocument } = await import('../core/pdfEngine.js');
      const { recognizePage } = await import('../core/ocr.js');
      const pdf = await loadDocument(bytes);
      for (let i = 1; i <= pdf.numPages; i++) {
        update(`Recognising text on page ${i} of ${pdf.numPages}…`, (i - 1) / pdf.numPages);
        const rec = await recognizePage(pdf, i);
        bytes = await addTextLayer(bytes, i - 1, rec.words, rec.scale, rec.height);
      }
      pdf.destroy();
    }
    return bytes;
  };

  const createPdf = async () => {
    const bytes = await busy('Building PDF…', build);
    closeSheet();
    await openBytes(bytes, { name: `Scan ${new Date().toISOString().slice(0, 10)}.pdf` });
    toast(`${pages.length} scanned page${pages.length === 1 ? '' : 's'}${ocr ? ', searchable' : ''}`, { icon: 'check' });
  };
  const appendToDocument = async () => {
    const scanned = await busy('Building pages…', build);
    const { mergeDocuments } = await import('../core/pdfOps.js');
    closeSheet();
    await replaceBytes(tab.id, (b) => mergeDocuments([{ bytes: b }, { bytes: scanned }]), { label: 'Add scanned pages', page: tab.numPages + 1 });
    toast(`${pages.length} scanned page${pages.length === 1 ? '' : 's'} added to the end`, { icon: 'check' });
  };

  const device = useMemo(() => devices?.find((d) => d.id === deviceId), [devices, deviceId]);
  const feederPossible = caps && caps !== 'checking' && (caps.feeder || !caps.known);

  return (
    <Modal title="Scan from Scanner" icon="ScanLine" width={820} tall onClose={closeSheet}
      subtitle="Scan pages from a scanner connected to this computer or your network, then turn them into a PDF."
      footer={<>
        <Checkbox label="Make the text searchable (OCR)" checked={ocr} onChange={setOcr} />
        <span style={{ flex: 1 }} />
        {tab?.pdf && <Button icon="FilePlus2" onClick={appendToDocument} disabled={!pages.length}>Add to open document</Button>}
        <Button variant="primary" icon="FileText" onClick={createPdf} disabled={!pages.length}>
          {pages.length ? `Create PDF (${pages.length} page${pages.length === 1 ? '' : 's'})` : 'Create PDF'}
        </Button>
      </>}>
      {devices === null && <Empty icon="Loader2" title="Looking for scanners…" />}
      {devices?.length === 0 && (
        <Empty icon="ScanLine" title="No scanners found" hint="Switch the scanner on and make sure its Windows driver is installed. Network scanners that support AirScan/eSCL appear automatically once Windows has added them." />
      )}
      {devices?.length > 0 && <>
        <div className="row">
          <Field label="Scanner" className="grow"><Select value={deviceId} onChange={setDeviceId} options={devices.map((d) => [d.id, d.name])} /></Field>
          <Button size="sm" icon="RefreshCw" onClick={refresh} title="Look for scanners again">Refresh</Button>
        </div>
        <div className="row">
          <Field label="Scan from">
            <Select value={source} onChange={setSource} options={[['flatbed', 'Glass (flatbed)'], ...(feederPossible ? [['feeder', `Document feeder${caps.known ? '' : ' (if fitted)'}`]] : [])]} />
          </Field>
          <Field label="Colour"><Select value={mode} onChange={setMode} options={MODES} /></Field>
          <Field label="Resolution"><Select value={dpi} onChange={(v) => setDpi(Number(v))} options={RESOLUTIONS} /></Field>
          {source === 'feeder' && (caps?.duplex || !caps?.known) && <Checkbox label="Both sides" checked={duplex} onChange={setDuplex} />}
        </div>
        {caps === 'checking' && <small className="muted">Checking what {device?.name} can do…</small>}
        {caps?.offline && <Callout kind="warn">{device?.name} did not answer. It may be asleep or off — scanning will wake it if it is reachable.</Callout>}
        <div className="row">
          <Button variant="primary" icon="ScanLine" onClick={scan} loading={scanning} disabled={!deviceId}>
            {pages.length ? 'Scan more pages' : 'Scan'}
          </Button>
          <Button icon="AppWindow" onClick={scanWithDialog} disabled={scanning}>Use the Windows scan dialog…</Button>
          {source === 'feeder' && <small className="muted">Every page in the feeder is scanned in one go.</small>}
        </div>
      </>}
      {error && <Callout kind="error">{error}</Callout>}
      {pages.length > 0 && (
        <div className="scan-pages">
          {pages.map((p, i) => (
            <figure key={p.url} className="scan-page">
              <img src={p.url} alt={`Scanned page ${i + 1}`} />
              <figcaption>
                <span>{i + 1}</span>
                <button className="icon-button" title="Move left" disabled={i === 0} onClick={() => move(i, -1)}><Icon name="ArrowLeft" size={13} /></button>
                <button className="icon-button" title="Move right" disabled={i === pages.length - 1} onClick={() => move(i, 1)}><Icon name="ArrowRight" size={13} /></button>
                <button className="icon-button" title="Remove this page" onClick={() => remove(i)}><Icon name="Trash2" size={13} /></button>
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </Modal>
  );
}
