import React from 'react';
import { useStore } from '../state/store.js';
import { Icon } from './ui.jsx';
import { baseName } from '../core/util.js';

export default function Welcome() {
  const recents = useStore((s) => s.recents);
  const openPath = useStore((s) => s.openPath);
  const openSheet = useStore((s) => s.openSheet);
  const setUi = useStore((s) => s.setUi);
  const open = async () => { const paths = await window.pdfEditor.openFiles({ kind: 'pdf', multi: true }); for (const p of paths || []) await openPath(p); };
  return (
    <div className="welcome">
      <div className="welcome-inner">
        <div className="welcome-logo"><Icon name="FileText" size={34} /></div>
        <h1>SKPdfEditor</h1>
        <p>Read, annotate, organise and convert PDF documents — everything runs on this PC.</p>
        <div className="welcome-actions">
          <button className="btn btn-primary btn-lg" onClick={open}><Icon name="FolderOpen" /> Open PDF…</button>
          <button className="btn btn-lg" onClick={() => setUi({ allTools: true })}><Icon name="LayoutGrid" /> All Tools</button>
        </div>
        <div className="welcome-hint">or drop a PDF anywhere in this window</div>
        <div className="welcome-grid">
          {[
            ['GitMerge', 'Merge PDFs', 'Combine files', () => openSheet('merge')],
            ['Images', 'Images to PDF', 'JPG · PNG · HEIC', () => openSheet('imagesToPdf')],
            ['ArrowLeftRight', 'Convert', 'Office ↔ PDF', () => openSheet('convert')],
            ['Globe', 'Webpage to PDF', 'Capture a URL', () => openSheet('webpage')],
            ['Camera', 'Scan', 'Camera → PDF', () => openSheet('camera')],
            ['Receipt', 'Invoice', 'ZUGFeRD / Factur-X', () => openSheet('invoice')],
          ].map(([icon, t, s, fn]) => (
            <button key={t} className="welcome-card" onClick={fn}><Icon name={icon} size={20} /><span>{t}</span><small>{s}</small></button>
          ))}
        </div>
        {recents.length > 0 && (
          <div className="welcome-recents">
            <h3><Icon name="Clock" size={14} /> Recent files</h3>
            <div className="recent-list">
              {recents.slice(0, 8).map((p) => (
                <button key={p} className="recent" onClick={() => openPath(p)} title={p}><Icon name="FileText" size={15} /><span>{baseName(p)}</span><small>{p}</small></button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
