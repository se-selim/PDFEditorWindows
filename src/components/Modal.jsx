import React, { useEffect, useId, useRef } from 'react';
import { Icon } from './ui.jsx';

export default function Modal({ title, icon, subtitle, width = 560, children, footer, onClose, className = '', tall }) {
  const titleId = useId(), subtitleId = useId();
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const dialog = ref.current;
    const focusable = () => [...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])')]
      .filter((el) => el.getClientRects().length && !el.closest('[inert]'));
    if (!dialog.contains(document.activeElement)) (focusable().find((el) => el.tagName === 'INPUT') || focusable()[0] || dialog).focus();
    const h = (e) => {
      const top = [...document.querySelectorAll('[aria-modal="true"]')].at(-1);
      if (top !== dialog) return;
      if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); closeRef.current?.(); }
      if (e.key === 'Tab') {
        const elements = focusable(), first = elements[0], last = elements.at(-1);
        if (!first) { e.preventDefault(); dialog.focus(); }
        else if (e.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
      }
    };
    const contain = (e) => {
      if ([...document.querySelectorAll('[aria-modal="true"]')].at(-1) === dialog && !dialog.contains(e.target)) (focusable()[0] || dialog).focus();
    };
    window.addEventListener('keydown', h);
    document.addEventListener('focusin', contain);
    return () => {
      window.removeEventListener('keydown', h);
      document.removeEventListener('focusin', contain);
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div ref={ref} tabIndex={-1} className={`modal ${className} ${tall ? 'modal-tall' : ''}`} style={{ width, maxWidth: 'calc(100vw - 40px)' }} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={typeof subtitle === 'string' ? subtitleId : undefined}>
        <header className="modal-head">
          {icon && <span className="modal-icon"><Icon name={icon} size={18} /></span>}
          <div className="modal-titles"><h2 id={titleId}>{title}</h2>{subtitle && <p id={subtitleId}>{subtitle}</p>}</div>
          <button className="modal-close" disabled={!onClose} onClick={onClose} title="Close (Esc)" aria-label="Close dialog"><Icon name="X" size={16} /></button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}
