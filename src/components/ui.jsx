// Small shared UI kit used by the ribbon, sidebar and sheets.
import React, { useEffect, useRef, useState } from 'react';
import * as Lucide from 'lucide-react';

export function Icon({ name, size = 16, className = '', ...rest }) {
  const Cmp = Lucide[name] || Lucide.Circle;
  return <Cmp size={size} strokeWidth={1.8} className={`icon ${className}`} aria-hidden="true" {...rest} />;
}

export function Button({ children, variant = 'default', icon, size, className = '', loading, ...rest }) {
  return (
    <button className={`btn btn-${variant} ${size ? `btn-${size}` : ''} ${className}`} disabled={loading || rest.disabled} {...rest}>
      {loading ? <Icon name="Loader2" className="spin" /> : icon ? <Icon name={icon} /> : null}
      {children}
    </button>
  );
}

export function Field({ label, hint, children, inline, className = '' }) {
  return (
    <label className={`field ${inline ? 'field-inline' : ''} ${className}`}>
      {label && <span className="field-label">{label}</span>}
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Input({ className = '', ...props }) { return <input {...props} className={`input ${className}`} />; }
export function TextArea(props) { return <textarea className={`input textarea ${props.className || ''}`} {...props} />; }
export function Select({ options, value, onChange, ...rest }) {
  return (
    <select className="input select" value={value} onChange={(e) => onChange(e.target.value)} {...rest}>
      {options.map((o) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{o}</option>))}
    </select>
  );
}
export function Checkbox({ label, checked, onChange, disabled }) {
  return (
    <label className={`checkbox ${disabled ? 'disabled' : ''}`}>
      <input type="checkbox" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}
export function Radio({ name, options, value, onChange, vertical }) {
  return (
    <div className={`radio-group ${vertical ? 'vertical' : ''}`}>
      {options.map(([v, l, d]) => (
        <label key={v} className={`radio ${value === v ? 'on' : ''}`}>
          <input type="radio" name={name} checked={value === v} onChange={() => onChange(v)} />
          <span className="radio-label">{l}</span>
          {d && <span className="radio-desc">{d}</span>}
        </label>
      ))}
    </div>
  );
}
export function Slider({ value, onChange, min = 0, max = 1, step = 0.01, label, format }) {
  return (
    <label className="slider">
      {label && <span className="field-label">{label} {format ? <b>{format(value)}</b> : null}</span>}
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}
export function Segmented({ options, value, onChange, size }) {
  return (
    <div className={`segmented ${size || ''}`}>
      {options.map(([v, l, icon]) => (
        <button key={v} className={value === v ? 'on' : ''} onClick={() => onChange(v)} type="button">{icon && <Icon name={icon} size={13} />}{l}</button>
      ))}
    </div>
  );
}
export function ColorSwatch({ value, onChange, presets = ['#ffd400', '#ff6b6b', '#4ade80', '#60a5fa', '#c084fc', '#fb923c', '#111111', '#ffffff'], label }) {
  return (
    <div className="swatches">
      {label && <span className="field-label">{label}</span>}
      <div className="swatch-row">
        {presets.map((c) => <button key={c} type="button" className={`swatch ${value?.toLowerCase() === c ? 'on' : ''}`} style={{ background: c }} onClick={() => onChange(c)} title={c} />)}
        <label className="swatch custom" title="Custom colour"><input type="color" value={value || '#000000'} onChange={(e) => onChange(e.target.value)} /><Icon name="Pipette" size={12} /></label>
      </div>
    </div>
  );
}
export function Progress({ value, label }) {
  return (
    <div className="progress">
      {label && <div className="progress-label">{label}</div>}
      <div className="progress-track"><div className="progress-bar" style={{ width: value == null ? '40%' : `${Math.round(value * 100)}%` }} className={value == null ? 'progress-bar indeterminate' : 'progress-bar'} /></div>
    </div>
  );
}
export function Callout({ kind = 'info', icon, children }) {
  const icons = { info: 'Info', warn: 'TriangleAlert', error: 'CircleX', success: 'CircleCheck', pro: 'Sparkles' };
  return <div className={`callout callout-${kind}`}><Icon name={icon || icons[kind]} size={15} /><div>{children}</div></div>;
}
export function ProBadge() { return <span className="pro-badge" title="Included in PDF Editor Pro">PRO</span>; }
export function Empty({ icon = 'FileSearch', title, hint }) {
  return <div className="empty"><Icon name={icon} size={34} /><strong>{title}</strong>{hint && <small>{hint}</small>}</div>;
}
export function Kbd({ children }) { return <kbd className="kbd">{children}</kbd>; }

export function FileDrop({ onFiles, accept = '', multiple = true, label = 'Drop files here or click to browse', kind = 'any', hint }) {
  const [over, setOver] = useState(false);
  const pick = async () => {
    const paths = await window.pdfEditor.openFiles({ kind, multi: multiple });
    if (paths?.length) onFiles(paths);
  };
  return (
    <div className={`filedrop ${over ? 'over' : ''}`} onClick={pick}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const paths = [...e.dataTransfer.files].map((f) => window.pdfEditor.filePath?.(f) || f.path).filter(Boolean); if (paths.length) onFiles(multiple ? paths : paths.slice(0, 1)); }}>
      <Icon name="Upload" size={22} /><span>{label}</span>{hint && <small>{hint}</small>}
    </div>
  );
}

export function useDebounce(value, ms = 250) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

export function Tabs({ tabs, value, onChange }) {
  return <div className="sheet-tabs">{tabs.map(([v, l, icon]) => <button key={v} className={value === v ? 'on' : ''} onClick={() => onChange(v)} type="button">{icon && <Icon name={icon} size={14} />}{l}</button>)}</div>;
}

export function Row({ children, gap = 8, align = 'center', className = '', style }) { return <div className={`row ${className}`} style={{ gap, alignItems: align, ...style }}>{children}</div>; }
export function Stack({ children, gap = 12, className = '', style }) { return <div className={`stack ${className}`} style={{ gap, ...style }}>{children}</div>; }

export function ContextMenu({ x, y, items, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const h = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    const k = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('mousedown', h); window.addEventListener('keydown', k);
    return () => { window.removeEventListener('mousedown', h); window.removeEventListener('keydown', k); };
  }, [onClose]);
  const style = { left: Math.min(x, window.innerWidth - 220), top: Math.min(y, window.innerHeight - items.length * 30 - 20) };
  return (
    <div className="context-menu" ref={ref} style={style}>
      {items.map((it, i) => it === '-' ? <div key={i} className="cm-sep" /> : (
        <button key={i} disabled={it.disabled} onClick={() => { onClose(); it.onClick(); }}>{it.icon && <Icon name={it.icon} size={14} />}{it.label}</button>
      ))}
    </div>
  );
}
