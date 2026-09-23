// Form authoring: creating, editing and ordering AcroForm fields.
//
// Filling existing fields lives in pdfOps (listFormFields / setFormFields);
// this module is about building the form in the first place.
//
// A field spec is what the UI draws and this module turns into a real field:
//   { fieldType, name, page (1-based), rect [x1,y1,x2,y2] in PDF user space,
//     required, readOnly, tooltip, fontSize, align, defaultValue,
//     multiline, maxLength, comb, password,      // text
//     options: [],                               // dropdown / list
//     exportValue,                               // one radio button
//     multi,                                     // list
//     label,                                     // button caption
//     borderColor, backgroundColor, borderWidth }
import {
  PDFName, PDFArray, PDFDict, PDFString, PDFHexString, PDFNumber,
  StandardFonts, rgb,
  PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown, PDFOptionList, PDFButton, PDFSignature,
} from 'pdf-lib';
import { load, save } from './pdfOps.js';
import { hexToRgb, rgbToHex } from './util.js';

export const FIELD_TYPES = [
  ['text', 'Text Field', 'TextCursorInput'],
  ['checkbox', 'Check Box', 'SquareCheck'],
  ['radio', 'Radio Button', 'CircleDot'],
  ['dropdown', 'Dropdown', 'ChevronDown'],
  ['list', 'List Box', 'List'],
  ['signature', 'Signature Field', 'PenLine'],
  ['button', 'Button', 'RectangleHorizontal'],
];

const TYPE_LABEL = Object.fromEntries(FIELD_TYPES.map(([id, label]) => [id, label]));
export const fieldTypeLabel = (t) => TYPE_LABEL[t] || t;

const PREFIX = { text: 'Text', checkbox: 'Check', radio: 'Group', dropdown: 'Dropdown', list: 'List', signature: 'Signature', button: 'Button' };

/** A field name that is not taken yet, e.g. Text1, Text2… */
export function uniqueFieldName(fieldType, taken) {
  const used = taken instanceof Set ? taken : new Set(taken || []);
  const base = PREFIX[fieldType] || 'Field';
  for (let i = 1; i < 10000; i++) {
    const name = `${base}${i}`;
    if (!used.has(name)) return name;
  }
  return `${base}${Date.now()}`;
}

const toColor = (hex) => { const c = hexToRgb(hex); return rgb(c.r, c.g, c.b); };
const normRect = ([a, b, c, d]) => [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];

/**
 * pdf-lib insets a widget by borderWidth/2 and grows it by borderWidth so the
 * border straddles the edge of the box you ask for. Compensate, so the widget
 * rectangle ends up exactly where the user drew it.
 */
function placement(spec) {
  const [x1, y1, x2, y2] = normRect(spec.rect);
  const bw = spec.borderWidth ?? 1;
  const w = Math.max(2 + bw, x2 - x1), h = Math.max(2 + bw, y2 - y1);
  const out = {
    x: x1 + bw / 2, y: y1 + bw / 2,
    width: w - bw, height: h - bw,
    borderWidth: bw,
  };
  if (spec.borderColor) out.borderColor = toColor(spec.borderColor);
  if (spec.backgroundColor) out.backgroundColor = toColor(spec.backgroundColor);
  if (spec.textColor) out.textColor = toColor(spec.textColor);
  return out;
}

/** Flags shared by every field type. /TU is the tooltip Acrobat shows on hover. */
function applyCommon(field, spec) {
  if (spec.required) field.enableRequired();
  if (spec.readOnly) field.enableReadOnly();
  if (spec.tooltip) {
    try { field.acroField.dict.set(PDFName.of('TU'), PDFHexString.fromText(spec.tooltip)); } catch { /* tooltip is optional */ }
  }
}

/**
 * A signature field, which pdf-lib cannot create: an /FT /Sig widget with no
 * value, ready for someone to sign later.
 */
function addSignatureField(doc, page, spec, name) {
  const [x1, y1, x2, y2] = normRect(spec.rect);
  const widget = doc.context.obj({
    Type: 'Annot', Subtype: 'Widget', FT: 'Sig',
    Rect: [x1, y1, x2, y2],
    T: PDFHexString.fromText(name),
    F: 4,
    P: page.ref,
    AP: { N: doc.context.register(doc.context.formXObject([], { BBox: [0, 0, x2 - x1, y2 - y1], Resources: {} })) },
  });
  if (spec.tooltip) widget.set(PDFName.of('TU'), PDFHexString.fromText(spec.tooltip));
  if (spec.required) widget.set(PDFName.of('Ff'), PDFNumber.of(2));
  const ref = doc.context.register(widget);

  let annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (!annots) { annots = doc.context.obj([]); page.node.set(PDFName.of('Annots'), annots); }
  annots.push(ref);

  const form = doc.getForm();
  const fields = form.acroForm.dict.lookupMaybe(PDFName.of('Fields'), PDFArray);
  if (fields) fields.push(ref);
  // SigFlags: signatures exist in this document
  const flags = form.acroForm.dict.lookupMaybe(PDFName.of('SigFlags'), PDFNumber);
  form.acroForm.dict.set(PDFName.of('SigFlags'), PDFNumber.of((flags?.asNumber() ?? 0) | 1));
  return ref;
}

/**
 * Add field specs to an already-open PDFDocument.
 *
 * Radio specs that share a name become one group with one button per spec, which
 * is how radio buttons actually work — the caller draws one box per option.
 * Returns { created, skipped: [{ name, reason }] }.
 */
export async function applyFieldSpecs(doc, specs) {
  if (!specs?.length) return { created: 0, skipped: [] };
  const form = doc.getForm();
  const pages = doc.getPages();
  const skipped = [];
  let created = 0;

  const existing = new Set(form.getFields().map((f) => f.getName()));
  const radios = new Map();
  const singles = [];

  for (const spec of specs) {
    if (spec.fieldType === 'radio') {
      const key = spec.name || 'Group';
      if (!radios.has(key)) radios.set(key, []);
      radios.get(key).push(spec);
    } else singles.push(spec);
  }

  const pageOf = (spec) => pages[Math.min(Math.max(1, spec.page || 1), pages.length) - 1];

  for (const spec of singles) {
    const name = spec.name || uniqueFieldName(spec.fieldType, existing);
    if (existing.has(name)) { skipped.push({ name, reason: 'a field with this name already exists' }); continue; }
    const page = pageOf(spec);
    if (!page) { skipped.push({ name, reason: 'page not found' }); continue; }
    try {
      if (spec.fieldType === 'signature') { addSignatureField(doc, page, spec, name); }
      else if (spec.fieldType === 'text') {
        const f = form.createTextField(name);
        if (spec.multiline) f.enableMultiline();
        if (spec.password) f.enablePassword();
        if (spec.comb && spec.maxLength) f.enableCombing();
        if (spec.maxLength) f.setMaxLength(Number(spec.maxLength));
        if (spec.align) f.setAlignment(ALIGN[spec.align] ?? 0);
        if (spec.defaultValue) f.setText(String(spec.defaultValue));
        applyCommon(f, spec);
        f.addToPage(page, placement(spec));
        // the size lives in /DA, which only exists once the field has a widget
        if (spec.fontSize) f.setFontSize(Number(spec.fontSize));
      } else if (spec.fieldType === 'checkbox') {
        const f = form.createCheckBox(name);
        applyCommon(f, spec);
        f.addToPage(page, placement(spec));
        if (spec.defaultValue) f.check();
      } else if (spec.fieldType === 'dropdown') {
        const f = form.createDropdown(name);
        f.addOptions(spec.options?.length ? spec.options : ['Option 1', 'Option 2']);
        if (spec.editable) f.enableEditing();
        applyCommon(f, spec);
        f.addToPage(page, placement(spec));
        if (spec.fontSize) f.setFontSize(Number(spec.fontSize));
        if (spec.defaultValue) { try { f.select(String(spec.defaultValue)); } catch { /* not an option */ } }
      } else if (spec.fieldType === 'list') {
        const f = form.createOptionList(name);
        f.addOptions(spec.options?.length ? spec.options : ['Option 1', 'Option 2']);
        if (spec.multi) f.enableMultiselect();
        applyCommon(f, spec);
        f.addToPage(page, placement(spec));
        if (spec.defaultValue) { try { f.select(String(spec.defaultValue)); } catch { /* not an option */ } }
      } else if (spec.fieldType === 'button') {
        const f = form.createButton(name);
        applyCommon(f, spec);
        f.addToPage(spec.label || name, page, placement(spec));
      } else { skipped.push({ name, reason: `unknown field type ${spec.fieldType}` }); continue; }
      existing.add(name);
      created++;
    } catch (e) {
      // never leave a half-built field behind
      try { form.removeField(form.getField(name)); } catch { /* it was never created */ }
      skipped.push({ name, reason: e.message });
    }
  }

  for (const [key, group] of radios) {
    const name = existing.has(key) ? uniqueFieldName('radio', existing) : key;
    try {
      const f = form.createRadioGroup(name);
      applyCommon(f, group[0]);
      group.forEach((spec, i) => {
        const page = pageOf(spec);
        if (!page) return;
        f.addOptionToPage(spec.exportValue || `Choice${i + 1}`, page, placement(spec));
        created++;
      });
      existing.add(name);
    } catch (e) {
      skipped.push({ name, reason: e.message });
    }
  }

  return { created, skipped };
}

const ALIGN = { left: 0, center: 1, right: 2 };

/** Add fields to a document and return new bytes. */
export async function createFormFields(bytes, specs) {
  const doc = await load(bytes);
  const result = await applyFieldSpecs(doc, specs);
  const out = await save(doc, { updateFieldAppearances: true });
  return { bytes: out, ...result };
}

/** Every field with the page and rectangle of each of its widgets. */
export async function listFieldsDetailed(bytes) {
  const doc = await load(bytes);
  let form;
  try { form = doc.getForm(); } catch { return []; }
  const pageRefs = doc.getPages().map((p) => p.ref);
  const indexOfPage = (ref) => { const i = pageRefs.findIndex((r) => r === ref || (ref && r.tag === ref.tag)); return i < 0 ? 0 : i; };

  const typeOf = (f) => {
    if (f instanceof PDFTextField) return 'text';
    if (f instanceof PDFCheckBox) return 'checkbox';
    if (f instanceof PDFRadioGroup) return 'radio';
    if (f instanceof PDFDropdown) return 'dropdown';
    if (f instanceof PDFOptionList) return 'list';
    if (f instanceof PDFSignature) return 'signature';
    if (f instanceof PDFButton) return 'button';
    return 'unknown';
  };

  return form.getFields().map((f) => {
    const widgets = (() => { try { return f.acroField.getWidgets(); } catch { return []; } })();
    const places = widgets.map((w) => {
      let rect = null, page = 1;
      try { const r = w.getRectangle(); rect = [r.x, r.y, r.x + r.width, r.y + r.height]; } catch { /* malformed widget */ }
      try { page = indexOfPage(w.P()) + 1; } catch { /* keep page 1 */ }
      return { page, rect };
    });
    let tooltip = '';
    try { tooltip = f.acroField.dict.lookupMaybe(PDFName.of('TU'), PDFString, PDFHexString)?.decodeText() || ''; } catch { /* optional */ }
    const text = f instanceof PDFTextField;
    return {
      name: f.getName(),
      type: typeOf(f),
      required: f.isRequired?.() || false,
      readOnly: f.isReadOnly?.() || false,
      tooltip,
      options: f.getOptions?.() || [],
      appearance: readAppearance(f, widgets[0]),
      ...(text ? {
        multiline: f.isMultiline(),
        maxLength: f.getMaxLength() ?? null,
        align: ['left', 'center', 'right'][f.getAlignment?.() ?? 0] || 'left',
      } : {}),
      widgets: places,
      page: places[0]?.page ?? 1,
      rect: places[0]?.rect ?? null,
    };
  });
}

export async function deleteFormFields(bytes, names) {
  const doc = await load(bytes);
  const form = doc.getForm();
  let removed = 0;
  for (const name of names) {
    try { form.removeField(form.getField(name)); removed++; }
    catch (e) { console.warn('remove field', name, e.message); }
  }
  return { bytes: await save(doc), removed };
}

export async function renameFormField(bytes, oldName, newName) {
  const doc = await load(bytes);
  const form = doc.getForm();
  if (form.getFields().some((f) => f.getName() === newName)) throw new Error(`A field called “${newName}” already exists.`);
  const field = form.getField(oldName);
  field.acroField.dict.set(PDFName.of('T'), PDFHexString.fromText(newName));
  return save(doc);
}

// ── appearance ─────────────────────────────────────────────────────────────
// Border and background live on each widget (/MK /BC, /MK /BG, /BS /W); text
// size and colour live in the default appearance string (/DA), e.g.
// "/Helv 10 Tf 0 0 1 rg". A size of 0 means "auto-fit".

const colorToHex = (c) => {
  if (!c?.length) return null;
  if (c.length === 1) return rgbToHex(c[0], c[0], c[0]);
  if (c.length === 3) return rgbToHex(c[0], c[1], c[2]);
  if (c.length === 4) return rgbToHex((1 - c[0]) * (1 - c[3]), (1 - c[1]) * (1 - c[3]), (1 - c[2]) * (1 - c[3]));
  return null;
};
const hexToComponents = (hex) => { const c = hexToRgb(hex); return [c.r, c.g, c.b]; };

/** Parse a default appearance string into { fontSize, textColor }. */
export function parseDA(da) {
  const out = { fontSize: null, textColor: null };
  if (!da) return out;
  const tf = /(\d*\.?\d+)\s+Tf/.exec(da);
  if (tf) out.fontSize = Number(tf[1]);
  let m = /(\d*\.?\d+)\s+(\d*\.?\d+)\s+(\d*\.?\d+)\s+rg/.exec(da);
  if (m) out.textColor = rgbToHex(Number(m[1]), Number(m[2]), Number(m[3]));
  else if ((m = /(\d*\.?\d+)\s+g(\s|$)/.exec(da))) out.textColor = rgbToHex(Number(m[1]), Number(m[1]), Number(m[1]));
  return out;
}

/** Rewrite the size and/or colour in a default appearance string, keeping the font. */
export function withDA(da, { fontSize, textColor } = {}) {
  let s = da || '/Helv 0 Tf 0 g';
  if (fontSize != null) s = /\d*\.?\d+\s+Tf/.test(s) ? s.replace(/(\/[^\s/]+\s+)\d*\.?\d+(\s+Tf)/, `$1${Number(fontSize)}$2`) : `/Helv ${Number(fontSize)} Tf ${s}`;
  if (textColor) {
    const [r, g, b] = hexToComponents(textColor).map((v) => Math.round(v * 1000) / 1000);
    s = s.replace(/\s*\d*\.?\d+\s+\d*\.?\d+\s+\d*\.?\d+\s+\d*\.?\d+\s+k/g, '').replace(/\s*\d*\.?\d+\s+\d*\.?\d+\s+\d*\.?\d+\s+rg/g, '').replace(/\s*\d*\.?\d+\s+g(?=\s|$)/g, '');
    s = `${s.trim()} ${r} ${g} ${b} rg`;
  }
  return s.trim();
}

function readAppearance(field, widget) {
  const out = { borderColor: null, backgroundColor: null, borderWidth: 1, fontSize: null, textColor: null };
  if (!widget) return out;
  try {
    const mk = widget.getAppearanceCharacteristics();
    out.borderColor = colorToHex(mk?.getBorderColor());
    out.backgroundColor = colorToHex(mk?.getBackgroundColor());
  } catch { /* no /MK */ }
  try { const w = widget.getBorderStyle()?.getWidth(); if (w != null) out.borderWidth = w; } catch { /* no /BS */ }
  let da;
  try { da = widget.getDefaultAppearance() || field.acroField.getDefaultAppearance(); } catch { /* no /DA */ }
  const parsed = parseDA(da);
  out.fontSize = parsed.fontSize;
  out.textColor = parsed.textColor;
  return out;
}

/**
 * Apply appearance changes to every widget of a field. `null` for a colour
 * removes it (transparent); undefined leaves it alone.
 */
function applyAppearance(field, a) {
  const widgets = (() => { try { return field.acroField.getWidgets(); } catch { return []; } })();
  for (const w of widgets) {
    if (a.borderColor !== undefined || a.backgroundColor !== undefined) {
      const mk = w.getOrCreateAppearanceCharacteristics();
      if (a.borderColor === null) mk.dict.delete(PDFName.of('BC'));
      else if (a.borderColor) mk.setBorderColor(hexToComponents(a.borderColor));
      if (a.backgroundColor === null) mk.dict.delete(PDFName.of('BG'));
      else if (a.backgroundColor) mk.setBackgroundColor(hexToComponents(a.backgroundColor));
    }
    if (a.borderWidth != null) w.getOrCreateBorderStyle().setWidth(Number(a.borderWidth));
    if (a.fontSize != null || a.textColor) {
      let da;
      try { da = w.getDefaultAppearance() || field.acroField.getDefaultAppearance(); } catch { /* none yet */ }
      w.setDefaultAppearance(withDA(da, a));
    }
  }
  if (a.fontSize != null || a.textColor) {
    let da;
    try { da = field.acroField.getDefaultAppearance(); } catch { /* none yet */ }
    try { field.acroField.setDefaultAppearance(withDA(da, a)); } catch { /* field kinds without /DA */ }
  }
}

/** Update the properties of an existing field in place. */
export async function updateFormField(bytes, name, patch) {
  const doc = await load(bytes);
  const form = doc.getForm();
  const field = form.getField(name);
  if (patch.appearance) {
    applyAppearance(field, patch.appearance);
    form.markFieldAsDirty(field.ref);   // so its appearance stream is redrawn
  }
  if (patch.required != null) patch.required ? field.enableRequired() : field.disableRequired();
  if (patch.readOnly != null) patch.readOnly ? field.enableReadOnly() : field.disableReadOnly();
  if (patch.tooltip != null) field.acroField.dict.set(PDFName.of('TU'), PDFHexString.fromText(patch.tooltip));
  if (field instanceof PDFTextField) {
    if (patch.multiline != null) patch.multiline ? field.enableMultiline() : field.disableMultiline();
    if (patch.maxLength != null) patch.maxLength ? field.setMaxLength(Number(patch.maxLength)) : field.removeMaxLength();
    if (patch.align != null) field.setAlignment(ALIGN[patch.align] ?? 0);
    if (patch.fontSize) field.setFontSize(Number(patch.fontSize));
  }
  if ((field instanceof PDFDropdown || field instanceof PDFOptionList) && Array.isArray(patch.options)) field.setOptions(patch.options);
  if (patch.name && patch.name !== name) {
    if (form.getFields().some((f) => f.getName() === patch.name)) throw new Error(`A field called “${patch.name}” already exists.`);
    field.acroField.dict.set(PDFName.of('T'), PDFHexString.fromText(patch.name));
  }
  const font = await doc.embedFont(StandardFonts.Helvetica);
  try { form.updateFieldAppearances(font); } catch { /* appearances are regenerated on save too */ }
  return save(doc, { updateFieldAppearances: true });
}

/**
 * Set the order in which Tab moves between fields on a page.
 *
 * Readers walk the page's /Annots array, so ordering that array is what
 * actually changes tab behaviour; /Tabs /S tells the reader to honour it.
 */
export async function setTabOrder(bytes, pageIndex, names) {
  const doc = await load(bytes);
  const page = doc.getPages()[pageIndex];
  if (!page) throw new Error('No such page.');

  const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (!annots) return save(doc);

  /** The field name an annotation belongs to: its own /T, or an ancestor's. */
  const nameOfAnnot = (ref) => {
    let dict = doc.context.lookup(ref);
    for (let depth = 0; dict && depth < 8; depth++) {
      const t = dict.lookupMaybe?.(PDFName.of('T'), PDFString, PDFHexString);
      if (t) return t.decodeText();
      dict = dict.lookupMaybe?.(PDFName.of('Parent'), PDFDict);
    }
    return null;
  };

  const rank = new Map(names.map((n, i) => [n, i]));
  const sorted = [...annots.asArray()].sort((a, b) => {
    const ra = rank.get(nameOfAnnot(a)) ?? Number.MAX_SAFE_INTEGER;
    const rb = rank.get(nameOfAnnot(b)) ?? Number.MAX_SAFE_INTEGER;
    return ra - rb;
  });
  while (annots.size() > 0) annots.remove(0);
  for (const ref of sorted) annots.push(ref);
  page.node.set(PDFName.of('Tabs'), PDFName.of('S'));
  return save(doc);
}

/**
 * Guess where fields belong on a flat form.
 *
 * Only reports the pattern that can be detected reliably from the text layer:
 * a run of underscores acting as a fill-in line, and a label ending in a colon
 * followed by blank space. Anything cleverer than that produces boxes in the
 * wrong places, so the user reviews and adjusts what comes back.
 *
 * `lines` comes from pdfEngine.pageLines(): [{ text, x, y, width, height }].
 */
export function detectFieldCandidates(lines, { pageHeight, minWidth = 40 } = {}) {
  const out = [];
  for (const line of lines || []) {
    const text = line.text || '';
    const runs = [...text.matchAll(/_{4,}/g)];
    if (!runs.length) continue;
    const perChar = line.width / Math.max(1, text.length);
    for (const run of runs) {
      const x = line.x + run.index * perChar;
      const width = run[0].length * perChar;
      if (width < minWidth) continue;
      // The label is what sits between the previous fill-in line and this one,
      // so a row like "City: ____ Postcode: ____" yields City, then Postcode.
      const before = text.slice(0, run.index);
      const sinceLastRun = before.slice(before.lastIndexOf('_') + 1);
      const label = sinceLastRun.replace(/[:\s.]+$/, '').trim().split(/\s{2,}/).pop() || '';
      const height = Math.max(14, line.height * 1.3);
      out.push({
        fieldType: 'text',
        label: label.slice(0, 40),
        rect: [x, line.y, x + width, line.y + height],
      });
    }
  }
  return out;
}
