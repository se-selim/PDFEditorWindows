import React, { useEffect, useState } from 'react';
import { useStore, useActive, useActions } from '../state/store.js';
import { handleMenu, useGlobalShortcuts } from '../state/menuActions.js';
import TitleBar from './TitleBar.jsx';
import Ribbon from './Ribbon.jsx';
import Sidebar from './Sidebar.jsx';
import Viewer from './Viewer.jsx';
import Compare from './Compare.jsx';
import StatusBar from './StatusBar.jsx';
import Welcome from './Welcome.jsx';
import AllTools from './AllTools.jsx';
import SheetHost from './SheetHost.jsx';
import { Toast, BusyOverlay } from './Overlays.jsx';
import { runSmoke } from '../smoke.js';
import { handleShellAction } from '../state/shellActions.js';
import { startRecovery, restoreRecovery } from '../state/recovery.js';

export default function App() {
  const tab = useActive();
  const ui = useStore((s) => s.ui);
  const theme = useStore((s) => s.settings.theme);
  const { init, openPath, setUi } = useActions('init', 'openPath', 'setUi');
  const [drag, setDrag] = useState(false);
  useGlobalShortcuts();

  useEffect(() => { init(); }, [init]);
  useEffect(() => {
    const stop = startRecovery(useStore);
    restoreRecovery(useStore).catch((error) => useStore.getState().toast(`Recovery is unavailable: ${error.message}`, { error: true }));
    return stop;
  }, []);
  useEffect(() => window.pdfEditor.onCloseRequest(async () => {
    let allow = false;
    try { allow = await useStore.getState().requestClose(); }
    catch (error) { useStore.getState().toast(`Could not close safely: ${error.message}`, { error: true }); }
    finally { await window.pdfEditor.confirmClose(allow); }
  }), []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => { document.documentElement.dataset.dark = theme === 'dark' || (theme === 'auto' && mq.matches) ? '1' : '0'; };
    apply(); mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
  useEffect(() => window.pdfEditor.onMenu(handleMenu), []);
  useEffect(() => window.pdfEditor.onOpenPaths(async (paths) => { for (const p of paths) await openPath(p); }), [openPath]);
  // right-click commands from Windows Explorer
  useEffect(() => window.pdfEditor.onShellAction?.(handleShellAction), []);
  useEffect(() => window.pdfEditor.onSmoke((opts) => runSmoke(opts)), []);
  const dirty = useStore((s) => s.tabs.some((t) => t.dirty || t.annots?.length > 0));
  useEffect(() => { window.pdfEditor.setDirty(dirty); }, [dirty]);

  const onDrop = async (e) => {
    e.preventDefault(); setDrag(false);
    const files = [...(e.dataTransfer?.files || [])];
    for (const f of files) {
      const p = window.pdfEditor.filePath(f);
      if (p && /\.pdf$/i.test(p)) await openPath(p);
      else if (p) useStore.getState().toast(`${f.name} is not a PDF — use Images to PDF or Convert Documents for other formats.`, { error: true });
    }
  };

  const showChrome = !ui.readingMode;
  return (
    <div className={`app ${ui.readingMode ? 'reading' : ''} ${ui.nightMode ? 'night' : ''}`}
      onDragOver={(e) => { e.preventDefault(); if (!drag) setDrag(true); }} onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false); }} onDrop={onDrop}>
      {showChrome && <TitleBar />}
      {showChrome && <Ribbon />}
      <main className="workspace">
        {showChrome && ui.sidebarVisible && tab?.pdf && <Sidebar />}
        <section className="canvas-area">
          {!tab?.pdf ? <Welcome /> : ui.compareMode ? <Compare /> : <Viewer />}
        </section>
      </main>
      {showChrome && <StatusBar />}
      {ui.allTools && <AllTools />}
      <SheetHost />
      <Toast />
      <BusyOverlay />
      {ui.closing && !ui.busy && <div className="busy-overlay" role="status"><div className="busy-card">Preparing to close…</div></div>}
      {drag && <div className="drop-hint"><div>Drop PDF files to open</div></div>}
    </div>
  );
}
