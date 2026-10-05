import React, { useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout, Empty } from '../components/ui.jsx';
import { useStore, useActive, useActions } from '../state/store.js';
import { launchTool } from '../tools/registry.js';
import { auditSpace } from '../core/structure.js';
import { formatBytes } from '../core/util.js';

const ADVICE = {
  images: 'Compress with image downsampling to shrink these.',
  fonts: 'Large fonts are usually fully embedded; subsetting keeps only the characters used.',
  attachments: 'Attached files travel inside the PDF — remove any you do not need.',
  forms: 'Reusable graphics — often logos or backgrounds repeated per page.',
  tags: 'Accessibility tags. Keep them — they make the document usable with a screen reader.',
};

export default function SpaceAuditSheet() {
  const tab = useActive();
  const { closeSheet, toast } = useActions('closeSheet', 'toast');
  const [report, setReport] = useState(null);

  useEffect(() => {
    auditSpace(tab.bytes).then(setReport).catch((e) => { toast(e.message, { error: true }); setReport({ categories: [], fileSize: tab.bytes.length, counted: 0 }); });
  }, [tab.bytes]); // eslint-disable-line

  return (
    <Modal title="Space Usage" icon="PieChart" width={620}
      subtitle={`${tab.name} · ${formatBytes(tab.bytes.length)}`}
      onClose={closeSheet}
      footer={<>
        <span style={{ flex: 1 }} />
        <Button onClick={closeSheet}>Close</Button>
        <Button variant="primary" icon="FileDown" onClick={() => { closeSheet(); launchTool('compress', useStore.getState()); }}>Compress…</Button>
      </>}>
      {!report && <Empty icon="Loader2" title="Measuring…" />}
      {report && <>
        {report.categories.map((c) => (
          <div className="space-row" key={c.id}>
            <div className="space-head">
              <strong>{c.label}</strong>
              <span>{formatBytes(c.bytes)} · {Math.round(c.share * 100)}%</span>
            </div>
            <div className="space-bar"><div style={{ width: `${Math.max(0.5, c.share * 100)}%` }} /></div>
            {ADVICE[c.id] && c.share > 0.15 && <small>{ADVICE[c.id]}</small>}
          </div>
        ))}
        <Callout kind="info">
          Sizes are of each object as stored, compressed. They account for {formatBytes(report.counted)} of the {formatBytes(report.fileSize)} file; the rest is cross-reference tables and overhead.
        </Callout>
      </>}
    </Modal>
  );
}
