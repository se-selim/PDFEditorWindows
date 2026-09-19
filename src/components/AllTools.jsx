import React, { useEffect, useMemo, useRef, useState } from 'react';
import Modal from './Modal.jsx';
import { Icon, ProBadge } from './ui.jsx';
import { useStore } from '../state/store.js';
import { TOOLS, CATEGORIES, launchTool } from '../tools/registry.js';

export default function AllTools() {
  const [q, setQ] = useState('');
  const ref = useRef(null);
  const store = useStore();
  const isPro = useStore((s) => s.license.isPro);
  const hasDoc = !!store.active()?.pdf;
  useEffect(() => { ref.current?.focus(); }, []);
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return TOOLS;
    return TOOLS.filter((t) => t.name.toLowerCase().includes(s) || t.subtitle.toLowerCase().includes(s) || t.category.toLowerCase().includes(s));
  }, [q]);
  const close = () => store.setUi({ allTools: false });
  return (
    <Modal title="All Tools" icon="LayoutGrid" width={860} onClose={close} tall className="all-tools"
      subtitle={<span className="search-inline"><Icon name="Search" size={13} /><input ref={ref} placeholder="Search tools…" value={q} onChange={(e) => setQ(e.target.value)} /></span>}>
      {filtered.length === 0 && <div className="empty"><Icon name="Search" size={30} /><strong>No tools match “{q}”</strong></div>}
      {CATEGORIES.map(([id, label, tint]) => {
        const items = filtered.filter((t) => t.category === id);
        if (!items.length) return null;
        return (
          <section key={id} className="tool-section">
            <h4 style={{ color: tint }}>{label}</h4>
            <div className="tool-grid">
              {items.map((t) => {
                const disabled = t.needsDocument && !hasDoc;
                return (
                  <button key={t.id} className="tool-card" disabled={disabled} style={{ '--tint': tint }} title={disabled ? 'Open a PDF first' : t.subtitle}
                    onClick={() => { close(); setTimeout(() => launchTool(t.id, useStore.getState()), 80); }}>
                    <span className="tool-icon"><Icon name={t.icon} size={18} /></span>
                    <span className="tool-text"><span className="tool-name">{t.name}{t.pro && !isPro && <ProBadge />}</span><span className="tool-sub">{t.subtitle}</span></span>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </Modal>
  );
}
