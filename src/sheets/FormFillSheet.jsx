import React, { useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Input, Select, Checkbox, Empty, Callout, TextArea } from '../components/ui.jsx';
import { useStore, useActive } from '../state/store.js';
import { listFormFields, setFormFields } from '../core/pdfOps.js';
import { pageOp } from '../state/menuActions.js';

export default function FormFillSheet() {
  const tab = useActive();
  const { closeSheet, toast } = useStore();
  const [fields, setFields] = useState(null);
  const [values, setValues] = useState({});
  const [flatten, setFlatten] = useState(false);
  useEffect(() => { listFormFields(tab.bytes).then((f) => { setFields(f); setValues(Object.fromEntries(f.map((x) => [x.name, x.value]))); }).catch((e) => { toast(e.message, { error: true }); setFields([]); }); }, [tab.bytes]); // eslint-disable-line
  const set = (n, v) => setValues((s) => ({ ...s, [n]: v }));
  return (
    <Modal title="Fill Out Form" icon="ClipboardCheck" subtitle={fields ? `${fields.length} fields` : 'Reading form…'} onClose={closeSheet} width={620} tall
      footer={<><Checkbox label="Flatten (make fields non-editable)" checked={flatten} onChange={setFlatten} /><span style={{ flex: 1 }} /><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" disabled={!fields?.length} onClick={async () => { closeSheet(); await pageOp('Fill form', (b) => setFormFields(b, values, { flatten })); }}>Apply</Button></>}>
      {fields && !fields.length && <Empty icon="ClipboardX" title="No form fields" hint="This PDF has no AcroForm fields. You can still add text with the Text Box tool." />}
      {fields?.map((f) => {
        if (f.type === 'text') return <Field key={f.name} label={f.name}>{f.multiline ? <TextArea rows={3} value={values[f.name] || ''} onChange={(e) => set(f.name, e.target.value)} disabled={f.readOnly} /> : <Input value={values[f.name] || ''} onChange={(e) => set(f.name, e.target.value)} disabled={f.readOnly} />}</Field>;
        if (f.type === 'checkbox') return <Checkbox key={f.name} label={f.name} checked={!!values[f.name]} onChange={(v) => set(f.name, v)} disabled={f.readOnly} />;
        if (f.type === 'radio' || f.type === 'dropdown') return <Field key={f.name} label={f.name}><Select value={values[f.name] || ''} onChange={(v) => set(f.name, v)} options={[['', '—'], ...f.options.map((o) => [o, o])]} /></Field>;
        if (f.type === 'list') return <Field key={f.name} label={f.name}><select multiple={f.multi} className="input" value={values[f.name] || []} onChange={(e) => set(f.name, [...e.target.selectedOptions].map((o) => o.value))}>{f.options.map((o) => <option key={o}>{o}</option>)}</select></Field>;
        return <Field key={f.name} label={f.name}><Callout kind="info">{f.type} field — not editable here</Callout></Field>;
      })}
    </Modal>
  );
}
