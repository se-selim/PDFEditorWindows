import React, { useEffect, useMemo, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Input, Select, Checkbox, Empty, Callout, TextArea } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { listFormFields } from '../core/pdfOps.js';
import { readCalculations, recalculate, formatValue, fillForm } from '../core/formCalc.js';
import { pageOp } from '../state/menuActions.js';

export default function FormFillSheet() {
  const tab = useActive();
  const { closeSheet, toast } = useActions('closeSheet', 'toast');
  const [fields, setFields] = useState(null);
  const [values, setValues] = useState({});
  const [calcs, setCalcs] = useState({ fields: {}, order: [], unsupported: [] });
  const [flatten, setFlatten] = useState(false);
  useEffect(() => {
    Promise.all([listFormFields(tab.bytes), readCalculations(tab.bytes)])
      .then(([f, c]) => { setFields(f); setCalcs(c); setValues(Object.fromEntries(f.map((x) => [x.name, x.value]))); })
      .catch((e) => { toast(e.message, { error: true }); setFields([]); });
  }, [tab.bytes]); // eslint-disable-line
  const set = (n, v) => setValues((s) => ({ ...s, [n]: v }));

  // calculated fields follow the others as you type
  const computed = useMemo(() => recalculate(values, calcs.fields, calcs.order), [values, calcs]);
  const isCalculated = (n) => calcs.fields[n]?.calc && calcs.fields[n].calc.type !== 'unsupported';
  const formatOf = (n) => calcs.fields[n]?.format;

  const apply = async () => {
    closeSheet();
    let unsupported = [];
    await pageOp('Fill form', async (b) => { const r = await fillForm(b, values, { flatten }); unsupported = r.unsupported; return r.bytes; });
    if (unsupported.length) toast(`${unsupported.length} field${unsupported.length === 1 ? ' uses a script' : 's use scripts'} this app does not run: ${unsupported.join(', ')}`, { ms: 7000 });
  };

  return (
    <Modal title="Fill Out Form" icon="ClipboardCheck" subtitle={fields ? `${fields.length} fields` : 'Reading form…'} onClose={closeSheet} width={620} tall
      footer={<><Checkbox label="Flatten (make fields non-editable)" checked={flatten} onChange={setFlatten} /><span style={{ flex: 1 }} /><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" disabled={!fields?.length} onClick={apply}>Apply</Button></>}>
      {fields && !fields.length && <Empty icon="ClipboardX" title="No form fields" hint="This PDF has no AcroForm fields. You can still add text with the Text Box tool." />}
      {calcs.unsupported.length > 0 && <Callout kind="warn">
        {calcs.unsupported.join(', ')} {calcs.unsupported.length === 1 ? 'uses a custom script' : 'use custom scripts'} that this app does not run, for safety. {calcs.unsupported.length === 1 ? 'Its value is' : 'Their values are'} left as they are.
      </Callout>}
      {fields?.map((f) => {
        if (f.type === 'text') {
          if (isCalculated(f.name)) {
            return <Field key={f.name} label={`${f.name} — calculated`}><Input value={formatValue(computed[f.name], formatOf(f.name))} readOnly disabled /></Field>;
          }
          const fmt = formatOf(f.name);
          const shown = fmt && values[f.name] ? formatValue(values[f.name], fmt) : '';
          return (
            <Field key={f.name} label={f.name} hint={shown && shown !== values[f.name] ? `Shows as ${shown}` : undefined}>
              {f.multiline ? <TextArea rows={3} value={values[f.name] || ''} onChange={(e) => set(f.name, e.target.value)} disabled={f.readOnly} /> : <Input value={values[f.name] || ''} onChange={(e) => set(f.name, e.target.value)} disabled={f.readOnly} />}
            </Field>
          );
        }
        if (f.type === 'checkbox') return <Checkbox key={f.name} label={f.name} checked={!!values[f.name]} onChange={(v) => set(f.name, v)} disabled={f.readOnly} />;
        if (f.type === 'radio' || f.type === 'dropdown') return <Field key={f.name} label={f.name}><Select value={values[f.name] || ''} onChange={(v) => set(f.name, v)} options={[['', '—'], ...f.options.map((o) => [o, o])]} /></Field>;
        if (f.type === 'list') return <Field key={f.name} label={f.name}><select multiple={f.multi} className="input" value={values[f.name] || []} onChange={(e) => set(f.name, [...e.target.selectedOptions].map((o) => o.value))}>{f.options.map((o) => <option key={o}>{o}</option>)}</select></Field>;
        return <Field key={f.name} label={f.name}><Callout kind="info">{f.type} field — not editable here</Callout></Field>;
      })}
    </Modal>
  );
}
