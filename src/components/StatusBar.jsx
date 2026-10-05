import React, { useState } from 'react';
import { useStore, useActive, useActions } from '../state/store.js';
import { Icon } from './ui.jsx';
import { formatBytes } from '../core/util.js';

const TOOL_LABELS = { hand: 'Hand', select: 'Select text', highlight: 'Highlight', underline: 'Underline', strikethrough: 'Strikeout', text: 'Text box', note: 'Sticky note', ink: 'Draw', rect: 'Rectangle', circle: 'Circle', line: 'Line', arrow: 'Arrow', snapshot: 'Snapshot', redact: 'Mark for redaction', place: 'Place', field: 'Form field',
  measureDistance: 'Measure distance', measurePerimeter: 'Measure perimeter', measureArea: 'Measure area', measureCalibrate: 'Calibrate scale', editText: 'Edit text' };

export default function StatusBar() {
  const tab = useActive();
  const tool = useStore((s) => s.ui.tool);
  const license = useStore((s) => s.license);
  const { goToPage, zoomIn, zoomOut, toggleBookmark, openSheet, setZoom } = useActions('goToPage', 'zoomIn', 'zoomOut', 'toggleBookmark', 'openSheet', 'setZoom');
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState('');
  if (!tab?.pdf) return <footer className="statusbar"><span className="status-left"><Icon name="Circle" size={8} className="dot" /> Ready</span><span className="status-right">{license.isPro ? <span className="status-pro" onClick={() => openSheet('license')}><Icon name="Sparkles" size={12} /> {license.source === 'trial' ? `Pro trial · ${license.trial.daysRemaining}d left` : 'Pro'}</span> : <span className="status-free" onClick={() => openSheet('license')}>Free · <u>Upgrade</u></span>}</span></footer>;
  const submit = () => { const n = parseInt(val, 10); if (n) goToPage(n); setEditing(false); };
  return (
    <footer className="statusbar">
      <span className="status-left" title={tab.path || ''}><Icon name="FileText" size={13} /> {tab.name}{tab.dirty || tab.annots.length ? ' •' : ''}<span className="sep">·</span>{formatBytes(tab.fileSize)}</span>
      <span className="status-center">
        <button onClick={() => goToPage(1)} title="First page" disabled={tab.page <= 1}><Icon name="ChevronsLeft" size={14} /></button>
        <button onClick={() => goToPage(tab.page - 1)} title="Previous page" disabled={tab.page <= 1}><Icon name="ChevronLeft" size={14} /></button>
        {editing ? <input className="page-input" autoFocus value={val} onChange={(e) => setVal(e.target.value)} onBlur={submit} onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') setEditing(false); }} />
          : <span className="page-info" onClick={() => { setVal(String(tab.page)); setEditing(true); }} title="Go to page">{tab.page} / {tab.numPages}</span>}
        <button onClick={() => goToPage(tab.page + 1)} title="Next page" disabled={tab.page >= tab.numPages}><Icon name="ChevronRight" size={14} /></button>
        <button onClick={() => goToPage(tab.numPages)} title="Last page" disabled={tab.page >= tab.numPages}><Icon name="ChevronsRight" size={14} /></button>
        <span className="sep" />
        <button onClick={() => toggleBookmark()} className={tab.bookmarks.includes(tab.page) ? 'on' : ''} title="Toggle bookmark (Ctrl+B)"><Icon name={tab.bookmarks.includes(tab.page) ? 'BookmarkCheck' : 'Bookmark'} size={14} /></button>
        <span className="status-tool"><Icon name="MousePointer2" size={12} /> {TOOL_LABELS[tool] || tool}</span>
      </span>
      <span className="status-right">
        <button onClick={zoomOut} title="Zoom out"><Icon name="Minus" size={13} /></button>
        <span className="zoom-info" onClick={() => setZoom(1)} title="Actual size">{Math.round(tab.zoom * 100)}%</span>
        <button onClick={zoomIn} title="Zoom in"><Icon name="Plus" size={13} /></button>
        <span className="sep" />
        {license.isPro ? <span className="status-pro" onClick={() => openSheet('license')}><Icon name="Sparkles" size={12} /> {license.source === 'trial' ? `Trial · ${license.trial.daysRemaining}d` : 'Pro'}</span> : <span className="status-free" onClick={() => openSheet('license')}>Free · <u>Upgrade</u></span>}
      </span>
    </footer>
  );
}
