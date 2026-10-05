// Redaction by removing content, not by turning the page into a picture.
//
// Under each redaction area:
//   • text is removed glyph by glyph — each removed glyph becomes a gap of
//     exactly its width, so the text beside it does not move;
//   • drawings (paths) local to the area are removed; page-wide ones such as
//     table rules and backgrounds are kept, and are covered by the black box;
//   • an image entirely under the area is removed;
//   • annotations over the area are removed, and form fields lose their values;
//   • /ActualText replacement text in the affected marked content is removed;
//   • a black box is drawn into the page content.
// Where content cannot be removed cleanly — an image only partly covered,
// content inside a form XObject, text whose glyph widths are unknown — the
// page is reported so the caller can flatten it to an image instead. The
// result is re-read to check no text remains under any area.
import { PDFName, PDFDict, PDFArray, PDFNumber, PDFStream, PDFString, PDFHexString, rgb } from 'pdf-lib';
import { load, save } from './pdfOps.js';
import { tokenize } from './contentStream.js';
import { pageContent } from './pdfStreams.js';
import { FontCodec, stringBytes } from './textEdit.js';

const IDENTITY = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];
const apply = (m, x, y) => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
const nameOf = (v) => (v instanceof PDFName ? v.asString().slice(1) : null);
const fmt = (n) => { const r = Math.round(n * 1000) / 1000; return Object.is(r, -0) ? '0' : String(r); };
const hexOf = (bytes) => `<${bytes.map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()}>`;

const norm = ([a, b, c, d]) => [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
const area = (r) => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]);
const overlap = (a, b) => area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
const boxOf = (m, x0, y0, x1, y1) => {
  const pts = [apply(m, x0, y0), apply(m, x1, y0), apply(m, x0, y1), apply(m, x1, y1)];
  return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
};
const coveredShare = (box, rects) => (area(box) ? Math.min(1, rects.reduce((n, r) => n + overlap(box, r), 0) / area(box)) : 0);
const touches = (box, rects) => rects.some((r) => overlap(box, r) > 0);

/** Is a glyph under an area? Its centre inside, or a third or more of it covered. */
function glyphHidden(box, rects) {
  const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
  return rects.some((r) => (cx >= r[0] && cx <= r[2] && cy >= r[1] && cy <= r[3])) || coveredShare(box, rects) >= 0.33;
}

/**
 * Remove what lies under `rects` from one page's content stream.
 * Returns { content, glyphs, paths, images, rasterize: reason | null, actualText }.
 */
function redactStream(doc, page, content, rects) {
  const resources = page.node.Resources();
  const fontRes = resources?.lookupMaybe(PDFName.of('Font'), PDFDict);
  const xobjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  const codecs = new Map();
  const codecFor = (key) => {
    if (!codecs.has(key)) {
      const ref = fontRes?.get(PDFName.of(key));
      const dict = ref ? doc.context.lookup(ref, PDFDict) : null;
      codecs.set(key, dict ? new FontCodec(doc, dict) : null);
    }
    return codecs.get(key);
  };

  const tokens = tokenize(content);
  const edits = [];
  const result = { glyphs: 0, paths: 0, images: 0, rasterize: null, actualText: 0 };
  const needRaster = (why) => { result.rasterize ??= why; };

  let gs = { ctm: IDENTITY, Tc: 0, Tw: 0, Th: 1, TL: 0, font: null, Tfs: 0, Ts: 0 };
  const stack = [];
  let Tm = IDENTITY, Tlm = IDENTITY;
  let operands = [];
  let path = null;                         // { start, box, clip }
  const marked = [];                        // open BDC/BMC: { dictToken, touched }

  const extendPath = (x, y) => {
    const [px, py] = apply(gs.ctm, x, y);
    if (!path.box) path.box = [px, py, px, py];
    else path.box = [Math.min(path.box[0], px), Math.min(path.box[1], py), Math.max(path.box[2], px), Math.max(path.box[3], py)];
  };
  const td = (tx, ty) => { Tlm = mul([1, 0, 0, 1, tx, ty], Tlm); Tm = Tlm; };

  /** Rewrite one text-showing operator without its hidden glyphs. */
  const show = (op, strTokens, firstTok, opTok, extra = '') => {
    const codec = gs.font ? codecFor(gs.font) : null;
    const M0 = mul(Tm, gs.ctm);
    if (!codec || !codec.supported || codec.widthOf(32) === null && codec.subtype !== 'Type0') {
      // unknown widths: we cannot tell which glyphs lie where
      const [x, y] = apply(M0, 0, 0);
      const size = gs.Tfs * Math.hypot(M0[2], M0[3]);
      if (rects.some((r) => y >= r[1] - size && y <= r[3] + size)) needRaster('Some text uses a font whose glyph widths are unknown.');
      return;
    }
    const asc = codec.ascent ?? 0.8, desc = codec.descent ?? -0.2;
    const parts = [];                     // output TJ items
    let run = [];                          // kept codes waiting to be written
    let gap = 0;                           // accumulated displacement in text-space units
    let removedHere = 0;
    const flushRun = () => { if (run.length) { parts.push(hexOf(codec.bytesFor(run))); run = []; } };
    const flushGap = () => { if (Math.abs(gap) > 1e-9) { parts.push(fmt(-(gap * 1000) / (gs.Tfs * gs.Th || 1))); gap = 0; } };
    let x = 0;
    for (const t of strTokens) {
      if (t.type === 'number') { flushRun(); flushGap(); parts.push(t.value); x += -(Number(t.value) / 1000) * gs.Tfs * gs.Th; continue; }
      for (const code of codec.codes(stringBytes(t.value))) {
        const w = ((codec.widthOf(code) ?? 0) / 1000 * gs.Tfs + gs.Tc + (codec.bytesPerCode === 1 && code === 32 ? gs.Tw : 0)) * gs.Th;
        const box = boxOf(M0, x, gs.Ts + desc * gs.Tfs, x + w, gs.Ts + asc * gs.Tfs);
        if (glyphHidden(box, rects)) { flushRun(); gap += w; removedHere++; }
        else { flushGap(); run.push(code); }
        x += w;
      }
    }
    flushRun(); flushGap();
    if (!removedHere) { Tm = mul([1, 0, 0, 1, x, 0], Tm); return; }
    result.glyphs += removedHere;
    for (const m of marked) m.touched = true;
    edits.push({ start: firstTok.start, end: opTok.end, text: `${extra}[${parts.join(' ')}] TJ` });
    Tm = mul([1, 0, 0, 1, x, 0], Tm);
  };

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'inlineImage') {
      const box = boxOf(gs.ctm, 0, 0, 1, 1);
      if (touches(box, rects)) {
        if (coveredShare(box, rects) >= 0.9) { edits.push({ start: t.start, end: t.end, text: '' }); result.images++; }
        else needRaster('An image is only partly under a redaction area.');
      }
      operands = [];
      continue;
    }
    if (t.type !== 'operator') { operands.push(t); continue; }
    const op = t.value;
    const nums = () => operands.map((o) => Number(o.value));
    const first = operands[0] || t;
    switch (op) {
      case 'q': stack.push({ ...gs }); break;
      case 'Q': gs = stack.pop() || gs; break;
      case 'cm': { const a = nums(); if (a.length === 6 && a.every(Number.isFinite)) gs = { ...gs, ctm: mul(a, gs.ctm) }; break; }
      case 'BT': Tm = IDENTITY; Tlm = IDENTITY; break;
      case 'Td': { const [tx, ty] = nums(); td(tx, ty); break; }
      case 'TD': { const [tx, ty] = nums(); gs = { ...gs, TL: -ty }; td(tx, ty); break; }
      case 'Tm': { const a = nums(); if (a.length === 6) { Tlm = a; Tm = a; } break; }
      case 'T*': td(0, -gs.TL); break;
      case 'TL': gs = { ...gs, TL: nums()[0] }; break;
      case 'Tc': gs = { ...gs, Tc: nums()[0] }; break;
      case 'Tw': gs = { ...gs, Tw: nums()[0] }; break;
      case 'Tz': gs = { ...gs, Th: nums()[0] / 100 }; break;
      case 'Ts': gs = { ...gs, Ts: nums()[0] }; break;
      case 'Tf': gs = { ...gs, font: operands[0]?.value?.slice(1) ?? null, Tfs: Number(operands[1]?.value) || 0 }; break;
      case 'Tj': if (operands[0]) show('Tj', [operands[0]], first, t); break;
      case 'TJ': if (operands[0]?.type === 'array') show('TJ', tokenize(operands[0].value.slice(1, -1)), first, t); break;
      case "'": if (operands[0]) { td(0, -gs.TL); show("'", [operands[0]], first, t, 'T* '); } break;
      case '"': if (operands[2]) {
        const [aw, ac] = nums();
        gs = { ...gs, Tw: aw, Tc: ac };
        td(0, -gs.TL);
        show('"', [operands[2]], first, t, `${fmt(aw)} Tw ${fmt(ac)} Tc T* `);
      } break;
      case 'BDC': case 'BMC': marked.push({ dict: op === 'BDC' && operands[1]?.type === 'dict' ? operands[1] : null, touched: false }); break;
      case 'EMC': {
        const m = marked.pop();
        if (m?.touched && m.dict && /\/(ActualText|Alt|E)\s*[(<]/.test(m.dict.value)) {
          const cleaned = m.dict.value.replace(/\/(ActualText|Alt|E)\s*(\((?:[^\\()]|\\.)*\)|<[0-9A-Fa-f\s]*>)/g, '');
          edits.push({ start: m.dict.start, end: m.dict.end, text: cleaned });
          result.actualText++;
        }
        break;
      }
      // path construction
      case 'm': case 'l': { path ??= { start: first.start, box: null, clip: false }; const [x, y] = nums(); extendPath(x, y); break; }
      case 'c': { path ??= { start: first.start, box: null, clip: false }; const a = nums(); for (let k = 0; k + 1 < a.length; k += 2) extendPath(a[k], a[k + 1]); break; }
      case 'v': case 'y': { path ??= { start: first.start, box: null, clip: false }; const a = nums(); for (let k = 0; k + 1 < a.length; k += 2) extendPath(a[k], a[k + 1]); break; }
      case 're': { path ??= { start: first.start, box: null, clip: false }; const [x, y, w, h] = nums(); extendPath(x, y); extendPath(x + w, y + h); extendPath(x + w, y); extendPath(x, y + h); break; }
      case 'h': break;
      case 'W': case 'W*': if (path) path.clip = true; break;
      case 'S': case 's': case 'f': case 'F': case 'f*': case 'B': case 'B*': case 'b': case 'b*': case 'n': {
        if (path && op !== 'n' && !path.clip && path.box && touches(path.box, rects)) {
          // a drawing local to the area goes; page-wide rules and fills stay under the box
          const biggest = Math.max(...rects.filter((r) => overlap(path.box, r) > 0).map(area));
          if (area(path.box) <= biggest * 4 || coveredShare(path.box, rects) >= 0.5) {
            edits.push({ start: path.start, end: t.end, text: '' });
            result.paths++;
          }
        }
        path = null;
        break;
      }
      case 'Do': {
        const name = operands[0]?.value?.slice(1);
        const obj = name && xobjects?.lookup(PDFName.of(name));
        if (!(obj instanceof PDFStream)) break;
        const sub = nameOf(obj.dict.get(PDFName.of('Subtype')));
        if (sub === 'Image') {
          const box = boxOf(gs.ctm, 0, 0, 1, 1);
          if (!touches(box, rects)) break;
          if (coveredShare(box, rects) >= 0.9) { edits.push({ start: first.start, end: t.end, text: '' }); result.images++; }
          else needRaster('An image is only partly under a redaction area.');
        } else if (sub === 'Form') {
          const bb = obj.dict.lookupMaybe(PDFName.of('BBox'), PDFArray)?.asArray().map((v) => (v instanceof PDFNumber ? v.asNumber() : 0)) || [0, 0, 0, 0];
          const mArr = obj.dict.lookupMaybe(PDFName.of('Matrix'), PDFArray)?.asArray().map((v) => (v instanceof PDFNumber ? v.asNumber() : 0));
          const box = boxOf(mul(mArr?.length === 6 ? mArr : IDENTITY, gs.ctm), bb[0], bb[1], bb[2], bb[3]);
          if (touches(box, rects)) needRaster('Part of the area is drawn by an embedded form (XObject).');
        }
        break;
      }
      default: break;
    }
    operands = [];
  }

  let out = content;
  for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return { ...result, content: out };
}

/** Remove annotations over the areas; clear the values of form fields there. */
function redactAnnotations(doc, page, rects) {
  const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (!annots) return 0;
  const keep = [];
  let removed = 0;
  for (const ref of annots.asArray()) {
    const a = doc.context.lookup(ref, PDFDict);
    const r = a?.lookupMaybe(PDFName.of('Rect'), PDFArray)?.asArray().map((v) => (v instanceof PDFNumber ? v.asNumber() : 0));
    if (a && r?.length === 4 && touches(norm(r), rects)) {
      removed++;
      if (nameOf(a.get(PDFName.of('Subtype'))) === 'Widget') {
        // the field keeps its name but loses what was typed into it
        const field = a.lookupMaybe(PDFName.of('Parent'), PDFDict) || a;
        field.delete(PDFName.of('V'));
        a.delete(PDFName.of('AP'));
      }
      continue;
    }
    keep.push(ref);
  }
  if (removed) page.node.set(PDFName.of('Annots'), doc.context.obj(keep));
  return removed;
}

/** Text the page would still show inside the areas, read back from the result. */
function textUnder(doc, page, rects) {
  const probe = redactStream(doc, page, pageContent(doc, page).content, rects);
  return probe.glyphs;
}

/**
 * Apply redactions by removing content.
 * marks: [{ page (1-based), rect: [x1, y1, x2, y2] }]
 * Returns { bytes, rasterize: [{ page, reason }], removed: { glyphs, paths, images, annotations, actualText } }.
 * Pages listed in `rasterize` were left untouched and must be flattened by the caller.
 */
export async function applyContentRedactions(bytes, marks) {
  const doc = await load(bytes);
  const pages = doc.getPages();
  const byPage = new Map();
  for (const m of marks) {
    if (!byPage.has(m.page)) byPage.set(m.page, []);
    byPage.get(m.page).push(norm(m.rect));
  }
  const removed = { glyphs: 0, paths: 0, images: 0, annotations: 0, actualText: 0 };
  const rasterize = [];
  for (const [p, rects] of byPage) {
    const page = pages[p - 1];
    if (!page) continue;
    const { content, readable, streams } = pageContent(doc, page);
    if (!readable && streams > 0) { rasterize.push({ page: p, reason: 'Part of the page could not be decoded.' }); continue; }
    const r = redactStream(doc, page, content, rects);
    if (r.rasterize) { rasterize.push({ page: p, reason: r.rasterize }); continue; }
    const ctx = doc.context;
    page.node.set(PDFName.of('Contents'), ctx.obj([ctx.register(ctx.flateStream(r.content))]));
    removed.glyphs += r.glyphs; removed.paths += r.paths; removed.images += r.images; removed.actualText += r.actualText;
    removed.annotations += redactAnnotations(doc, page, rects);
    for (const [x1, y1, x2, y2] of rects) page.drawRectangle({ x: x1, y: y1, width: x2 - x1, height: y2 - y1, color: rgb(0, 0, 0) });
  }
  const out = await save(doc);

  // verify: nothing readable left under any area on the pages we cleaned
  const check = await load(out);
  for (const [p, rects] of byPage) {
    if (rasterize.some((x) => x.page === p)) continue;
    const left = textUnder(check, check.getPages()[p - 1], rects);
    if (left) throw new Error(`Redaction check failed on page ${p}: ${left} character${left === 1 ? '' : 's'} still under the area. Nothing was changed.`);
  }
  void PDFString; void PDFHexString;
  return { bytes: out, rasterize, removed };
}
