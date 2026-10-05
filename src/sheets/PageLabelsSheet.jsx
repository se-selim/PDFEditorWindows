import React, { useEffect, useMemo, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout, Icon, Input, Select } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { pageOp } from '../state/menuActions.js';
import { getPageLabels, setPageLabels, labelsFor, LABEL_STYLES } from '../core/structure.js';

const BOOK = (n) => (n >= 6
  ? [{ start: 1, style: 'r', prefix: '', first: 1 }, { start: Math.min(4, n), style: 'D', prefix: '', first: 1 }]
  : [{ start: 1, style: 'D', prefix: '', first: 1 }]);

export default function PageLabelsSheet() {
  const tab = useActive();
  const { closeSheet, toast } = useActions('closeSheet', 'toast');
  const [ranges, setRanges] = useState(null);

  useEffect(() => {
    getPageLabels(tab.bytes).then((r) => setRanges(r.length ? r : [{ start: 1, style: 'D', prefix: '', first: 1 }]))
      .catch((e) => { toast(e.message, { error: true }); setRanges([]); });
  }, [tab.bytes]); // eslint-disable-line

  const preview = useMemo(() => (ranges ? labelsFor(ranges, tab.numPages) : []), [ranges, tab.numPages]);
  const patch = (i, p) => setRanges((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const starts = ranges?.map((r) => r.start) || [];
  const clash = starts.length !== new Set(starts).size;

  const apply = async (list) => {
    closeSheet();
    await pageOp(list.length ? 'Page labels' : 'Remove page labels', (b) => setPageLabels(b, list));
  };

  return (
    <Modal title="Page Labels" icon="ListOrdered" width={640} tall
      subtitle="Number front matter i, ii, iii and the body 1, 2, 3 — the labels readers show and the page box accepts."
      onClose={closeSheet}
      footer={<>
        <Button icon="Eraser" onClick={() => apply([])}>Remove labels</Button>
        <span style={{ flex: 1 }} />
        <Button onClick={closeSheet}>Cancel</Button>
        <Button variant="primary" icon="Check" onClick={() => apply(ranges)} disabled={!ranges?.length || clash}>Apply</Button>
      </>}>
      {ranges && <>
        <div className="row">
          <Button size="sm" icon="BookOpen" onClick={() => setRanges(BOOK(tab.numPages))}>Book layout</Button>
          <Button size="sm" icon="Plus" onClick={() => setRanges((rs) => [...rs, { start: Math.min(tab.numPages, (rs.at(-1)?.start || 1) + 1), style: 'D', prefix: '', first: 1 }])}>Add a range</Button>
        </div>
        {ranges.map((r, i) => (
          <div className="form-row" key={i}>
            <span className="form-type">From page</span>
            <Input type="number" min={1} max={tab.numPages} value={r.start} style={{ width: 70 }} disabled={i === 0}
              onChange={(e) => patch(i, { start: Math.max(1, Math.min(tab.numPages, Number(e.target.value) || 1)) })} />
            <Select value={r.style} onChange={(v) => patch(i, { style: v })} options={LABEL_STYLES} />
            <Input className="grow" value={r.prefix} placeholder="Prefix (optional)" onChange={(e) => patch(i, { prefix: e.target.value })} />
            <span className="form-type">start at</span>
            <Input type="number" min={1} value={r.first} style={{ width: 64 }} disabled={!r.style}
              onChange={(e) => patch(i, { first: Math.max(1, Number(e.target.value) || 1) })} />
            <button className="icon-button" disabled={i === 0} onClick={() => setRanges((rs) => rs.filter((_, j) => j !== i))} title="Remove range"><Icon name="Trash2" size={14} /></button>
          </div>
        ))}
        {clash && <Callout kind="error">Two ranges start on the same page.</Callout>}
        <h4 className="form-heading">Preview</h4>
        <div className="label-preview">
          {preview.slice(0, 60).map((l, i) => <span key={i} title={`Page ${i + 1}`}><small>{i + 1}</small>{l}</span>)}
          {preview.length > 60 && <span>… {preview.length - 60} more</span>}
        </div>
      </>}
    </Modal>
  );
}
