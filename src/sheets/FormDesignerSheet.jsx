import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout, Checkbox, Empty, Field, Icon, Input, Select, TextArea } from '../components/ui.jsx';
import { useStore, useActive, useActions } from '../state/store.js';
import { pageOp } from '../state/menuActions.js';
import { pageLines } from '../core/pdfEngine.js';
import {
  FIELD_TYPES, fieldTypeLabel, listFieldsDetailed, deleteFormFields,
  updateFormField, setTabOrder, detectFieldCandidates, uniqueFieldName,
} from '../core/formOps.js';
import { readCalculations, setCalculation, parseExpression } from '../core/formCalc.js';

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
  const { closeSheet, toast, busy, patchTab, updateAnnot, removeAnnot, goToPage } = useActions('closeSheet', 'toast', 'busy', 'patchTab', 'updateAnnot', 'removeAnnot', 'goToPage');

  const [existing, setExisting] = useState(null);
  const [calcs, setCalcs] = useState({ fields: {}, order: [] });
  const [selected, setSelected] = useState(null);
  const [order, setOrder] = useState([]);
  const [orderPage, setOrderPage] = useState(tab?.page || 1);
  const [detecting, setDetecting] = useState(false);

  const pending = useMemo(() => (tab?.annots || []).filter((a) => a.type === 'field'), [tab?.annots]);

  const reload = useCallback(async () => {
    if (!tab?.bytes) return;
    try {
      const [list, c] = await Promise.all([listFieldsDetailed(tab.bytes), readCalculations(tab.bytes).catch(() => ({ fields: {}, order: [] }))]);
      setExisting(list); setCalcs(c);
    }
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
  const applyCalc = async (opts) => {
    if (!selectedField) return;
    closeSheet();
    await pageOp('Set calculation', (b) => setCalculation(b, selectedField.name, opts));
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
      {selectedField?.type === 'text' && (
        <CalcEditor field={selectedField} current={calcs.fields[selectedField.name]}
          others={(existing || []).filter((f) => f.name !== selectedField.name && f.type === 'text').map((f) => f.name)}
          onApply={applyCalc} />
      )}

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

const FONT_SIZES = [[0, 'Auto'], ...[8, 9, 10, 11, 12, 14, 16, 18, 24].map((n) => [n, `${n} pt`])];
const BORDER_WIDTHS = [[0, 'None'], [1, 'Thin'], [2, 'Medium'], [3, 'Thick']];

/** A colour picker with a "none" option — a field's border or fill can be transparent. */
function ColorOrNone({ label, value, onChange, fallback }) {
  return (
    <Field label={label}>
      <div className="row tight">
        <input type="color" value={value || fallback} disabled={!value} onChange={(e) => onChange(e.target.value)} aria-label={label} />
        <Checkbox label="None" checked={!value} onChange={(none) => onChange(none ? null : fallback)} />
      </div>
    </Field>
  );
}

function FieldProps({ field, onApply }) {
  const [name, setName] = useState(field.name);
  const [tooltip, setTooltip] = useState(field.tooltip || '');
  const [required, setRequired] = useState(field.required);
  const [readOnly, setReadOnly] = useState(field.readOnly);
  const [options, setOptions] = useState((field.options || []).join('\n'));
  const [look, setLook] = useState(field.appearance || {});
  const [multiline, setMultiline] = useState(!!field.multiline);
  const [maxLength, setMaxLength] = useState(field.maxLength ?? '');
  const [align, setAlign] = useState(field.align || 'left');
  useEffect(() => {
    setName(field.name); setTooltip(field.tooltip || '');
    setRequired(field.required); setReadOnly(field.readOnly);
    setOptions((field.options || []).join('\n'));
    setLook(field.appearance || {});
    setMultiline(!!field.multiline); setMaxLength(field.maxLength ?? ''); setAlign(field.align || 'left');
  }, [field]);
  const patchLook = (p) => setLook((l) => ({ ...l, ...p }));

  const hasOptions = field.type === 'dropdown' || field.type === 'list';
  const isText = field.type === 'text';
  const hasText = isText || hasOptions || field.type === 'button';
  // only send what changed, so untouched settings stay exactly as the file had them
  const lookPatch = () => {
    const before = field.appearance || {};
    const out = {};
    for (const k of ['borderColor', 'backgroundColor', 'borderWidth', 'fontSize', 'textColor']) if (look[k] !== before[k]) out[k] = look[k];
    return Object.keys(out).length ? { appearance: out } : {};
  };
  return (
    <div className="form-props">
      <h4 className="form-heading">“{field.name}” properties</h4>
      <div className="row">
        <Field label="Name" className="grow"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Tooltip" className="grow"><Input value={tooltip} onChange={(e) => setTooltip(e.target.value)} placeholder="Shown on hover" /></Field>
      </div>
      {hasOptions && <Field label="Options (one per line)"><TextArea rows={4} value={options} onChange={(e) => setOptions(e.target.value)} /></Field>}
      {isText && (
        <div className="row">
          <Field label="Alignment"><Select value={align} onChange={setAlign} options={[['left', 'Left'], ['center', 'Center'], ['right', 'Right']]} /></Field>
          <Field label="Max characters"><Input type="number" min={0} value={maxLength} onChange={(e) => setMaxLength(e.target.value)} placeholder="No limit" style={{ width: 110 }} /></Field>
          <Checkbox label="Multi-line" checked={multiline} onChange={setMultiline} />
        </div>
      )}
      <h4 className="form-heading">Appearance</h4>
      <div className="row form-look">
        <ColorOrNone label="Border" value={look.borderColor} fallback="#000000" onChange={(v) => patchLook({ borderColor: v })} />
        <Field label="Border width"><Select value={look.borderWidth ?? 1} onChange={(v) => patchLook({ borderWidth: Number(v) })} options={BORDER_WIDTHS} /></Field>
        <ColorOrNone label="Fill" value={look.backgroundColor} fallback="#ffffff" onChange={(v) => patchLook({ backgroundColor: v })} />
        {hasText && <>
          <Field label="Text size"><Select value={look.fontSize ?? 0} onChange={(v) => patchLook({ fontSize: Number(v) })} options={FONT_SIZES} /></Field>
          <Field label="Text colour"><div className="row tight"><input type="color" value={look.textColor || '#000000'} onChange={(e) => patchLook({ textColor: e.target.value })} aria-label="Text colour" /></div></Field>
        </>}
      </div>
      <div className="row">
        <Checkbox label="Required" checked={required} onChange={setRequired} />
        <Checkbox label="Read-only" checked={readOnly} onChange={setReadOnly} />
        <span style={{ flex: 1 }} />
        <Button size="sm" variant="primary" onClick={() => onApply({
          name, tooltip, required, readOnly,
          ...(hasOptions ? { options: options.split('\n').map((o) => o.trim()).filter(Boolean) } : {}),
          ...(isText ? { align, multiline, maxLength: maxLength === '' ? 0 : Number(maxLength) } : {}),
          ...lookPatch(),
        })}>Apply changes</Button>
      </div>
    </div>
  );
}

const CALC_KINDS = [['none', 'No calculation'], ['SUM', 'Sum of fields'], ['PRD', 'Product of fields'], ['AVG', 'Average of fields'], ['MIN', 'Smallest of fields'], ['MAX', 'Largest of fields'], ['sfn', 'Formula']];
const FORMAT_KINDS = [['none', 'As typed'], ['number', 'Number'], ['currency', 'Currency'], ['percent', 'Percentage'], ['date', 'Date'], ['phone', 'Phone number'], ['zip', 'ZIP code'], ['ssn', 'Social Security number']];
const DATE_PATTERNS = [['mm/dd/yyyy', '09/23/2026'], ['dd/mm/yyyy', '23/09/2026'], ['yyyy-mm-dd', '2026-09-23'], ['mmm d, yyyy', 'Sep 23, 2026'], ['d mmmm yyyy', '23 September 2026']];

/** Calculation and display format of a text field, written as Acrobat writes them. */
function CalcEditor({ field, current, others, onApply }) {
  const c = current?.calc, f = current?.format;
  const initialKind = !c ? 'none' : c.type === 'simple' ? c.op : c.type === 'sfn' ? 'sfn' : 'custom';
  const initialFormat = !f ? 'none' : f.type === 'number' ? (f.currency ? 'currency' : 'number') : f.type === 'special' ? ['zip', 'zip', 'phone', 'ssn'][f.kind] || 'none' : f.type === 'unsupported' ? 'none' : f.type;
  const [kind, setKind] = useState(initialKind);
  const [picked, setPicked] = useState(new Set(c?.type === 'simple' ? c.fields : []));
  const [expr, setExpr] = useState(c?.type === 'sfn' ? c.expr : '');
  const [fmt, setFmt] = useState(initialFormat);
  const [decimals, setDecimals] = useState(f?.decimals ?? 2);
  const [currency, setCurrency] = useState(f?.currency || '$');
  const [pattern, setPattern] = useState(f?.pattern || 'mm/dd/yyyy');
  const [readOnly, setReadOnly] = useState(true);
  useEffect(() => { setKind(initialKind); setPicked(new Set(c?.type === 'simple' ? c.fields : [])); setExpr(c?.type === 'sfn' ? c.expr : ''); setFmt(initialFormat); }, [field.name]); // eslint-disable-line

  let exprError = '';
  if (kind === 'sfn' && expr.trim()) { try { parseExpression(expr, { sfn: true }); } catch (e) { exprError = e.message; } }

  const build = () => {
    const calc = kind === 'none' ? null : kind === 'custom' ? undefined : kind === 'sfn' ? { type: 'sfn', expr } : { type: 'simple', op: kind, fields: [...picked] };
    const format = fmt === 'none' ? null
      : fmt === 'number' ? { type: 'number', decimals: Number(decimals), currency: '' }
      : fmt === 'currency' ? { type: 'number', decimals: Number(decimals), currency, prepend: true }
      : fmt === 'percent' ? { type: 'percent', decimals: Number(decimals) }
      : fmt === 'date' ? { type: 'date', pattern }
      : { type: 'special', kind: { zip: 0, phone: 2, ssn: 3 }[fmt] };
    return { calc, format, ...(calc ? { readOnly } : {}) };
  };
  const invalid = (kind !== 'none' && kind !== 'sfn' && kind !== 'custom' && picked.size === 0) || (kind === 'sfn' && (!expr.trim() || !!exprError));

  return (
    <div className="form-props">
      <h4 className="form-heading">Calculation &amp; format</h4>
      {kind === 'custom' && <Callout kind="warn">This field has a custom script this app does not run. Choose a calculation below to replace it, or leave it as it is.</Callout>}
      <div className="row">
        <Field label="Value" className="grow"><Select value={kind} onChange={setKind} options={kind === 'custom' ? [['custom', 'Keep the custom script'], ...CALC_KINDS] : CALC_KINDS} /></Field>
        <Field label="Show as" className="grow"><Select value={fmt} onChange={setFmt} options={FORMAT_KINDS} /></Field>
        {['number', 'currency', 'percent'].includes(fmt) && <Field label="Decimals"><Input type="number" min={0} max={6} value={decimals} onChange={(e) => setDecimals(e.target.value)} style={{ width: 70 }} /></Field>}
        {fmt === 'currency' && <Field label="Symbol"><Input value={currency} onChange={(e) => setCurrency(e.target.value)} style={{ width: 60 }} /></Field>}
        {fmt === 'date' && <Field label="Pattern"><Select value={pattern} onChange={setPattern} options={DATE_PATTERNS.map(([p, ex]) => [p, `${p}  (${ex})`])} /></Field>}
      </div>
      {['SUM', 'PRD', 'AVG', 'MIN', 'MAX'].includes(kind) && (
        <Field label="Of these fields">
          <div className="calc-fields">
            {others.length ? others.map((n) => (
              <Checkbox key={n} label={n} checked={picked.has(n)} onChange={(on) => setPicked((p) => { const x = new Set(p); if (on) x.add(n); else x.delete(n); return x; })} />
            )) : <small className="muted">There are no other text fields yet.</small>}
          </div>
        </Field>
      )}
      {kind === 'sfn' && (
        <Field label="Formula" hint={exprError || `Use field names with + − × ÷ and brackets, e.g. Qty * Price. Available: ${others.slice(0, 8).join(', ')}${others.length > 8 ? '…' : ''}`}>
          <Input value={expr} onChange={(e) => setExpr(e.target.value)} placeholder="Qty * Price" className="mono" />
        </Field>
      )}
      <div className="row">
        {kind !== 'none' && kind !== 'custom' && <Checkbox label="Make the field read-only (people should not type over a calculated value)" checked={readOnly} onChange={setReadOnly} />}
        <span style={{ flex: 1 }} />
        <Button size="sm" variant="primary" disabled={invalid} onClick={() => onApply(build())}>Apply calculation</Button>
      </div>
    </div>
  );
}
