// Editing the text that is actually on the page — not an overlay on top of it.
//
// A line of text is found by interpreting the page's content stream (text and
// graphics matrices, font, spacing), then replaced *in place*: the operators
// that drew it are rewritten where they stand, so the new text keeps the
// original graphics state, colour, reading order and accessibility tags.
//
// Three rules keep this safe:
//   1. Later text must not move. A show operator can depend on where the
//      previous one ended, so after the new text a TJ displacement puts the
//      text position back exactly where the old text left it.
//   2. The original font is reused only when every new character is provably
//      available in it; otherwise a matching standard font is substituted and
//      the caller is told.
//   3. Every edit is verified by re-reading the page. If the old text survives,
//      the new text is missing, or any other line changed, the edit is refused.
//
// Scope: one line at a time, horizontal text, fonts with known widths. Text
// inside a form XObject is editable when that form is drawn in one place only;
// a shared template, rotated text and paragraph reflow are out of scope and
// reported as not editable rather than attempted.
import { PDFName, PDFDict, PDFArray, PDFNumber, PDFStream } from 'pdf-lib';
import { Font as StdFont, FontNames, Encodings } from '@pdf-lib/standard-fonts';
import { load, save } from './pdfOps.js';
import { tokenize } from './contentStream.js';
import { pageContent, decodeStream } from './pdfStreams.js';

// ── strings in content streams ──────────────────────────────────────────────

/** A literal `(...)` or hex `<...>` string token to its bytes. */
export function stringBytes(token) {
  const s = token;
  if (s[0] === '<') {
    const hex = s.slice(1, -1).replace(/[^0-9a-fA-F]/g, '');
    const padded = hex.length % 2 ? `${hex}0` : hex;
    const out = [];
    for (let i = 0; i < padded.length; i += 2) out.push(parseInt(padded.slice(i, i + 2), 16));
    return out;
  }
  const body = s.slice(1, -1);
  const out = [];
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== '\\') { out.push(body.charCodeAt(i) & 0xff); continue; }
    const n = body[++i];
    if (n === undefined) break;
    if (n === 'n') out.push(10);
    else if (n === 'r') out.push(13);
    else if (n === 't') out.push(9);
    else if (n === 'b') out.push(8);
    else if (n === 'f') out.push(12);
    else if (n === '\r') { if (body[i + 1] === '\n') i++; }           // line continuation
    else if (n === '\n') { /* line continuation */ }
    else if (/[0-7]/.test(n)) {
      let oct = n;
      while (oct.length < 3 && /[0-7]/.test(body[i + 1] || '')) oct += body[++i];
      out.push(parseInt(oct, 8) & 0xff);
    } else out.push(n.charCodeAt(0) & 0xff);                          // \( \) \\ and unknown escapes
  }
  return out;
}

const hexOf = (bytes) => `<${bytes.map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()}>`;
const fmt = (n) => { const r = Math.round(n * 1000) / 1000; return Object.is(r, -0) ? '0' : String(r); };

// ── encodings ───────────────────────────────────────────────────────────────

const WIN = { codeToUni: new Map(), codeToName: new Map(), nameToUni: new Map() };
for (const [cp, [code, name]] of Object.entries(Encodings.WinAnsi.unicodeMappings)) {
  WIN.codeToUni.set(code, String.fromCodePoint(Number(cp)));
  WIN.codeToName.set(code, name);
  WIN.nameToUni.set(name, String.fromCodePoint(Number(cp)));
}
// StandardEncoding differs from WinAnsi in the printable ASCII range only here
const STANDARD_OVERRIDES = new Map([[0x27, ['’', 'quoteright']], [0x60, ['‘', 'quoteleft']]]);

export function glyphNameToUnicode(name) {
  if (WIN.nameToUni.has(name)) return WIN.nameToUni.get(name);
  let m = /^uni([0-9A-Fa-f]{4})$/.exec(name);
  if (m) return String.fromCharCode(parseInt(m[1], 16));
  m = /^u([0-9A-Fa-f]{4,6})$/.exec(name);
  if (m) return String.fromCodePoint(parseInt(m[1], 16));
  const extra = { quoteright: '’', quoteleft: '‘', fi: 'fi', fl: 'fl', ff: 'ff', ffi: 'ffi', ffl: 'ffl', minus: '−', nbspace: ' ' };
  return extra[name] ?? null;
}

/** Parse a ToUnicode CMap into code → string, and the code width in bytes. */
export function parseToUnicode(text) {
  const map = new Map();
  let bytes = null;
  const utf16 = (hex) => {
    const h = hex.replace(/\s/g, '');
    let out = '';
    for (let i = 0; i + 3 < h.length; i += 4) out += String.fromCharCode(parseInt(h.slice(i, i + 4), 16));
    if (h.length === 2) out = String.fromCharCode(parseInt(h, 16));
    return out;
  };
  const cs = /begincodespacerange([\s\S]*?)endcodespacerange/.exec(text);
  if (cs) { const lo = /<([0-9a-fA-F]+)>/.exec(cs[1]); if (lo) bytes = lo[1].length / 2; }
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) {
      map.set(parseInt(m[1], 16), utf16(m[2]));
      bytes ??= m[1].length / 2;
    }
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]*>|\[[^\]]*\])/g)) {
      const lo = parseInt(m[1], 16), hi = parseInt(m[2], 16);
      bytes ??= m[1].length / 2;
      if (hi - lo > 65535) continue;
      if (m[3][0] === '[') {
        const list = [...m[3].matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => utf16(x[1]));
        for (let c = lo; c <= hi && c - lo < list.length; c++) map.set(c, list[c - lo]);
      } else {
        const base = utf16(m[3].slice(1, -1));
        if (!base) continue;
        const last = base.charCodeAt(base.length - 1);
        for (let c = lo; c <= hi; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(last + (c - lo)));
      }
    }
  }
  return { map, bytes: bytes || 1 };
}

// ── fonts ───────────────────────────────────────────────────────────────────

const STANDARD_14 = new Set(Object.values(FontNames));
const stdMetrics = new Map();
const stdFont = (name) => { if (!stdMetrics.has(name)) stdMetrics.set(name, StdFont.load(name)); return stdMetrics.get(name); };

const nameStr = (v) => (v instanceof PDFName ? v.asString().slice(1) : null);
const numOf = (v) => (v instanceof PDFNumber ? v.asNumber() : null);

/**
 * What a font can tell us: how codes decode to text, how wide each glyph is,
 * and whether a string can be encoded back into it.
 */
export class FontCodec {
  constructor(doc, dict) {
    this.doc = doc;
    this.dict = dict;
    this.subtype = nameStr(dict.get(PDFName.of('Subtype')));
    const base = nameStr(dict.get(PDFName.of('BaseFont'))) || '';
    this.subset = /^[A-Z]{6}\+/.test(base);
    this.baseName = base.replace(/^[A-Z]{6}\+/, '');
    this.decodeMap = new Map();
    this.widthOf = () => null;
    this.bytesPerCode = 1;
    this.supported = true;
    this.reason = '';

    const ctx = doc.context;
    let descriptor = dict.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);

    if (this.subtype === 'Type3') { this.supported = false; this.reason = 'Type 3 fonts are drawn glyph by glyph and cannot be edited.'; return; }

    if (this.subtype === 'Type0') {
      const enc = nameStr(dict.get(PDFName.of('Encoding')));
      if (enc !== 'Identity-H') { this.supported = false; this.reason = enc === 'Identity-V' ? 'Vertical text is not editable.' : 'This font uses a character map the editor does not read.'; return; }
      this.bytesPerCode = 2;
      const descArr = dict.lookupMaybe(PDFName.of('DescendantFonts'), PDFArray);
      const cid = descArr ? ctx.lookup(descArr.get(0), PDFDict) : null;
      descriptor = cid?.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict) || descriptor;
      const dw = numOf(cid?.get(PDFName.of('DW'))) ?? 1000;
      const widths = new Map();
      const w = cid?.lookupMaybe(PDFName.of('W'), PDFArray)?.asArray().map((x) => ctx.lookup(x)) || [];
      for (let i = 0; i < w.length;) {
        const first = numOf(w[i]);
        if (w[i + 1] instanceof PDFArray) {
          w[i + 1].asArray().forEach((x, k) => widths.set(first + k, numOf(ctx.lookup(x))));
          i += 2;
        } else {
          const last = numOf(w[i + 1]), val = numOf(w[i + 2]);
          for (let c = first; c <= last; c++) widths.set(c, val);
          i += 3;
        }
      }
      this.widthOf = (code) => widths.get(code) ?? dw;
    } else {
      // simple fonts
      const encoding = dict.lookup(PDFName.of('Encoding'));
      let base = 'Standard';
      let diffs = null;
      if (encoding instanceof PDFName) base = nameStr(encoding).replace(/Encoding$/, '');
      else if (encoding instanceof PDFDict) {
        base = (nameStr(encoding.get(PDFName.of('BaseEncoding'))) || 'StandardEncoding').replace(/Encoding$/, '');
        diffs = encoding.lookupMaybe(PDFName.of('Differences'), PDFArray);
      }
      const codeToName = new Map();
      for (let c = 0; c < 256; c++) {
        if (base === 'WinAnsi' || ((base === 'Standard' || base === 'MacRoman') && c >= 0x20 && c < 0x7f)) {
          const over = base === 'Standard' ? STANDARD_OVERRIDES.get(c) : null;
          const uni = over ? over[0] : WIN.codeToUni.get(c);
          const name = over ? over[1] : WIN.codeToName.get(c);
          if (uni) { this.decodeMap.set(c, uni); codeToName.set(c, name); }
        }
      }
      if (diffs) {
        let code = 0;
        for (const item of diffs.asArray()) {
          const v = ctx.lookup(item);
          if (v instanceof PDFNumber) { code = v.asNumber(); continue; }
          const name = nameStr(v);
          if (name) {
            codeToName.set(code, name);
            const uni = glyphNameToUnicode(name);
            if (uni) this.decodeMap.set(code, uni); else this.decodeMap.delete(code);
            code++;
          }
        }
      }
      const first = numOf(dict.get(PDFName.of('FirstChar')));
      const widthsArr = dict.lookupMaybe(PDFName.of('Widths'), PDFArray);
      const missing = numOf(descriptor?.get(PDFName.of('MissingWidth'))) ?? 0;
      if (widthsArr && first != null) {
        const ws = widthsArr.asArray().map((x) => numOf(ctx.lookup(x)));
        this.widthOf = (code) => ws[code - first] ?? missing;
      } else if (STANDARD_14.has(this.baseName)) {
        const metrics = stdFont(this.baseName);
        this.widthOf = (code) => { const n = codeToName.get(code); return n ? metrics.getWidthOfGlyph(n) ?? 0 : 0; };
      } else {
        this.supported = false; this.reason = 'The font carries no glyph widths, so edited text could not be positioned safely.';
      }
    }

    // ToUnicode is the most reliable account of what codes mean
    const tu = dict.lookup(PDFName.of('ToUnicode'));
    if (tu instanceof PDFStream) {
      const text = decodeStream(tu);
      if (text) {
        const { map, bytes } = parseToUnicode(text);
        for (const [code, uni] of map) this.decodeMap.set(code, uni);
        void bytes;   // Identity-H is always two bytes; simple fonts always one
      }
    }
    if (this.subtype === 'Type0' && !this.decodeMap.size) { this.supported = false; this.reason = 'The font has no Unicode map, so its text cannot be read back.'; }
    // Symbolic fonts without a Unicode map use a built-in encoding that cannot be trusted
    const symbolic = /^(Symbol|ZapfDingbats)$/.test(this.baseName)
      || (((numOf(descriptor?.get(PDFName.of('Flags'))) ?? 0) & 4) && !dict.get(PDFName.of('Encoding')));
    if (this.supported && symbolic && !(tu instanceof PDFStream)) { this.supported = false; this.reason = 'This is a symbol font, so its text cannot be read back reliably.'; }

    this.embedded = !!descriptor && ['FontFile', 'FontFile2', 'FontFile3'].some((k) => descriptor.get(PDFName.of(k)));
    this.standard14 = !this.embedded && STANDARD_14.has(this.baseName) ? this.baseName : null;
    this.ascent = (numOf(descriptor?.get(PDFName.of('Ascent'))) ?? 800) / 1000;
    this.descent = (numOf(descriptor?.get(PDFName.of('Descent'))) ?? -200) / 1000;
    const flags = numOf(descriptor?.get(PDFName.of('Flags'))) ?? 0;
    const weight = numOf(descriptor?.get(PDFName.of('FontWeight'))) ?? 400;
    const italicAngle = numOf(descriptor?.get(PDFName.of('ItalicAngle'))) ?? 0;
    this.bold = /bold|black|heavy|semibold|demi/i.test(this.baseName) || weight >= 600 || !!(flags & (1 << 18));
    this.italic = /italic|oblique/i.test(this.baseName) || italicAngle !== 0;
    this.serif = /times|serif|roman|georgia|garamond|cambria|book|minion|palatino/i.test(this.baseName) && !/sans/i.test(this.baseName);
    this.mono = /courier|mono|consol|code/i.test(this.baseName);

    this.encodeMap = new Map();
    for (const [code, uni] of this.decodeMap) if ([...uni].length === 1 && !this.encodeMap.has(uni)) this.encodeMap.set(uni, code);
  }

  codes(bytes) {
    const out = [];
    for (let i = 0; i + this.bytesPerCode - 1 < bytes.length; i += this.bytesPerCode) {
      out.push(this.bytesPerCode === 2 ? (bytes[i] << 8) | bytes[i + 1] : bytes[i]);
    }
    return out;
  }

  text(codes) { return codes.map((c) => this.decodeMap.get(c) ?? '�').join(''); }

  /**
   * Codes for `str`, or null if the font cannot show it. For a subset font a
   * code is only trusted if it already appears in the document with this
   * font — anything else may have no glyph in the subset.
   */
  encode(str, observed) {
    const out = [];
    for (const ch of str) {
      const code = this.encodeMap.get(ch);
      if (code == null) return null;
      if (this.subset && observed && !observed.has(code)) return null;
      if (this.embedded && ch !== ' ' && !(this.widthOf(code) > 0)) return null;
      out.push(code);
    }
    return out;
  }

  bytesFor(codes) { return codes.flatMap((c) => (this.bytesPerCode === 2 ? [(c >> 8) & 0xff, c & 0xff] : [c & 0xff])); }
}

// ── interpreting a page ─────────────────────────────────────────────────────

const IDENTITY = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];
const apply = (m, x, y) => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];

/** Advance of a run of codes in text-space units, per PDF 9.4.4. */
function advanceOf(codec, codes, st) {
  let tx = 0;
  for (const c of codes) {
    const w = (codec.widthOf(c) ?? 0) / 1000;
    const wordSpace = codec.bytesPerCode === 1 && c === 32 ? st.Tw : 0;
    tx += (w * st.Tfs + st.Tc + wordSpace) * st.Th;
  }
  return tx;
}

const MAX_FORM_DEPTH = 4;
const isForm = (obj) => obj instanceof PDFStream && nameStr(obj.dict.get(PDFName.of('Subtype'))) === 'Form';

/**
 * Every text-showing operator on a page, with where it starts, what it says
 * and how far it advances. Text inside form XObjects is followed too; each
 * show records the stream (`source`) it lives in so an edit can rewrite it.
 */
export function interpretPage(doc, page) {
  const { content, readable } = pageContent(doc, page);
  const run = { shows: [], sources: [], bt: -1, brk: 0 };
  const source = { id: 0, kind: 'page', content, readable, resources: page.node.Resources(), uses: 1 };
  run.sources.push(source);
  interpretStream(doc, source, { ctm: IDENTITY, Tc: 0, Tw: 0, Th: 1, TL: 0, font: null, Tfs: 0, Tr: 0, Ts: 0 }, run, 0);
  return { shows: run.shows, sources: run.sources, content, readable };
}

function interpretStream(doc, source, gs0, run, depth) {
  const tokens = tokenize(source.content || '');
  const resources = source.resources;
  const fontRes = resources?.lookupMaybe(PDFName.of('Font'), PDFDict);
  const codecs = new Map();
  const codecFor = (key) => {
    if (!codecs.has(key)) {
      const ref = fontRes?.get(PDFName.of(key));
      const dict = ref ? doc.context.lookup(ref, PDFDict) : null;
      codecs.set(key, dict ? Object.assign(new FontCodec(doc, dict), { key, ref }) : null);
    }
    return codecs.get(key);
  };

  const xobjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);

  const shows = run.shows;
  let gs = gs0;
  const stack = [];
  let Tm = IDENTITY, Tlm = IDENTITY;
  let inText = false;
  let operands = [];
  // run.bt numbers text objects and run.brk is bumped by positioning / Tf,
  // together splitting shows into segments that advance from one another

  const td = (tx, ty) => { Tlm = mul([1, 0, 0, 1, tx, ty], Tlm); Tm = Tlm; run.brk++; };

  const show = (op, strTokens, opTok, firstTok, extra = {}) => {
    const codec = gs.font ? codecFor(gs.font) : null;
    const startTm = Tm;
    const pieces = [];
    let adv = 0, inked = 0;   // inked: advance up to the end of the last glyph
    for (const t of strTokens) {
      if (t.type === 'number') { const d = -(Number(t.value) / 1000) * gs.Tfs * gs.Th; adv += d; Tm = mul([1, 0, 0, 1, d, 0], Tm); continue; }
      const bytes = stringBytes(t.value);
      const codes = codec ? codec.codes(bytes) : [];
      const a = codec ? advanceOf(codec, codes, gs) : 0;
      pieces.push({ codes, text: codec ? codec.text(codes) : '' });
      adv += a;
      if (codes.length) inked = adv;
      Tm = mul([1, 0, 0, 1, a, 0], Tm);
    }
    shows.push({
      index: shows.length, op, source, segKey: `${run.bt}:${run.brk}`,
      start: firstTok.start, end: opTok.end,
      fontKey: gs.font, codec, Tfs: gs.Tfs, Th: gs.Th, Tc: gs.Tc, Tw: gs.Tw, Ts: gs.Ts, Tr: gs.Tr,
      Tm: startTm, ctm: gs.ctm,
      codes: pieces.flatMap((p) => p.codes), text: pieces.map((p) => p.text).join(''),
      advance: adv, inked, ...extra,
    });
  };

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type !== 'operator') { operands.push(t); continue; }
    const op = t.value;
    const nums = () => operands.map((o) => Number(o.value));
    const first = operands[0] || t;
    switch (op) {
      case 'q': stack.push({ ...gs }); break;
      case 'Q': gs = stack.pop() || gs; break;
      case 'cm': { const a = nums(); if (a.length === 6 && a.every(Number.isFinite)) gs = { ...gs, ctm: mul(a, gs.ctm) }; break; }
      case 'BT': run.bt++; inText = true; Tm = IDENTITY; Tlm = IDENTITY; run.brk++; break;
      case 'ET': inText = false; run.brk++; break;
      case 'Td': { const [tx, ty] = nums(); td(tx, ty); break; }
      case 'TD': { const [tx, ty] = nums(); gs = { ...gs, TL: -ty }; td(tx, ty); break; }
      case 'Tm': { const a = nums(); if (a.length === 6) { Tlm = a; Tm = a; run.brk++; } break; }
      case 'T*': td(0, -gs.TL); break;
      case 'TL': gs = { ...gs, TL: nums()[0] }; break;
      case 'Tc': gs = { ...gs, Tc: nums()[0] }; break;
      case 'Tw': gs = { ...gs, Tw: nums()[0] }; break;
      case 'Tz': gs = { ...gs, Th: nums()[0] / 100 }; break;
      case 'Ts': gs = { ...gs, Ts: nums()[0] }; run.brk++; break;
      case 'Tr': gs = { ...gs, Tr: nums()[0] }; break;
      case 'Tf': gs = { ...gs, font: operands[0]?.value?.slice(1) ?? null, Tfs: Number(operands[1]?.value) || 0 }; run.brk++; break;
      case 'Tj': if (inText && operands[0]) show('Tj', [operands[0]], t, first); break;
      case 'TJ': if (inText && operands[0]?.type === 'array') show('TJ', tokenize(operands[0].value.slice(1, -1)), t, first); break;
      case "'": if (inText && operands[0]) { td(0, -gs.TL); show("'", [operands[0]], t, first); } break;
      case '"': if (inText && operands[2]) {
        const [aw, ac] = nums();
        gs = { ...gs, Tw: aw, Tc: ac };
        td(0, -gs.TL);
        show('"', [operands[2]], t, first, { aw, ac });
      } break;
      case 'Do': {
        const name = operands[0]?.value?.slice(1);
        const ref = name && xobjects?.get(PDFName.of(name));
        const obj = ref && doc.context.lookup(ref);
        if (!isForm(obj) || depth >= MAX_FORM_DEPTH) break;
        const m = obj.dict.lookupMaybe(PDFName.of('Matrix'), PDFArray)?.asArray().map((x) => numOf(doc.context.lookup(x)));
        const matrix = m?.length === 6 && m.every(Number.isFinite) ? m : IDENTITY;
        const text = decodeStream(obj);
        const form = {
          id: run.sources.length, kind: 'form', ref, stream: obj, parent: source,
          content: text, readable: text != null,
          ownResources: obj.dict.lookupMaybe(PDFName.of('Resources'), PDFDict) || null,
          uses: run.sources.filter((s) => s.ref === ref).length + 1,
        };
        form.resources = form.ownResources || resources;
        run.sources.forEach((s) => { if (s.ref === ref) s.uses = form.uses; });
        run.sources.push(form);
        run.brk++;
        interpretStream(doc, form, { ...gs, ctm: mul(matrix, gs.ctm) }, run, depth + 1);
        run.brk++;
        break;
      }
      default: break;
    }
    operands = [];
  }
}

/**
 * How many pages draw this form XObject (directly or through other forms).
 * An edit to a form drawn in more than one place would change all of them.
 */
function formPageUses(doc, ref) {
  let uses = 0;
  const reaches = (resources, depth, seen) => {
    const xo = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    if (!xo) return false;
    for (const [, v] of xo.entries()) {
      if (v === ref) return true;
      if (depth < MAX_FORM_DEPTH && v && !seen.has(v)) {
        seen.add(v);
        const obj = doc.context.lookup(v);
        if (isForm(obj) && reaches(obj.dict.lookupMaybe(PDFName.of('Resources'), PDFDict), depth + 1, seen)) return true;
      }
    }
    return false;
  };
  for (const page of doc.getPages()) if (reaches(page.node.Resources(), 0, new Set())) uses++;
  return uses;
}

// ── lines ───────────────────────────────────────────────────────────────────

function segmentsOf(shows) {
  const segs = [];
  for (const s of shows) {
    const prev = segs.at(-1);
    // ' and " position themselves, so they always start a segment
    if (prev && prev.key === s.segKey && s.op !== "'" && s.op !== '"') prev.shows.push(s);
    else segs.push({ key: s.segKey, shows: [s] });
  }
  return segs.map((seg, i) => {
    const s0 = seg.shows[0];
    const M = mul(s0.Tm, s0.ctm);
    const advance = seg.shows.reduce((n, s) => n + s.advance, 0);
    const size = s0.Tfs * Math.hypot(M[2], M[3]);
    const angle = Math.atan2(M[1], M[0]) * 180 / Math.PI;
    const [x0, y0] = apply(M, 0, s0.Ts);
    // the visible extent ends at the last glyph, not at a trailing displacement
    let before = 0, extent = 0;
    for (const s of seg.shows) { if (s.codes.length) extent = before + s.inked; before += s.advance; }
    const [x1] = apply(M, extent, s0.Ts);
    return { id: i, shows: seg.shows, text: seg.shows.map((s) => s.text).join(''), M, advance, size, angle, x: Math.min(x0, x1), xEnd: Math.max(x0, x1), y: y0 };
  });
}

/**
 * The page's text as editable lines: segments on the same baseline that sit
 * close together. Each line says whether it can be edited, and if not, why.
 */
export function linesOf(interp, doc) {
  const pageUses = new Map();
  const shared = (src) => {
    for (let s = src; s && s.kind === 'form'; s = s.parent) {
      if (s.uses > 1) return true;
      if (!pageUses.has(s.ref)) pageUses.set(s.ref, doc ? formPageUses(doc, s.ref) : 1);
      if (pageUses.get(s.ref) > 1) return true;
    }
    return false;
  };
  const segs = segmentsOf(interp.shows).filter((s) => s.text.length);
  const sorted = [...segs].sort((a, b) => (Math.abs(a.y - b.y) > 0.5 ? b.y - a.y : a.x - b.x));
  const lines = [];
  for (const seg of sorted) {
    const line = lines.find((l) => Math.abs(l.y - seg.y) <= Math.max(0.5, seg.size * 0.25) && Math.abs(l.angle - seg.angle) < 1
      && seg.x >= l.xEnd - seg.size * 0.5 && seg.x - l.xEnd <= seg.size * 1.5);
    if (line) { line.segs.push(seg); line.xEnd = Math.max(line.xEnd, seg.xEnd); }
    else lines.push({ segs: [seg], y: seg.y, x: seg.x, xEnd: seg.xEnd, angle: seg.angle, size: seg.size });
  }
  return lines.map((l, i) => {
    l.segs.sort((a, b) => a.x - b.x);
    let text = '';
    l.segs.forEach((s, k) => {
      if (k) { const gap = s.x - l.segs[k - 1].xEnd; if (gap > s.size * 0.15 && !/\s$/.test(text) && !/^\s/.test(s.text)) text += ' '; }
      text += s.text;
    });
    const s0 = l.segs[0].shows[0];
    const codec = s0.codec;
    let reason = '';
    if (!interp.readable) reason = 'Part of this page could not be decoded.';
    else if (!codec) reason = 'The text uses a font the page does not define.';
    else if (!codec.supported) reason = codec.reason;
    else if (l.segs.some((s) => s.shows.some((x) => !x.codec?.supported))) reason = 'Part of this line uses a font that cannot be edited.';
    else if (Math.abs(l.angle) > 1.5) reason = 'Rotated text is not editable.';
    else if (l.segs[0].M[3] < 0 || l.segs[0].M[0] < 0) reason = 'Mirrored text is not editable.';
    else if (s0.Tr === 3 || s0.Tr === 7) reason = 'This is invisible text (usually an OCR layer).';
    else if (l.segs.some((s) => s.shows.some((x) => !x.source.readable))) reason = 'Part of this page could not be decoded.';
    else if (l.segs.some((s) => s.shows.some((x) => shared(x.source)))) reason = 'This text belongs to a template drawn in more than one place, so editing it here would change the others too.';
    else if (text.includes('�')) reason = 'Some characters in this line cannot be read back.';
    const asc = codec?.ascent ?? 0.8, desc = codec?.descent ?? -0.2;
    return {
      id: i, text: text.replace(/\s+/g, ' ').trim(), rawText: text,
      x: l.x, xEnd: l.xEnd, y: l.y, size: l.size,
      box: [l.x, l.y + desc * l.size, l.xEnd, l.y + asc * l.size],
      font: codec?.baseName || '', segIds: l.segs.map((s) => s.id),
      editable: !reason, reason, segs: l.segs,
    };
  });
}

/** Editable lines on one page (0-based index). */
export async function pageLines(bytes, pageIndex) {
  const doc = await load(bytes);
  const page = doc.getPages()[pageIndex];
  if (!page) throw new Error('No such page.');
  const interp = interpretPage(doc, page);
  return linesOf(interp, doc).map(({ segs, ...rest }) => rest);
}

// ── replacing a line ────────────────────────────────────────────────────────

/** Codes of each font key as used anywhere in the document — what a subset really contains. */
function observedCodes(doc, fontRef) {
  const seen = new Set();
  for (const page of doc.getPages()) {
    const interp = interpretPage(doc, page);
    for (const s of interp.shows) {
      const r = s.codec?.ref;
      if (r && r === fontRef) s.codes.forEach((c) => seen.add(c));
    }
  }
  return seen;
}

function substituteName(codec) {
  const b = codec.bold, it = codec.italic;
  if (codec.mono) return b && it ? 'Courier-BoldOblique' : b ? 'Courier-Bold' : it ? 'Courier-Oblique' : 'Courier';
  if (codec.serif) return b && it ? 'Times-BoldItalic' : b ? 'Times-Bold' : it ? 'Times-Italic' : 'Times-Roman';
  return b && it ? 'Helvetica-BoldOblique' : b ? 'Helvetica-Bold' : it ? 'Helvetica-Oblique' : 'Helvetica';
}

/** Register a font under a fresh key in a resource dictionary; returns the key. */
function addFont(doc, resources, fontRef) {
  let fonts = resources.lookupMaybe(PDFName.of('Font'), PDFDict);
  if (!fonts) { fonts = doc.context.obj({}); resources.set(PDFName.of('Font'), fonts); }
  let i = 1;
  while (fonts.has(PDFName.of(`Edit${i}`))) i++;
  fonts.set(PDFName.of(`Edit${i}`), fontRef);
  return `Edit${i}`;
}

const norm = (s) => s.replace(/\s+/g, ' ').trim();

/**
 * Replace the text of one line.
 *
 * Returns { bytes, font, substituted } on success. Throws with a readable
 * message — and changes nothing — when the line cannot be edited or when the
 * result fails verification.
 */
export async function replaceLine(bytes, pageIndex, lineId, newText) {
  const doc = await load(bytes);
  const page = doc.getPages()[pageIndex];
  if (!page) throw new Error('No such page.');
  const interp = interpretPage(doc, page);
  const lines = linesOf(interp, doc);
  const line = lines.find((l) => l.id === lineId);
  if (!line) throw new Error('That line no longer exists — the page may have changed.');
  if (!line.editable) throw new Error(line.reason);

  const text = String(newText).replace(/[\r\n\t]+/g, ' ');
  if (norm(text) === line.text) return { bytes, font: line.font, substituted: false, unchanged: true };

  const lead = line.segs[0];
  const s0 = lead.shows[0];
  const codec = s0.codec;
  const state = { Tfs: s0.Tfs, Th: s0.Th, Tc: s0.Tc, Tw: s0.Tw };

  // 1. which font draws the new text
  let codes = codec.encode(text, codec.subset ? observedCodes(doc, codec.ref) : null);
  let drawKey = s0.fontKey, drawCodec = codec, substituted = false, fontLabel = codec.baseName;
  if (!codes) {
    const name = substituteName(codec);
    const ctx = doc.context;
    const fontRef = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: name, Encoding: 'WinAnsiEncoding' }));
    drawKey = addFont(doc, s0.source.resources, fontRef);
    drawCodec = new FontCodec(doc, ctx.lookup(fontRef, PDFDict));
    codes = drawCodec.encode(text, null);
    if (!codes) throw new Error('Some of these characters cannot be written in this line’s font or in a standard replacement font.');
    substituted = true;
    fontLabel = name;
  }
  const newAdvance = advanceOf(drawCodec, codes, state);

  // 2. rewrite the operators, keeping every later text position where it was
  const edits = [];
  line.segs.forEach((seg, k) => {
    seg.shows.forEach((show, j) => {
      let out = '';
      if (j === 0) {
        if (show.op === "'") out += 'T* ';
        if (show.op === '"') out += `${fmt(show.aw)} Tw ${fmt(show.ac)} Tc T* `;
        const back = seg.advance - (k === 0 ? newAdvance : 0);
        if (k === 0) {
          if (drawKey !== show.fontKey) out += `/${drawKey} ${fmt(show.Tfs)} Tf `;
          if (codes.length) out += `${hexOf(drawCodec.bytesFor(codes))} Tj `;
          if (drawKey !== show.fontKey) out += `/${show.fontKey} ${fmt(show.Tfs)} Tf `;
        }
        if (Math.abs(back) > 1e-6 && show.Tfs && show.Th) out += `[${fmt(-(back * 1000) / (show.Tfs * show.Th))}] TJ`;
      }
      edits.push({ source: show.source, start: show.start, end: show.end, text: out.trim() });
    });
  });
  // each stream the line touches (the page, or a form XObject) is rewritten on its own
  const ctx = doc.context;
  for (const src of new Set(edits.map((e) => e.source))) {
    let content = src.content;
    for (const e of edits.filter((x) => x.source === src).sort((a, b) => b.start - a.start)) content = content.slice(0, e.start) + e.text + content.slice(e.end);
    if (src.kind === 'page') {
      page.node.set(PDFName.of('Contents'), ctx.obj([ctx.register(ctx.flateStream(content))]));
    } else {
      const fresh = ctx.flateStream(content);
      for (const [k, v] of src.stream.dict.entries()) if (!['/Length', '/Filter', '/DecodeParms'].includes(k.asString())) fresh.dict.set(k, v);
      ctx.assign(src.ref, fresh);
    }
  }
  const out = await save(doc);

  // 3. verify against a fresh reading of the result, piece by piece: all text
  //    outside the edited line must still say the same thing in the same place.
  const pieces = (segs) => segs.filter((g) => g.text.trim()).map((g) => `${g.text}@${g.x.toFixed(1)},${g.y.toFixed(1)}`).sort();
  const lineStarts = new Set(line.segs.map((g) => g.shows[0]));
  const before = pieces(segmentsOf(interp.shows).filter((g) => !lineStarts.has(g.shows[0])));
  const outDoc = await load(out);
  const afterSegs = segmentsOf(interpretPage(outDoc, outDoc.getPages()[pageIndex]).shows);
  const expected = text.trim() ? text : '';
  const edited = expected ? afterSegs.find((g) => g.text === expected && Math.abs(g.x - line.x) < 1 && Math.abs(g.y - line.y) < 1) : null;
  const after = pieces(afterSegs.filter((g) => g !== edited));
  const problems = [];
  if (expected && !edited) problems.push('the new text did not appear where the old text was');
  if (JSON.stringify(after) !== JSON.stringify(before)) problems.push('other text on the page would have moved or changed');
  if (problems.length) throw new Error(`Edit refused: ${problems.join('; ')}. The document is unchanged.`);

  return { bytes: out, font: fontLabel, substituted, newAdvance, oldAdvance: line.segs.reduce((n, s) => n + s.advance, 0) };
}

