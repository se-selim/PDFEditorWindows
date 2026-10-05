import React from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Kbd } from '../components/ui.jsx';
import { useActions } from '../state/store.js';

const GROUPS = [
  ['File', [['Ctrl+O', 'Open'], ['Ctrl+S', 'Save'], ['Ctrl+Shift+S', 'Save as'], ['Ctrl+W', 'Close tab'], ['Ctrl+T', 'New tab'], ['Ctrl+P', 'Print'], ['Ctrl+D', 'Properties']]],
  ['Edit', [['Ctrl+Z', 'Undo'], ['Ctrl+Shift+Z', 'Redo'], ['Ctrl+F', 'Find'], ['F3 / Shift+F3', 'Find next / previous'], ['Delete', 'Delete selected annotation'], ['Esc', 'Back to Hand tool / deselect']]],
  ['View', [['Ctrl+Alt+1', 'Toggle sidebar'], ['Ctrl+Shift+A', 'All Tools'], ['Ctrl+= / Ctrl+-', 'Zoom in / out'], ['Ctrl+0', 'Actual size'], ['Ctrl+Alt+F', 'Fit page'], ['Ctrl+Alt+W', 'Fit width'], ['Ctrl+Alt+R', 'Reading mode'], ['Ctrl+Alt+N', 'Night mode'], ['F11', 'Full screen'], ['Ctrl+Wheel', 'Zoom']]],
  ['Navigate', [['Home / End', 'First / last page'], ['PageUp / PageDown', 'Previous / next page'], ['Ctrl+← / Ctrl+→', 'Previous / next page'], ['Alt+← / Alt+→', 'Back / forward in history'], ['Ctrl+G', 'Go to page'], ['Ctrl+B', 'Toggle bookmark']]],
  ['Tools', [['Ctrl+K', 'Search tools'], ['H', 'Hand tool'], ['V', 'Select text'], ['Ctrl+Shift+L / R', 'Rotate left / right'], ['Ctrl+Shift+K', 'Convert documents'], ['Ctrl+Alt+A', 'AI Assistant'], ['Ctrl+Alt+T', 'AI Tools'], ['Ctrl+/', 'This list']]],
];

export default function ShortcutsSheet() {
  const { closeSheet } = useActions('closeSheet');
  return (
    <Modal title="Keyboard Shortcuts" icon="Keyboard" onClose={closeSheet} width={720} tall footer={<Button variant="primary" onClick={closeSheet}>Close</Button>}>
      <div className="shortcut-grid">{GROUPS.map(([g, list]) => <section key={g}><h4>{g}</h4>{list.map(([k, d]) => <div key={k} className="shortcut"><span>{d}</span><span className="keys">{k.split(' / ').map((x) => <Kbd key={x}>{x}</Kbd>)}</span></div>)}</section>)}</div>
    </Modal>
  );
}
