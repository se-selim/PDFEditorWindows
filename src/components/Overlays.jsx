import React from 'react';
import { useStore } from '../state/store.js';
import { Icon, Button } from './ui.jsx';
import Modal from './Modal.jsx';

export function Toast() {
  const toast = useStore((s) => s.ui.toast);
  if (!toast) return null;
  return (
    <div className={`toast ${toast.error ? 'error' : ''}`} role="status">
      <Icon name={toast.icon === 'check' ? 'CircleCheck' : toast.icon === 'sparkles' ? 'Sparkles' : toast.error ? 'CircleAlert' : 'Info'} size={16} />
      <span>{toast.message}</span>
    </div>
  );
}

export function BusyOverlay() {
  const busy = useStore((s) => s.ui.busy);
  if (!busy) return null;
  return (
    <div className="busy-overlay">
      <Modal title="Processing document" width={420} className="busy-dialog" onClose={busy.cancel && !busy.cancelling ? busy.cancel : undefined}
        footer={busy.cancel && <Button onClick={busy.cancel} disabled={busy.cancelling}>{busy.cancelling ? 'Cancelling…' : 'Cancel operation'}</Button>}>
        <Icon name="Loader2" size={26} className="spin" />
        <div className="busy-msg" role="status">{busy.message}</div>
        {busy.progress != null && <div className="progress-track"><div className="progress-bar" style={{ width: `${Math.round(busy.progress * 100)}%` }} /></div>}
      </Modal>
    </div>
  );
}
