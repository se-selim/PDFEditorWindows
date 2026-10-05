import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout, Empty, Field, Icon, Input, Select, Tabs } from '../components/ui.jsx';
import { useStore, useActive, useActions } from '../state/store.js';
import { pageOp } from '../state/menuActions.js';
import { addBates, removeBates, countBates, batesLabel, planRun, BATES_POSITIONS, BATES_FONTS } from '../core/bates.js';
import { pageCount } from '../core/pdfOps.js';
import { api, baseName, joinPath, readPathBytes, stripExt } from './common.js';

const DIGIT_CHOICES = [3, 4, 5, 6, 7, 8, 10];

export default function BatesSheet() {
  const tab = useActive();
  const { closeSheet, toast, busy } = useActions('closeSheet', 'toast', 'busy');
  const [mode, setMode] = useState('document');

  const [prefix, setPrefix] = useState('');
  const [suffix, setSuffix] = useState('');
  const [start, setStart] = useState(1);
  const [digits, setDigits] = useState(6);
  const [position, setPosition] = useState('bottom-right');
  const [fontSize, setFontSize] = useState(10);
  const [fontName, setFontName] = useState('Helvetica');
  const [color, setColor] = useState('#000000');
  const [margin, setMargin] = useState(28);

  const [existing, setExisting] = useState(null);
  const [files, setFiles] = useState([]);       // [{ path, name, pageCount }]
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!tab?.bytes) return;
    countBates(tab.bytes).then(setExisting).catch(() => setExisting(0));
  }, [tab?.bytes]);

  const preview = batesLabel({ prefix, suffix, number: Number(start) || 0, digits });
  const options = useMemo(
    () => ({ prefix, suffix, start: Number(start) || 0, digits, position, margin: Number(margin), fontSize: Number(fontSize), fontName, color }),
    [prefix, suffix, start, digits, position, margin, fontSize, fontName, color],
  );

  const plan = useMemo(() => (files.length ? planRun(files, { prefix, suffix, start: Number(start) || 0, digits }) : []), [files, prefix, suffix, start, digits]);

  // ── single document ───────────────────────────────────────────────────────
  const applyToDocument = async () => {
    closeSheet();
    await pageOp('Bates numbering', async (b) => (await addBates(b, options)).bytes);
  };
  const removeFromDocument = async () => {
    closeSheet();
    await pageOp('Remove Bates numbering', async (b) => {
      const r = await removeBates(b);
      if (!r.removed) useStore.getState().toast('No Bates stamps added by this app were found.', { error: true });
      return r.bytes;
    });
  };

  // ── a set of files ────────────────────────────────────────────────────────
  const pickFiles = async () => {
    const paths = await api().openFiles({ kind: 'pdf', multi: true, title: 'Choose the documents to number, in order' });
    if (!paths?.length) return;
    const next = [];
    for (const path of paths) {
      try { next.push({ path, name: baseName(path), pageCount: await pageCount(await readPathBytes(path)) }); }
      catch (e) { toast(`Skipped ${baseName(path)}: ${e.message}`, { error: true }); }
    }
    setFiles((cur) => [...cur, ...next.filter((n) => !cur.some((c) => c.path === n.path))]);
  };

  const moveFile = (i, delta) => {
    const j = i + delta;
    if (j < 0 || j >= files.length) return;
    const next = [...files];
    [next[i], next[j]] = [next[j], next[i]];
    setFiles(next);
  };

  const runSet = useCallback(async () => {
    if (!files.length) return;
    const outDir = await api().chooseFolder({ title: 'Where should the numbered copies go?' });
    if (!outDir) return;
    setRunning(true);
    try {
      let next = Number(start) || 0;
      const written = [];
      await busy('Numbering…', async (update) => {
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          update(`Numbering ${f.name} (${i + 1}/${files.length})…`, (i + 1) / files.length);
          const r = await addBates(await readPathBytes(f.path), { ...options, start: next });
          const out = await joinPath(outDir, `${stripExt(f.name)}-bates.pdf`);
          await api().writeFile(out, r.bytes);
          written.push(out);
          next = r.nextNumber;
        }
      });
      toast(`${written.length} file${written.length === 1 ? '' : 's'} numbered through ${batesLabel({ prefix, suffix, number: next - 1, digits })}`, { icon: 'check', ms: 6000 });
      closeSheet();
      await api().showInFolder(written[0]);
    } catch (e) {
      toast(`Numbering failed: ${e.message}`, { error: true });
    } finally { setRunning(false); }
  }, [files, options, start, prefix, suffix, digits, busy, toast, closeSheet]);

  const settings = (
    <>
      <div className="row">
        <Field label="Prefix" className="grow"><Input value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="e.g. SMITH-" /></Field>
        <Field label="Start at" className="grow"><Input type="number" min={0} value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="Digits" className="grow"><Select value={digits} onChange={(v) => setDigits(Number(v))} options={DIGIT_CHOICES.map((d) => [d, `${d}`])} /></Field>
        <Field label="Suffix" className="grow"><Input value={suffix} onChange={(e) => setSuffix(e.target.value)} placeholder="optional" /></Field>
      </div>
      <Callout kind="info">First page will read <b>{preview}</b>.</Callout>
      <div className="row">
        <Field label="Position" className="grow"><Select value={position} onChange={setPosition} options={BATES_POSITIONS} /></Field>
        <Field label="Font" className="grow"><Select value={fontName} onChange={setFontName} options={BATES_FONTS} /></Field>
        <Field label="Size (pt)" className="grow"><Input type="number" min={5} max={30} value={fontSize} onChange={(e) => setFontSize(e.target.value)} /></Field>
        <Field label="Margin (pt)" className="grow"><Input type="number" min={0} max={120} value={margin} onChange={(e) => setMargin(e.target.value)} /></Field>
        <Field label="Colour" inline><input type="color" value={color} onChange={(e) => setColor(e.target.value)} /></Field>
      </div>
    </>
  );

  return (
    <Modal title="Bates Numbering" icon="Hash" width={740} tall
      subtitle="Stamp sequential identifiers across a document or a whole set, the way discovery requires."
      onClose={closeSheet}
      footer={mode === 'document'
        ? <>
          <Button icon="Eraser" onClick={removeFromDocument} disabled={!existing}>Remove numbering</Button>
          <span style={{ flex: 1 }} />
          <Button onClick={closeSheet}>Cancel</Button>
          <Button variant="primary" icon="Hash" onClick={applyToDocument} disabled={!tab?.pdf}>Apply to this document</Button>
        </>
        : <>
          <Button icon="FilePlus" onClick={pickFiles}>Add files…</Button>
          <span style={{ flex: 1 }} />
          <Button onClick={closeSheet}>Cancel</Button>
          <Button variant="primary" icon="Hash" onClick={runSet} loading={running} disabled={!files.length}>
            Number {files.length || ''} file{files.length === 1 ? '' : 's'}
          </Button>
        </>}>

      <Tabs value={mode} onChange={setMode} tabs={[['document', 'This document', 'File'], ['set', 'A set of files', 'Files']]} />

      {settings}

      {mode === 'document' ? <>
        {existing > 0 && <Callout kind="warn">
          This document already carries Bates stamps on {existing} page{existing === 1 ? '' : 's'}. Applying again adds a second set — remove the existing one first if that is not what you want.
        </Callout>}
        {tab?.pdf && <Callout kind="info">
          {tab.numPages} page{tab.numPages === 1 ? '' : 's'} will be numbered {preview} → <b>{batesLabel({ prefix, suffix, number: (Number(start) || 0) + tab.numPages - 1, digits })}</b>.
        </Callout>}
      </> : <>
        <h4 className="form-heading">Files, in numbering order</h4>
        {!files.length && <Empty icon="Files" title="No files chosen" hint="Add the documents in the order they should be numbered. Numbering runs straight through the set." />}
        {plan.map((f, i) => (
          <div className="form-row" key={f.path}>
            <span className="form-page">{i + 1}</span>
            <span className="form-name grow" title={f.path}>{f.name}</span>
            <span className="form-type">{f.pageCount} pp</span>
            <span className="bates-range">{f.firstLabel} → {f.lastLabel}</span>
            <button className="icon-button" disabled={i === 0} onClick={() => moveFile(i, -1)} title="Move up"><Icon name="ArrowUp" size={14} /></button>
            <button className="icon-button" disabled={i === files.length - 1} onClick={() => moveFile(i, 1)} title="Move down"><Icon name="ArrowDown" size={14} /></button>
            <button className="icon-button" onClick={() => setFiles((c) => c.filter((x) => x.path !== f.path))} title="Remove"><Icon name="Trash2" size={14} /></button>
          </div>
        ))}
        {files.length > 0 && <Callout kind="info">
          Originals are left alone. Numbered copies are written to a folder you choose, named <code>&lt;name&gt;-bates.pdf</code>.
        </Callout>}
      </>}

      <Callout kind="info">
        Stamps are written as ordinary page text, so they print and flatten everywhere — but this app tags them, so <b>Remove numbering</b> can take them off again. Acrobat cannot.
      </Callout>
    </Modal>
  );
}
