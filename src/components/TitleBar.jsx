import React, { useEffect, useState } from 'react';
import { useStore, useActions } from '../state/store.js';
import { Icon } from './ui.jsx';

export default function TitleBar() {
  const tabs = useStore((s) => s.tabs);
  const activeId = useStore((s) => s.activeId);
  const { setActive, closeTab, openPath, newTab, setUi } = useActions('setActive', 'closeTab', 'openPath', 'newTab', 'setUi');
  const [max, setMax] = useState(false);
  const isMac = window.pdfEditor?.platform === 'darwin';
  useEffect(() => window.pdfEditor.onWindowState((s) => setMax(!!s.maximized)), []);
  const open = async () => { const paths = await window.pdfEditor.openFiles({ kind: 'pdf', multi: true }); for (const p of paths || []) await openPath(p); };
  return (
    <header className={`titlebar ${isMac ? 'mac' : ''}`}>
      <div className="brand"><span className="brand-mark"><Icon name="FileText" size={13} /></span><span>SKPdfEditor</span></div>
      <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <div key={t.id} role="tab" className={`tab ${t.id === activeId ? 'active' : ''}`} onClick={() => setActive(t.id)} onAuxClick={(e) => { if (e.button === 1) closeTab(t.id); }} title={t.path || t.name}>
            <Icon name="FileText" size={13} className="tab-icon" />
            <span className="tab-name">{t.name}{t.dirty || t.annots?.length ? ' •' : ''}</span>
            <button className="tab-close" onClick={(e) => { e.stopPropagation(); closeTab(t.id); }} title="Close tab"><Icon name="X" size={12} /></button>
          </div>
        ))}
        <button className="tab-new" onClick={open} title="Open PDF (Ctrl+O)"><Icon name="Plus" size={14} /></button>
      </div>
      <div className="title-actions">
        <button className="icon-button" title="All Tools (Ctrl+Shift+A)" onClick={() => setUi({ allTools: true })}><Icon name="LayoutGrid" size={15} /></button>
        <button className="icon-button" title="Preferences" onClick={() => useStore.getState().openSheet('preferences')}><Icon name="Settings" size={15} /></button>
        {!isMac && (
          <div className="window-controls">
            <button onClick={() => window.pdfEditor.windowMinimize()} title="Minimize"><svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 5h10" stroke="currentColor" strokeWidth="1" /></svg></button>
            <button onClick={() => window.pdfEditor.windowMaximize()} title={max ? 'Restore' : 'Maximize'}>{max ? <svg width="10" height="10" viewBox="0 0 10 10"><path d="M2.5 0.5h7v7h-7z M0.5 2.5h7v7h-7z" fill="none" stroke="currentColor" /></svg> : <svg width="10" height="10" viewBox="0 0 10 10"><rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor" /></svg>}</button>
            <button className="close" onClick={() => window.pdfEditor.windowClose()} title="Close"><svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" strokeWidth="1.1" /></svg></button>
          </div>
        )}
      </div>
    </header>
  );
}
