import React from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { flattenActive } from '../state/menuActions.js';

export default function FlattenSheet() {
  const tab = useActive();
  const { closeSheet } = useActions('closeSheet');
  return (
    <Modal title="Flatten Annotations" icon="BadgeCheck" onClose={closeSheet} width={480}
      footer={<><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" icon="BadgeCheck" onClick={async () => { closeSheet(); await flattenActive(); }}>Flatten</Button></>}>
      <p>Flattening burns every annotation (highlights, drawings, stamps, signatures, text boxes) and every filled form field into the page content of <b>{tab.name}</b>. They will look identical everywhere but can no longer be edited or removed.</p>
      {tab.annots.length > 0 && <Callout kind="info">{tab.annots.length} unsaved annotation(s) will be included.</Callout>}
      <Callout kind="warn">This cannot be undone after saving. Undo (Ctrl+Z) is available until then.</Callout>
    </Modal>
  );
}
