import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout, Checkbox, Empty, Field, Icon, Input, Select, TextArea } from '../components/ui.jsx';
import { useStore, useActive } from '../state/store.js';
import { pageOp } from '../state/menuActions.js';
import { pageLines } from '../core/pdfEngine.js';
import {
  FIELD_TYPES, fieldTypeLabel, listFieldsDetailed, deleteFormFields,
  updateFormField, setTabOrder, detectFieldCandidates, uniqueFieldName,
} from '../core/formOps.js';

const ICON_OF = Object.fromEntries(FIELD_TYPES.map(([id, , icon]) => [id, icon]));

/** Reading order: top of the page first, then left to right. */
const readingOrder = (a, b) => {
  const ay = a.rect?.[3] ?? 0, by = b.rect?.[3] ?? 0;
  if (Math.abs(ay - by) > 8) return by - ay;
  return (a.rect?.[0] ?? 0) - (b.rect?.[0] ?? 0);
};

function PendingList({ pending, onPatch, onRemove }) {
  if (!pending.length) return null;
  return (
    <>
      <Callout kind="info">
        {pending.length} field{pending.length === 1 ? '' : 's'} drawn but not written into the document yet. Edit them here, then <b>Apply</b>.
      </Callout>
      {pending.map((a) => (
        <div className="form-row" key={a.id}>
          <Icon name={ICON_OF[a.fieldType] || 'Square'} size={15} />
          <Input className="grow" value={a.name} onChange={(e) => onPatch(a.id, { name: e.target.value })} aria-label="Field name" />
          <Select value={a.fieldType} onChange={(v) => onPatch(a.id, { fieldType: v })} options={FIELD_TYPES.map(([id, label]) => [id, label])} />
          <span className="form-page">p{a.page}</span>
          <Checkbox label="Req." checked={!!a.required} onChange={(v) => onPatch(a.id, { required: v })} />
          <button className="icon-button" title="Delete" onClick={() => onRemove(a.id)}><Icon name="Trash2" size={14} /></button>
        </div>
      ))}
    </>
  );
}

export default function FormDesignerSheet({ detect: detectOnOpen = false }) {
  const tab = useActive();
  const { closeSheet, toast, busy, patchTab, updateAnnot, removeAnnot, goToPage } = useStore();

  const [existing, setExisting] = useState(null);
  const [selected, setSelected] = useState(null);
  const [order, setOrder] = useState([]);
  const [orderPage, setOrderPage] = useState(tab?.page || 1);
  const [detecting, setDetecting] = useState(false);

  const pending = useMemo(() => (tab?.annots || []).filter((a) => a.type === 'field'), [tab?.annots]);

  const reload = useCallback(async () => {
    if (!tab?.bytes) return;
    try { setExisting(await listFieldsDetailed(tab.bytes)); }
    catch (e) { toast(`Could not read the form: ${e.message}`, { error: true }); setExisting([]); }
  }, [tab?.bytes, toast]);

  useEffect(() => { reload(); }, [reload]);

  useEffect(() => {
    if (!existing) return;
    setOrder(existing.filter((f) => f.page === orderPage).sort(readingOrder).map((f) => f.name));
  }, [existing, orderPage]);

  const patchPending = (id, patch) => updateAnnot(id, patch, { undoable: false });
  const selectedField = existing?.find((f) => f.name === selected) || null;

  // ── auto-detect ───────────────────────────────────────────────────────────
  const runDetect = useCallback(async () => {
    if (!tab?.pdf) return;
    setDetecting(true);
    try {
      const found = [];
      const taken = new Set([...(existing || []).map((f) => f.name), ...pending.map((p) => p.name)]);
      for (let n = 1; n <= tab.numPages; n++) {
        const page = await tab.pdf.getPage(n);
        const lines = await pageLines(page);
        for (const c of detectFieldCandidates(lines)) {
          const name = c.label ? c.label.replace(/[^\w]+/g, '') || uniqueFieldName('text', taken) : uniqueFieldName('text', taken);
          const unique = taken.has(name) ? uniqueFieldName('text', taken) : name;
          taken.add(unique);
          found.push({ type: 'field', fieldType: 'text', name: unique, page: n, rect: c.rect, tooltip: c.label });
        }
      }
      if (!found.length) {
        toast('No fill-in lines found. Draw fields by hand from the Form tab.', { error: true });
        return;
      }
      const s = useStore.getState();
      patchTab(tab.id, (t) => ({
        annots: [...t.annots, ...found.map((f) => ({ ...f, id: `fld-${Math.random().toString(36).slice(2)}`, created: Date.now() }))],
        undo: [...t.undo, { bytes: t.bytes, annots: t.annots, page: t.page, label: 'Detect form fields' }].slice(-50),
        redo: [], dirty: true,
      }));
      void s;
      toast(`${found.length} field${found.length === 1 ? '' : 's'} detected — check the boxes before applying.`, { icon: 'check' });
    } catch (e) {
      toast(`Detection failed: ${e.message}`, { error: true });
    } finally { setDetecting(false); }
  }, [tab, existing, pending, patchTab, toast]);

  // Wait for the existing-field list before auto-detecting, so detected names
  // cannot collide with fields already in the document. Runs once.
  const autoDetected = useRef(false);
  useEffect(() => {
    if (!detectOnOpen || existing === null || autoDetected.current) return;
    autoDetected.current = true;
    runDetect();
  }, [detectOnOpen, existing, runDetect]);

  // ── actions on fields already in the document ─────────────────────────────
  const applyProps = async (patch) => {
    if (!selectedField) return;
    closeSheet();
    await pageOp('Edit field', (b) => updateFormField(b, selectedField.name, patch));
  };
  const removeExisting = async (name) => {
    const r = await window.pdfEditor.message({
      type: 'question', message: `Delete the field “${name}”?`,
      detail: 'Any value it holds is removed with it.', buttons: ['Delete', 'Cancel'], defaultId: 1, cancelId: 1,
    });
    if (r !== 0) return;
    closeSheet();
    await pageOp('Delete field', async (b) => (await deleteFormFields(b, [name])).bytes);
  };
  const applyOrder = async () => {
    closeSheet();
    await pageOp('Set tab order', (b) => setTabOrder(b, orderPage - 1, order));
  };
  const move = (i, delta) => {
    const j = i + delta;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j], next[i]];
    setOrder(next);
  };

  const applyPending = async () => {
    if (!pending.length) return;
    closeSheet();
    // writeAnnotations turns `field` annots into real AcroForm fields
    await busy('Adding fields…', () => useStore.getState().replaceBytes(tab.id, (b) => b, { label: 'Add form fields' }));
    toast(`${pending.length} field${pending.length === 1 ? '' : 's'} added to the document`, { icon: 'check' });
  };

  const pageOptions = Array.from({ length: tab?.numPages || 1 }, (_, i) => [i + 1, `Page ${i + 1}`]);

  return (
    <Modal title="Form Fields" icon="ClipboardCheck" width={760} tall
      subtitle={existing ? `${existing.length} field${existing.length === 1 ? '' : 's'} in the document${pending.length ? ` · ${pending.length} pending` : ''}` : 'Reading form…'}
      onClose={closeSheet}
      footer={<>
        <Button icon="WandSparkles" onClick={runDetect} loading={detecting}>Detect fields</Button>
        <span style={{ flex: 1 }} />
        <Button onClick={closeSheet}>Close</Button>
        <Button variant="primary" icon="Check" onClick={applyPending} disabled={!pending.length}>
          {pending.length ? `Apply ${pending.length} field${pending.length === 1 ? '' : 's'}` : 'Apply fields'}
        </Button>
      </>}>

      <PendingList pending={pending} onPatch={patchPending} onRemove={removeAnnot} />

      <h4 className="form-heading">In the document</h4>
      {existing?.length === 0 && (
        <Empty icon="ClipboardX" title="No form fields yet"
          hint="Switch to the Form ribbon tab and drag on the page to add one, or use Detect fields on a flat form." />
      )}
      {existing?.map((f) => (
        <div className={`form-row ${selected === f.name ? 'on' : ''}`} key={f.name} onClick={() => setSelected(selected === f.name ? null : f.name)}>
          <Icon name={ICON_OF[f.type] || 'Square'} size={15} />
          <span className="form-name grow">{f.name}</span>
          <span className="form-type">{fieldTypeLabel(f.type)}</span>
          {f.required && <span className="form-flag">required</span>}
          {f.readOnly && <span className="form-flag">read-only</span>}
          <button className="icon-button" title="Go to this field" onClick={(e) => { e.stopPropagation(); goToPage(f.page); }}>
            <Icon name="Crosshair" size={14} />
          </button>
          <button className="icon-button" title="Delete field" onClick={(e) => { e.stopPropagation(); removeExisting(f.name); }}>
            <Icon name="Trash2" size={14} />
          </button>
        </div>
      ))}

      {selectedField && <FieldProps field={selectedField} onApply={applyProps} />}

      {existing?.length > 1 && <>
        <h4 className="form-heading">Tab order</h4>
        <div className="row">
          <Field label="Page" inline><Select value={orderPage} onChange={(v) => setOrderPage(Number(v))} options={pageOptions} /></Field>
          <span style={{ flex: 1 }} />
          <Button size="sm" icon="ArrowDownWideNarrow" onClick={() => setOrder(existing.filter((f) => f.page === orderPage).sort(readingOrder).map((f) => f.name))}>
            Reading order
          </Button>
          <Button size="sm" variant="primary" onClick={applyOrder} disabled={order.length < 2}>Apply order</Button>
        </div>
        {order.length < 2
          ? <Callout kind="info">This page has fewer than two fields, so there is nothing to order.</Callout>
          : order.map((name, i) => (
            <div className="form-row" key={name}>
              <span className="form-page">{i + 1}</span>
              <span className="form-name grow">{name}</span>
              <button className="icon-button" disabled={i === 0} onClick={() => move(i, -1)} title="Move up"><Icon name="ArrowUp" size={14} /></button>
              <button className="icon-button" disabled={i === order.length - 1} onClick={() => move(i, 1)} title="Move down"><Icon name="ArrowDown" size={14} /></button>
            </div>
          ))}
      </>}
    </Modal>
  );
}

function FieldProps({ field, onApply }) {
  const [name, setName] = useState(field.name);
  const [tooltip, setTooltip] = useState(field.tooltip || '');
  const [required, setRequired] = useState(field.required);
  const [readOnly, setReadOnly] = useState(field.readOnly);
  const [options, setOptions] = useState((field.options || []).join('\n'));
  useEffect(() => {
    setName(field.name); setTooltip(field.tooltip || '');
    setRequired(field.required); setReadOnly(field.readOnly);
    setOptions((field.options || []).join('\n'));
  }, [field]);

  const hasOptions = field.type === 'dropdown' || field.type === 'list';
  return (
    <div className="form-props">
      <h4 className="form-heading">“{field.name}” properties</h4>
      <div className="row">
        <Field label="Name" className="grow"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Tooltip" className="grow"><Input value={tooltip} onChange={(e) => setTooltip(e.target.value)} placeholder="Shown on hover" /></Field>
      </div>
      {hasOptions && <Field label="Options (one per line)"><TextArea rows={4} value={options} onChange={(e) => setOptions(e.target.value)} /></Field>}
      <div className="row">
        <Checkbox label="Required" checked={required} onChange={setRequired} />
        <Checkbox label="Read-only" checked={readOnly} onChange={setReadOnly} />
        <span style={{ flex: 1 }} />
        <Button size="sm" variant="primary" onClick={() => onApply({
          name, tooltip, required, readOnly,
          ...(hasOptions ? { options: options.split('\n').map((o) => o.trim()).filter(Boolean) } : {}),
        })}>Apply changes</Button>
      </div>
    </div>
  );
}
