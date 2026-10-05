// Form calculations and formats — totals, formulas, currency and dates.
//
// PDF forms keep these as small JavaScript programs attached to each field
// (/AA /C calculate, /F format, /K keystroke) and run them in document order
// (/AcroForm /CO). Running a document's scripts is a security risk, so nothing
// here evaluates JavaScript. Instead the programs Acrobat itself generates are
// recognised and re-implemented:
//   AFSimple_Calculate("SUM"|"PRD"|"AVG"|"MIN"|"MAX", fields)
//   simplified field notation   /** BVCALC Qty * Price EVCALC **/ …
//   one-line formulas           event.value = this.getField("A").value * 1.2;
//   AFNumber_Format, AFPercent_Format, AFDate_FormatEx, AFSpecial_Format
// Any other script is reported as unsupported and left exactly as it is.
import { PDFName, PDFDict, PDFArray, PDFString, PDFHexString, PDFStream, PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown, PDFOptionList, StandardFonts } from 'pdf-lib';
import { load, save } from './pdfOps.js';
import { decodeStream } from './pdfStreams.js';

// ── reading scripts ──────────────────────────────────────────────────────────

function scriptOf(doc, action) {
  const a = action instanceof PDFDict ? action : null;
  if (!a) return null;
  const js = a.lookup(PDFName.of('JS'));
  if (js instanceof PDFString || js instanceof PDFHexString) return js.decodeText();
  if (js instanceof PDFStream) return decodeStream(js);
  return null;
}

/** The additional-actions scripts of a field (merged with its first widget). */
function actionsOf(doc, field) {
  const out = {};
  const dicts = [field.acroField.dict];
  try { const w = field.acroField.getWidgets()[0]; if (w) dicts.push(w.dict); } catch { /* no widgets */ }
  for (const d of dicts) {
    const aa = d.lookupMaybe(PDFName.of('AA'), PDFDict);
    if (!aa) continue;
    for (const key of ['C', 'F', 'K', 'V']) if (out[key] == null) { const s = scriptOf(doc, aa.lookup(PDFName.of(key))); if (s) out[key] = s; }
  }
  return out;
}

const quoted = (s) => [...String(s).matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g)].map((m) => (m[1] ?? m[2]).replace(/\\(.)/g, '$1'));

/** Understand a calculate script. */
export function parseCalculation(script) {
  if (!script || !script.trim()) return null;
  let m = /AFSimple_Calculate\(\s*["'](SUM|PRD|AVG|MIN|MAX)["']\s*,\s*(new\s+Array\s*\(([^)]*)\)|["'][^"']*["'])\s*\)/i.exec(script);
  if (m) {
    const fields = m[3] != null ? quoted(m[3]) : quoted(m[2])[0].split(',').map((x) => x.trim()).filter(Boolean);
    return { type: 'simple', op: m[1].toUpperCase(), fields };
  }
  m = /\/\*\*\s*BVCALC\s*([\s\S]*?)\s*EVCALC\s*\*\*\//.exec(script);
  if (m) {
    try { return { type: 'sfn', expr: m[1], ast: parseExpression(m[1], { sfn: true }) }; }
    catch (e) { return { type: 'unsupported', script, reason: e.message }; }
  }
  m = /^\s*(?:var\s+\w+\s*;\s*)?event\.value\s*=\s*([\s\S]+?)\s*;?\s*$/.exec(script);
  if (m) {
    try { return { type: 'expr', expr: m[1], ast: parseExpression(m[1], { sfn: false }) }; }
    catch (e) { return { type: 'unsupported', script, reason: e.message }; }
  }
  return { type: 'unsupported', script, reason: 'This calculation is a custom script.' };
}

/** Understand a format script. */
export function parseFormat(script) {
  if (!script) return null;
  let m = /AFNumber_Format\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*\d+\s*,\s*["']([^"']*)["']\s*,\s*(true|false)\s*\)/.exec(script);
  if (m) return { type: 'number', decimals: +m[1], sepStyle: +m[2], negStyle: +m[3], currency: m[4], prepend: m[5] === 'true' };
  m = /AFPercent_Format\(\s*(\d+)\s*,\s*(\d+)/.exec(script);
  if (m) return { type: 'percent', decimals: +m[1], sepStyle: +m[2] };
  m = /AFDate_FormatEx\(\s*["']([^"']+)["']\s*\)/.exec(script);
  if (m) return { type: 'date', pattern: m[1] };
  m = /AFDate_Format\(\s*(\d+)\s*\)/.exec(script);
  if (m) return { type: 'date', pattern: ['m/d', 'm/d/yy', 'mm/dd/yy', 'mm/yy', 'd-mmm', 'd-mmm-yy', 'dd-mmm-yy', 'yy-mm-dd', 'mmm-yy', 'mmmm-yy', 'mmm d, yyyy', 'mmmm d, yyyy', 'm/d/yy h:MM tt', 'm/d/yy HH:MM'][+m[1]] || 'mm/dd/yyyy' };
  m = /AFSpecial_Format\(\s*(\d)\s*\)/.exec(script);
  if (m) return { type: 'special', kind: +m[1] };
  return { type: 'unsupported', script };
}

// ── a safe expression language ───────────────────────────────────────────────

const FUNCS = {
  'Math.round': Math.round, 'Math.floor': Math.floor, 'Math.ceil': Math.ceil, 'Math.abs': Math.abs,
  'Math.min': Math.min, 'Math.max': Math.max, 'Math.pow': Math.pow, 'Math.sqrt': Math.sqrt,
  Number: (x) => toNumber(x), parseFloat: (x) => toNumber(x), AFMakeNumber: (x) => toNumber(x),
};

function tokenizeExpr(src, { sfn }) {
  const out = [];
  let i = 0;
  const s = String(src);
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    // this.getField("X").value / getField('X').valueAsString → a field reference
    const gf = /^(?:this\.)?getField\(\s*(["'])((?:[^"'\\]|\\.)*)\1\s*\)\.value(?:AsString)?/.exec(s.slice(i));
    if (gf) { out.push({ t: 'field', v: gf[2].replace(/\\(.)/g, '$1') }); i += gf[0].length; continue; }
    const num = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
    if (num) { out.push({ t: 'num', v: Number(num[1]) }); i += num[0].length; continue; }
    if ('+-*/(),'.includes(c)) { out.push({ t: c }); i++; continue; }
    const fn = /^(Math\.(?:round|floor|ceil|abs|min|max|pow|sqrt)|Number|parseFloat|AFMakeNumber)\s*(?=\()/.exec(s.slice(i));
    if (fn) { out.push({ t: 'fn', v: fn[1] }); i += fn[0].length; continue; }
    if (sfn) {
      // simplified field notation: bare field names, special characters escaped with \
      let name = '';
      while (i < s.length && (s[i] === '\\' || /[\w.]/.test(s[i]))) { if (s[i] === '\\') { name += s[i + 1] ?? ''; i += 2; } else name += s[i++]; }
      if (name) { out.push({ t: 'field', v: name }); continue; }
    }
    throw new Error(`Unsupported text in the formula: “${s.slice(i, i + 20)}”`);
  }
  return out;
}

/** Parse arithmetic over field references into a small tree. No eval, ever. */
export function parseExpression(src, opts = {}) {
  const toks = tokenizeExpr(src, opts);
  let i = 0;
  const peek = () => toks[i];
  const take = (t) => { if (peek()?.t !== t) throw new Error(`Expected “${t}” in the formula.`); return toks[i++]; };
  const expr = () => {
    let n = term();
    while (peek()?.t === '+' || peek()?.t === '-') { const op = toks[i++].t; n = { op, a: n, b: term() }; }
    return n;
  };
  const term = () => {
    let n = unary();
    while (peek()?.t === '*' || peek()?.t === '/') { const op = toks[i++].t; n = { op, a: n, b: unary() }; }
    return n;
  };
  const unary = () => (peek()?.t === '-' ? (i++, { op: 'neg', a: unary() }) : peek()?.t === '+' ? (i++, unary()) : primary());
  const primary = () => {
    const t = peek();
    if (!t) throw new Error('The formula ends too early.');
    if (t.t === 'num') { i++; return { num: t.v }; }
    if (t.t === 'field') { i++; return { field: t.v }; }
    if (t.t === 'fn') {
      i++; take('(');
      const args = [];
      if (peek()?.t !== ')') { args.push(expr()); while (peek()?.t === ',') { i++; args.push(expr()); } }
      take(')');
      return { fn: t.v, args };
    }
    if (t.t === '(') { i++; const n = expr(); take(')'); return n; }
    throw new Error(`Unexpected “${t.t}” in the formula.`);
  };
  const tree = expr();
  if (i < toks.length) throw new Error('The formula has extra text at the end.');
  return tree;
}

/** Field names an expression reads. */
export function fieldsIn(node, out = new Set()) {
  if (!node) return out;
  if (node.field) out.add(node.field);
  if (node.a) fieldsIn(node.a, out);
  if (node.b) fieldsIn(node.b, out);
  for (const x of node.args || []) fieldsIn(x, out);
  return out;
}

/** Acrobat's AFMakeNumber: currency and thousands separators ignored, empty is 0. */
export function toNumber(v) {
  if (typeof v === 'number') return v;
  if (v == null || v === '' || v === false) return 0;
  if (v === true) return 1;
  let s = String(v).trim();
  const negParen = /^\(.*\)$/.test(s);
  s = s.replace(/[^\d.,\-]/g, '');
  // the separator that comes last, followed by one or two digits, is the decimal point: 1.234,56 or 1,234.56
  const lastComma = s.lastIndexOf(','), lastDot = s.lastIndexOf('.');
  if (lastComma > lastDot && /,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = parseFloat(s);
  return Number.isFinite(n) ? (negParen ? -Math.abs(n) : n) : 0;
}

function evalNode(node, get) {
  if ('num' in node) return node.num;
  if ('field' in node) return toNumber(get(node.field));
  if (node.fn) return FUNCS[node.fn](...node.args.map((a) => evalNode(a, get)));
  const a = evalNode(node.a, get);
  if (node.op === 'neg') return -a;
  const b = evalNode(node.b, get);
  if (node.op === '+') return a + b;
  if (node.op === '-') return a - b;
  if (node.op === '*') return a * b;
  return b === 0 ? NaN : a / b;
}

function evalCalc(calc, get) {
  if (calc.type === 'simple') {
    const nums = calc.fields.map((f) => toNumber(get(f)));
    if (!nums.length) return 0;
    if (calc.op === 'SUM') return nums.reduce((x, y) => x + y, 0);
    if (calc.op === 'PRD') return nums.reduce((x, y) => x * y, 1);
    if (calc.op === 'AVG') return nums.reduce((x, y) => x + y, 0) / nums.length;
    if (calc.op === 'MIN') return Math.min(...nums);
    return Math.max(...nums);
  }
  return evalNode(calc.ast, get);
}

/** Clean up floating-point noise: 0.1 + 0.2 → 0.3. */
const tidy = (n) => (Number.isFinite(n) ? Math.round(n * 1e10) / 1e10 : '');

/**
 * Run every calculation, in the form's calculation order, over `values`.
 * Returns a new values object; unsupported calculations leave their field alone.
 */
export function recalculate(values, calcs, order = []) {
  const out = { ...values };
  const names = Object.keys(calcs).filter((n) => calcs[n]?.calc && calcs[n].calc.type !== 'unsupported');
  const ordered = [...order.filter((n) => names.includes(n)), ...names.filter((n) => !order.includes(n))];
  const get = (n) => out[n];
  for (const n of ordered) out[n] = String(tidy(evalCalc(calcs[n].calc, get)));
  return out;
}

// ── formatting ───────────────────────────────────────────────────────────────

function groupDigits(intPart, sep) {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Read a date the way people type it: ISO, m/d/y, d.m.y, or text months. */
export function parseDate(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/.exec(s);
  if (m) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return new Date(y, +m[1] - 1, +m[2]); }
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/.exec(s);
  if (m) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return new Date(y, +m[2] - 1, +m[1]); }
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t);
}

function formatDate(d, pattern) {
  const pad = (n) => String(n).padStart(2, '0');
  return pattern.replace(/yyyy|yy|mmmm|mmm|mm|m|dd|d|HH|h|MM|tt/g, (t) => ({
    yyyy: d.getFullYear(), yy: pad(d.getFullYear() % 100), mmmm: MONTHS[d.getMonth()], mmm: MONTHS[d.getMonth()].slice(0, 3),
    mm: pad(d.getMonth() + 1), m: d.getMonth() + 1, dd: pad(d.getDate()), d: d.getDate(),
    HH: pad(d.getHours()), h: d.getHours() % 12 || 12, MM: pad(d.getMinutes()), tt: d.getHours() < 12 ? 'am' : 'pm',
  })[t]);
}

/** A value as the field's format displays it. Unparseable input is shown as typed. */
export function formatValue(value, format) {
  if (!format || format.type === 'unsupported' || value == null || value === '') return value ?? '';
  if (format.type === 'number' || format.type === 'percent') {
    const raw = String(value).trim();
    if (!/\d/.test(raw)) return raw;
    let n = toNumber(raw) * (format.type === 'percent' ? 100 : 1);
    const neg = n < 0;
    n = Math.abs(n);
    const [ip, fp] = n.toFixed(format.decimals).split('.');
    const [thou, dec] = [[',', '.'], ['', '.'], ['.', ','], ['', ','], ["'", '.']][format.sepStyle] || [',', '.'];
    let s = groupDigits(ip, thou) + (fp ? dec + fp : '');
    if (format.type === 'percent') s += '%';
    else if (format.currency) s = format.prepend ? format.currency + s : s + format.currency;
    if (neg) s = format.negStyle === 2 || format.negStyle === 3 ? `(${s})` : `-${s}`;
    return s;
  }
  if (format.type === 'date') {
    const d = parseDate(value);
    return d ? formatDate(d, format.pattern) : String(value);
  }
  if (format.type === 'special') {
    const digits = String(value).replace(/\D/g, '');
    if (format.kind === 0 && digits.length === 5) return digits;
    if (format.kind === 1 && digits.length === 9) return `${digits.slice(0, 5)}-${digits.slice(5)}`;
    if (format.kind === 2 && digits.length === 10) return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
    if (format.kind === 2 && digits.length === 7) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
    if (format.kind === 3 && digits.length === 9) return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
    return String(value);
  }
  return value;
}

// ── document level ───────────────────────────────────────────────────────────

/**
 * Every field's calculation and format, plus the calculation order.
 * Returns { fields: { name: { calc, format } }, order: [names], unsupported: [names] }.
 */
export async function readCalculations(bytes) {
  const doc = await load(bytes);
  let form;
  try { form = doc.getForm(); } catch { return { fields: {}, order: [], unsupported: [] }; }
  const fields = {};
  const byRef = new Map();
  for (const f of form.getFields()) {
    byRef.set(f.acroField.ref, f.getName());
    const a = actionsOf(doc, f);
    const calc = parseCalculation(a.C);
    const format = parseFormat(a.F);
    if (calc || format) fields[f.getName()] = { calc, format };
  }
  const co = form.acroForm.dict.lookupMaybe(PDFName.of('CO'), PDFArray);
  const order = (co?.asArray() || []).map((r) => byRef.get(r)).filter(Boolean);
  const unsupported = Object.entries(fields).filter(([, v]) => v.calc?.type === 'unsupported' || v.format?.type === 'unsupported').map(([n]) => n);
  return { fields, order, unsupported };
}

const jsAction = (doc, code) => doc.context.obj({ S: 'JavaScript', JS: PDFHexString.fromText(code) });
const jsString = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** SFN → the JavaScript Acrobat writes for it. */
function sfnToJs(node) {
  if ('num' in node) return String(node.num);
  if ('field' in node) return `AFMakeNumber(getField(${jsString(node.field)}).value)`;
  if (node.fn) return `${node.fn}(${node.args.map(sfnToJs).join(', ')})`;
  if (node.op === 'neg') return `-(${sfnToJs(node.a)})`;
  return `(${sfnToJs(node.a)} ${node.op} ${sfnToJs(node.b)})`;
}
const sfnSource = (name) => name.replace(/[^\w.]/g, (c) => `\\${c}`);

/**
 * Set (or clear, with null) a field's calculation and/or format, as the same
 * scripts Acrobat writes — so the form keeps working there too.
 *   calc:   { type: 'simple', op, fields } | { type: 'sfn', expr } | null
 *   format: { type: 'number', decimals, sepStyle, negStyle, currency, prepend } | { type: 'percent', decimals }
 *           | { type: 'date', pattern } | { type: 'special', kind } | null
 * Pass `undefined` to leave one of them as it is.
 */
export async function setCalculation(bytes, name, { calc, format, readOnly } = {}) {
  const doc = await load(bytes);
  const form = doc.getForm();
  const field = form.getField(name);
  const dict = field.acroField.dict;
  let aa = dict.lookupMaybe(PDFName.of('AA'), PDFDict);
  if (!aa) { aa = doc.context.obj({}); dict.set(PDFName.of('AA'), aa); }
  const names = new Set(form.getFields().map((f) => f.getName()));

  if (calc !== undefined) {
    let co = form.acroForm.dict.lookupMaybe(PDFName.of('CO'), PDFArray);
    const ref = field.acroField.ref;
    if (calc === null) {
      aa.delete(PDFName.of('C'));
      if (co) form.acroForm.dict.set(PDFName.of('CO'), doc.context.obj(co.asArray().filter((r) => r !== ref)));
    } else {
      let code;
      if (calc.type === 'simple') {
        const missing = calc.fields.filter((f) => !names.has(f));
        if (missing.length) throw new Error(`No field called ${missing.map((m) => `“${m}”`).join(', ')}.`);
        if (calc.fields.includes(name)) throw new Error('A field cannot include itself in its own total.');
        code = `AFSimple_Calculate(${jsString(calc.op)}, new Array (${calc.fields.map(jsString).join(', ')}));`;
      } else {
        const ast = parseExpression(calc.expr, { sfn: true });
        const used = [...fieldsIn(ast)];
        const missing = used.filter((f) => !names.has(f));
        if (missing.length) throw new Error(`No field called ${missing.map((m) => `“${m}”`).join(', ')}.`);
        if (used.includes(name)) throw new Error('A field cannot use itself in its own formula.');
        const src = calc.expr.replace(/\s+/g, ' ').trim();
        code = `/** BVCALC ${src} EVCALC **/ event.value = ${sfnToJs(ast)};`;
      }
      aa.set(PDFName.of('C'), jsAction(doc, code));
      if (!co) { co = doc.context.obj([]); form.acroForm.dict.set(PDFName.of('CO'), co); }
      if (!co.asArray().includes(ref)) co.push(ref);
    }
  }

  if (format !== undefined) {
    if (format === null) { aa.delete(PDFName.of('F')); aa.delete(PDFName.of('K')); }
    else {
      let f, k;
      if (format.type === 'number') {
        const args = `${format.decimals ?? 2}, ${format.sepStyle ?? 0}, ${format.negStyle ?? 0}, 0, ${jsString(format.currency || '')}, ${format.prepend !== false}`;
        f = `AFNumber_Format(${args});`; k = `AFNumber_Keystroke(${args});`;
      } else if (format.type === 'percent') {
        f = `AFPercent_Format(${format.decimals ?? 2}, ${format.sepStyle ?? 0});`; k = `AFPercent_Keystroke(${format.decimals ?? 2}, ${format.sepStyle ?? 0});`;
      } else if (format.type === 'date') {
        f = `AFDate_FormatEx(${jsString(format.pattern || 'mm/dd/yyyy')});`; k = `AFDate_KeystrokeEx(${jsString(format.pattern || 'mm/dd/yyyy')});`;
      } else if (format.type === 'special') {
        f = `AFSpecial_Format(${format.kind});`; k = `AFSpecial_Keystroke(${format.kind});`;
      } else throw new Error('Unknown format.');
      aa.set(PDFName.of('F'), jsAction(doc, f));
      aa.set(PDFName.of('K'), jsAction(doc, k));
    }
  }
  if (readOnly != null) (readOnly ? field.enableReadOnly() : field.disableReadOnly());
  return save(doc);
}

/**
 * Fill a form: apply `values`, run the calculations, and draw each formatted
 * field formatted while storing its plain value (as Acrobat does), so the
 * form still calculates correctly when reopened anywhere.
 * Returns { bytes, values, unsupported }.
 */
export async function fillForm(bytes, values, { flatten = false } = {}) {
  const { fields: calcs, order, unsupported } = await readCalculations(bytes);
  const doc = await load(bytes);
  const form = doc.getForm();
  const current = {};
  for (const f of form.getFields()) if (f instanceof PDFTextField) current[f.getName()] = f.getText() || '';
  const merged = recalculate({ ...current, ...values }, calcs, order);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const raw = new Map();
  for (const [name, value] of Object.entries(merged)) {
    let f;
    try { f = form.getField(name); } catch { continue; }
    if (!(f instanceof PDFTextField)) {
      try {
        if (f instanceof PDFCheckBox) (value ? f.check() : f.uncheck());
        else if (f instanceof PDFRadioGroup) { if (value) f.select(String(value)); }
        else if (f instanceof PDFDropdown) { if (value) f.select(String(value)); else f.clear?.(); }
        else if (f instanceof PDFOptionList) f.select(Array.isArray(value) ? value : [value].filter(Boolean));
      } catch { /* a value the field does not offer */ }
      continue;
    }
    const fmt = calcs[name]?.format;
    const shown = String(formatValue(value, fmt));
    f.setText(shown);
    if (shown !== String(value ?? '')) raw.set(name, String(value ?? ''));
  }
  try { form.updateFieldAppearances(font); } catch { /* appearances are regenerated on save too */ }
  // the drawn appearance stays formatted; the stored value goes back to plain
  for (const [name, v] of raw) form.getField(name).acroField.dict.set(PDFName.of('V'), PDFHexString.fromText(v));
  if (flatten) form.flatten();
  return { bytes: await save(doc, { updateFieldAppearances: false }), values: merged, unsupported };
}
