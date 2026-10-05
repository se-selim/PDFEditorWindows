import React, { useEffect, useMemo, useRef, useState } from 'react';
import Modal from './Modal.jsx';
import { Icon, ProBadge } from './ui.jsx';
import { useStore, useActive, useActions } from '../state/store.js';
import { TOOLS, CATEGORIES, launchTool } from '../tools/registry.js';

export default function AllTools() {
  const [q, setQ] = useState('');
  const [scanned, setScanned] = useState(false);
  const ref = useRef(null), panel = useRef(null);
  const tab = useActive();
  const isPro = useStore((s) => s.license.isPro);
  const favorites = useStore((s) => s.settings.favoriteTools);
  const recents = useStore((s) => s.settings.recentTools);
  const { setUi, saveSettings } = useActions('setUi', 'saveSettings');
  const hasDoc = !!tab?.pdf;
  useEffect(() => { ref.current?.focus(); }, []);
  useEffect(() => {
    let cancelled = false;
    setScanned(false);
    if (tab?.pdf) tab.pdf.getPage(tab.page).then((page) => page.getTextContent()).then((text) => {
      if (!cancelled) setScanned(!text.items.some((item) => item.str?.trim()));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [tab?.pdf, tab?.page]);
  const filtered = useMemo(() => {
    const search = q.trim().toLowerCase();
    return search ? TOOLS.filter((t) => `${t.name} ${t.subtitle} ${t.category}`.toLowerCase().includes(search)) : TOOLS;
  }, [q]);
  const close = () => setUi({ allTools: false });
  const toggleFavorite = (id) => saveSettings({ favoriteTools: favorites.includes(id) ? favorites.filter((item) => item !== id) : [...favorites, id] });
  const run = (id) => { close(); launchTool(id, useStore.getState()); };
  const navigate = (event) => {
    const buttons = [...panel.current.querySelectorAll('.tool-card:not(:disabled)')];
    if (event.target === ref.current && event.key === 'ArrowDown') { event.preventDefault(); buttons[0]?.focus(); return; }
    const index = buttons.indexOf(event.target);
    if (index < 0) return;
    const grid = event.target.closest('.tool-grid');
    const columns = Math.max(1, Math.round(grid.clientWidth / event.target.closest('.tool-entry').getBoundingClientRect().width));
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key];
    if (delta != null || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const target = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : Math.max(0, Math.min(buttons.length - 1, index + delta));
      buttons[target]?.focus();
    }
  };
  const section = (label, items, tint = '#2563eb') => items.length > 0 && (
    <section key={label} className="tool-section">
      <h4 style={{ color: tint }}>{label}</h4>
      <div className="tool-grid">{items.map((tool) => {
        const disabled = tool.needsDocument && !hasDoc;
        return <div key={tool.id} className="tool-entry">
          <button className="tool-card" disabled={disabled} style={{ '--tint': tint }} title={disabled ? 'Open a PDF first' : tool.subtitle} onClick={() => run(tool.id)}>
            <span className="tool-icon"><Icon name={tool.icon} size={18} /></span>
            <span className="tool-text"><span className="tool-name">{tool.name}{tool.pro && !isPro && <ProBadge />}</span><span className="tool-sub">{tool.subtitle}</span></span>
          </button>
          <button className="tool-favorite" aria-pressed={favorites.includes(tool.id)} aria-label={`${favorites.includes(tool.id) ? 'Remove' : 'Add'} ${tool.name} ${favorites.includes(tool.id) ? 'from' : 'to'} favorites`} onClick={() => toggleFavorite(tool.id)}>
            <Icon name="Star" size={14} />
          </button>
        </div>;
      })}</div>
    </section>
  );
  const byIds = (ids) => ids.map((id) => filtered.find((tool) => tool.id === id)).filter(Boolean);
  const suggested = [];
  if (scanned) suggested.push('ocr');
  if (tab?.fileSize > 10 * 1024 * 1024) suggested.push('compress');
  return (
    <Modal title="All Tools" icon="LayoutGrid" width={860} onClose={close} tall className="all-tools"
      subtitle={<span className="search-inline"><Icon name="Search" size={13} /><input ref={ref} aria-label="Search tools" placeholder="Search tools…" value={q} onChange={(event) => setQ(event.target.value)} onKeyDown={navigate} /></span>}>
      <div ref={panel} onKeyDown={navigate}>
        <p className="muted small">Ctrl+K opens tools · Arrow keys move between tools · Enter runs a tool · Star a tool to pin it.</p>
        {!q && section('Suggested for this document', byIds(suggested))}
        {section('Favorites', byIds(favorites))}
        {!q && section('Recently used', byIds(recents))}
        {filtered.length === 0 && <div className="empty"><Icon name="Search" size={30} /><strong>No tools match “{q}”</strong></div>}
        {CATEGORIES.map(([id, label, tint]) => section(label, filtered.filter((tool) => tool.category === id), tint))}
      </div>
    </Modal>
  );
}
