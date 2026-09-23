// Document structure tools: page labels, splitting at bookmarks, and working
// out where a file's bytes actually go.
import { PDFName, PDFDict, PDFArray, PDFNumber, PDFString, PDFStream, PDFRef } from 'pdf-lib';
import { load, save } from './pdfOps.js';

// ── page labels ─────────────────────────────────────────────────────────────

export const LABEL_STYLES = [
  ['D', '1, 2, 3'], ['r', 'i, ii, iii'], ['R', 'I, II, III'], ['a', 'a, b, c'], ['A', 'A, B, C'], ['', 'Prefix only'],
];

function roman(n) {
  const table = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  let out = '';
  for (const [v, s] of table) while (n >= v) { out += s; n -= v; }
  return out;
}
/** PDF letter numbering: a…z, then aa…zz, then aaa… (not base-26). */
const letters = (n) => String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.ceil(n / 26));

/** The label a page shows, per the PDF page-label rules. */
export function formatPageLabel(n, style = 'D', prefix = '') {
  if (n < 1) n = 1;
  const body = style === 'D' ? String(n) : style === 'r' ? roman(n) : style === 'R' ? roman(n).toUpperCase()
    : style === 'a' ? letters(n) : style === 'A' ? letters(n).toUpperCase() : '';
  return `${prefix || ''}${body}`;
}

/** Labels for every page, given ranges [{ start (1-based page), style, prefix, first }]. */
export function labelsFor(ranges, pageCount) {
  const sorted = [...(ranges || [])].filter((r) => r.start >= 1 && r.start <= pageCount).sort((a, b) => a.start - b.start);
  const out = [];
  for (let p = 1; p <= pageCount; p++) {
    let active = null;
    for (const r of sorted) if (r.start <= p) active = r;
    out.push(active ? formatPageLabel((active.first || 1) + (p - active.start), active.style, active.prefix) : String(p));
  }
  return out;
}

function* numberTree(ctx, node) {
  if (!node) return;
  const nums = node.lookupMaybe(PDFName.of('Nums'), PDFArray);
  if (nums) { const a = nums.asArray(); for (let i = 0; i + 1 < a.length; i += 2) yield [ctx.lookup(a[i]), ctx.lookup(a[i + 1], PDFDict)]; }
  const kids = node.lookupMaybe(PDFName.of('Kids'), PDFArray);
  for (const k of kids?.asArray() || []) yield* numberTree(ctx, ctx.lookup(k, PDFDict));
}

export async function getPageLabels(bytes) {
  const doc = await load(bytes);
  const tree = doc.catalog.lookupMaybe(PDFName.of('PageLabels'), PDFDict);
  const ranges = [];
  for (const [key, dict] of numberTree(doc.context, tree)) {
    if (!(key instanceof PDFNumber) || !dict) continue;
    const s = dict.get(PDFName.of('S'));
    const p = dict.get(PDFName.of('P'));
    const st = dict.get(PDFName.of('St'));
    ranges.push({
      start: key.asNumber() + 1,
      style: s ? s.asString().slice(1) : '',
      prefix: p ? (p.decodeText?.() ?? '') : '',
      first: st instanceof PDFNumber ? st.asNumber() : 1,
    });
  }
  return ranges.sort((a, b) => a.start - b.start);
}

/** Replace the page labels. An empty list removes them. */
export async function setPageLabels(bytes, ranges) {
  const doc = await load(bytes);
  const count = doc.getPageCount();
  const clean = [...(ranges || [])]
    .filter((r) => Number.isInteger(r.start) && r.start >= 1 && r.start <= count)
    .sort((a, b) => a.start - b.start)
    .filter((r, i, all) => i === 0 || r.start !== all[i - 1].start);
  if (!clean.length) { doc.catalog.delete(PDFName.of('PageLabels')); return save(doc); }
  if (clean[0].start !== 1) clean.unshift({ start: 1, style: 'D', prefix: '', first: 1 });  // page 1 must be covered
  const ctx = doc.context;
  const nums = [];
  for (const r of clean) {
    const d = ctx.obj({ Type: 'PageLabel' });
    if (r.style) d.set(PDFName.of('S'), PDFName.of(r.style));
    if (r.prefix) d.set(PDFName.of('P'), PDFString.of(r.prefix));
    if (r.first && r.first !== 1) d.set(PDFName.of('St'), PDFNumber.of(r.first));
    nums.push(PDFNumber.of(r.start - 1), d);
  }
  doc.catalog.set(PDFName.of('PageLabels'), ctx.obj({ Nums: nums }));
  return save(doc);
}

// ── splitting at bookmarks ──────────────────────────────────────────────────

/**
 * Plan a split at the bookmarks of a given depth.
 *
 * `outline` is the nested list pdfEngine.getOutline returns. Each bookmark at
 * or above `level` starts a part that runs to the page before the next; pages
 * before the first bookmark become a "Front matter" part rather than vanishing.
 * Returns [{ title, from, to }] with 1-based inclusive page numbers.
 */
export function planOutlineSplit(outline, pageCount, { level = 0 } = {}) {
  const marks = [];
  const walk = (items, depth) => {
    for (const it of items || []) {
      if (depth <= level && Number.isInteger(it.page) && it.page >= 1 && it.page <= pageCount) marks.push({ title: it.title || 'Untitled', page: it.page });
      if (depth < level) walk(it.items, depth + 1);
    }
  };
  walk(outline, 0);
  // several bookmarks on one page: the first one names the part
  const starts = [];
  for (const m of marks.sort((a, b) => a.page - b.page)) if (!starts.length || starts.at(-1).page !== m.page) starts.push(m);
  if (!starts.length) return [];
  const parts = [];
  if (starts[0].page > 1) parts.push({ title: 'Front matter', from: 1, to: starts[0].page - 1 });
  starts.forEach((s, i) => parts.push({ title: s.title, from: s.page, to: i + 1 < starts.length ? starts[i + 1].page - 1 : pageCount }));
  return parts;
}

/** A file-system-safe name for a part, numbered so parts sort in order. */
export function partFileName(part, index, total) {
  const n = String(index + 1).padStart(String(total).length, '0');
  const safe = part.title.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Part';
  return `${n} - ${safe}.pdf`;
}

// ── where the bytes go ──────────────────────────────────────────────────────

export const SPACE_CATEGORIES = [
  ['images', 'Images'], ['fonts', 'Fonts'], ['content', 'Page content'], ['forms', 'Reusable graphics (forms)'],
  ['annotations', 'Comments & fields'], ['attachments', 'Attachments'], ['colour', 'Colour profiles'],
  ['tags', 'Accessibility tags'], ['metadata', 'Metadata'], ['structure', 'Document structure'],
];

const sizeOf = (obj) => {
  try {
    if (obj instanceof PDFStream) return (obj.getContentsSize?.() ?? 0) + (obj.dict?.sizeInBytes?.() ?? 0);
    return obj?.sizeInBytes?.() ?? 0;
  } catch { return 0; }
};
const nameOf = (v) => (v?.asString ? v.asString().replace(/^\//, '') : null);

/** Break a file's object bytes down by what they are for. */
export async function auditSpace(bytes) {
  const doc = await load(bytes);
  const ctx = doc.context;
  const role = new Map();              // ref tag → category, assigned from what points at it
  const tagOf = (r) => (r instanceof PDFRef ? r.tag : null);
  const claim = (r, cat) => { const t = tagOf(r); if (t && !role.has(t)) role.set(t, cat); };
  const claimArray = (arr, cat) => { for (const x of arr?.asArray?.() || []) claim(x, cat); };

  for (const page of doc.getPages()) {
    const contents = page.node.get(PDFName.of('Contents'));
    if (contents instanceof PDFArray) claimArray(contents, 'content'); else claim(contents, 'content');
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    for (const a of annots?.asArray() || []) {
      claim(a, 'annotations');
      const d = ctx.lookup(a, PDFDict);
      const ap = d?.lookupMaybe(PDFName.of('AP'), PDFDict);
      for (const k of ap?.keys() || []) {
        const v = ap.get(k);
        const vd = ctx.lookup(v);
        if (vd instanceof PDFDict) for (const kk of vd.keys()) claim(vd.get(kk), 'annotations');
        else claim(v, 'annotations');
      }
    }
  }

  const meta = doc.catalog.get(PDFName.of('Metadata'));
  claim(meta, 'metadata');
  const intents = doc.catalog.lookupMaybe(PDFName.of('OutputIntents'), PDFArray);
  for (const r of intents?.asArray() || []) claim(ctx.lookup(r, PDFDict)?.get(PDFName.of('DestOutputProfile')), 'colour');
  claim(doc.catalog.get(PDFName.of('StructTreeRoot')), 'tags');

  const totals = Object.fromEntries(SPACE_CATEGORIES.map(([id]) => [id, { bytes: 0, count: 0 }]));
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    let cat = role.get(ref.tag);
    if (!cat) {
      const dict = obj instanceof PDFStream ? obj.dict : obj instanceof PDFDict ? obj : null;
      const type = nameOf(dict?.get(PDFName.of('Type')));
      const sub = nameOf(dict?.get(PDFName.of('Subtype')));
      if (obj instanceof PDFStream && sub === 'Image') cat = 'images';
      else if (obj instanceof PDFStream && sub === 'Form') cat = 'forms';
      else if (type === 'EmbeddedFile' || type === 'Filespec') cat = 'attachments';
      else if (type === 'Font' || type === 'FontDescriptor' || dict?.get(PDFName.of('Length1')) || dict?.get(PDFName.of('Length2'))
        || (obj instanceof PDFStream && ['Type1C', 'CIDFontType0C', 'OpenType'].includes(sub))) cat = 'fonts';
      else if (type === 'StructElem' || type === 'StructTreeRoot') cat = 'tags';
      else if (type === 'Metadata') cat = 'metadata';
      else if (obj instanceof PDFStream && dict?.get(PDFName.of('N')) && !type && !sub) cat = 'colour';
      else if (type === 'Annot') cat = 'annotations';
      else cat = 'structure';
    }
    totals[cat].bytes += sizeOf(obj);
    totals[cat].count++;
  }

  const counted = Object.values(totals).reduce((n, t) => n + t.bytes, 0);
  return {
    fileSize: bytes.length,
    counted,
    categories: SPACE_CATEGORIES
      .map(([id, label]) => ({ id, label, ...totals[id], share: counted ? totals[id].bytes / counted : 0 }))
      .filter((c) => c.count > 0)
      .sort((a, b) => b.bytes - a.bytes),
  };
}
