import React, { useEffect } from 'react';
import { Icon } from './ui.jsx';

export default function Modal({ title, icon, subtitle, width = 560, children, footer, onClose, className = '', tall }) {
  useEffect(() => {
    const h = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.stopPropagation(); onClose?.(); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className={`modal ${className} ${tall ? 'modal-tall' : ''}`} style={{ width, maxWidth: 'calc(100vw - 40px)' }} role="dialog" aria-modal="true">
        <header className="modal-head">
          {icon && <span className="modal-icon"><Icon name={icon} size={18} /></span>}
          <div className="modal-titles"><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
          <button className="modal-close" onClick={onClose} title="Close (Esc)"><Icon name="X" size={16} /></button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}
