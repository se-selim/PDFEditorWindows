// XFDF: the XML format Acrobat and every serious PDF tool use to exchange
// comments without exchanging the document.
//
// Export reads annotations straight out of the PDF, so comments made in other
// tools travel too. Import turns XFDF into this app's pending annotations — the
// user sees them, can adjust or drop them, and nothing is written until save.
import { PDFName, PDFArray, PDFDict, PDFNumber } from 'pdf-lib';
import { load } from './pdfOps.js';

// ── a minimal XML reader ────────────────────────────────────────────────────
// XFDF is plain, well-formed XML; this handles what it contains (elements,
// attributes, text, entities, comments, CDATA) without a DOM, so it runs in
// tests as well as the renderer.

const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function encodeEntities(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Parse XML into { name, attrs, children, text }. Throws on malformed input. */
export function parseXml(xml) {
  const s = String(xml);
  let i = 0;
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];

  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { stack.at(-1).text += decodeEntities(s.slice(i)); break; }
    if (lt > i) stack.at(-1).text += decodeEntities(s.slice(i, lt));

    if (s.startsWith('<!--', lt)) { const end = s.indexOf('-->', lt); i = end < 0 ? s.length : end + 3; continue; }
    if (s.startsWith('<![CDATA[', lt)) {
      const end = s.indexOf(']]>', lt);
      stack.at(-1).text += s.slice(lt + 9, end < 0 ? s.length : end);
      i = end < 0 ? s.length : end + 3;
      continue;
    }
    if (s.startsWith('<?', lt) || s.startsWith('<!', lt)) { const end = s.indexOf('>', lt); i = end < 0 ? s.length : end + 1; continue; }

    const gt = s.indexOf('>', lt);
    if (gt < 0) throw new Error('Malformed XML: an element is never closed.');
    const raw = s.slice(lt + 1, gt);

    if (raw.startsWith('/')) {
      const name = raw.slice(1).trim();
      const open = stack.pop();
      if (!open || open.name !== name) throw new Error(`Malformed XML: </${name}> does not match <${open?.name}>.`);
      i = gt + 1;
      continue;
    }

    const selfClosing = raw.endsWith('/');
    const body = selfClosing ? raw.slice(0, -1) : raw;
    const nameMatch = /^\s*([^\s/>]+)/.exec(body);
    if (!nameMatch) throw new Error('Malformed XML: an element has no name.');
    const node = { name: nameMatch[1], attrs: {}, children: [], text: '' };
    const attrRe = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = attrRe.exec(body.slice(nameMatch[0].length))) !== null) {
      node.attrs[m[1]] = decodeEntities(m[3] ?? m[4] ?? '');
    }
    stack.at(-1).children.push(node);
    if (!selfClosing) stack.push(node);
    i = gt + 1;
  }
  if (stack.length !== 1) throw new Error(`Malformed XML: <${stack.at(-1).name}> is never closed.`);
  return root;
}

const localName = (n) => n.replace(/^.*:/, '').toLowerCase();
const childNamed = (node, name) => node.children.find((c) => localName(c.name) === name);

// ── shared helpers ──────────────────────────────────────────────────────────

const nums = (str) => String(str || '').split(/[\s,;]+/).map(Number).filter(Number.isFinite);
const pairs = (arr) => { const out = []; for (let i = 0; i + 1 < arr.length; i += 2) out.push([arr[i], arr[i + 1]]); return out; };
const hex2 = (n) => Math.round(Math.max(0, Math.min(1, n)) * 255).toString(16).padStart(2, '0');
const toHexColor = (rgb) => (rgb && rgb.length >= 3 ? `#${hex2(rgb[0])}${hex2(rgb[1])}${hex2(rgb[2])}`.toUpperCase() : null);

/** PDF date (D:YYYYMMDDHHmmSS…) → epoch ms, or null. */
function pdfDateToMs(s) {
  const m = /D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(s || '');
  if (!m) return null;
  const [, y, mo = '01', d = '01', h = '00', mi = '00', se = '00'] = m;
  const t = Date.UTC(+y, +mo - 1, +d, +h, +mi, +se);
  return Number.isNaN(t) ? null : t;
}
const msToPdfDate = (ms) => `D:${new Date(ms || Date.now()).toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`;

// ── export ──────────────────────────────────────────────────────────────────

const ELEMENT_OF = {
  Text: 'text', FreeText: 'freetext', Highlight: 'highlight', Underline: 'underline', StrikeOut: 'strikeout',
  Squiggly: 'squiggly', Square: 'square', Circle: 'circle', Line: 'line', Ink: 'ink', Polygon: 'polygon',
  PolyLine: 'polyline', Stamp: 'stamp', Caret: 'caret',
};

const valueText = (v) => {
  if (!v) return '';
  if (v instanceof PDFName) return v.asString().slice(1);
  if (typeof v.decodeText === 'function') return v.decodeText();
  if (typeof v.asString === 'function') return v.asString();
  return String(v);
};
// XFDF spells annotation flags out as words, e.g. flags="print,nozoom".
const FLAG_WORDS = [[1, 'invisible'], [2, 'hidden'], [4, 'print'], [8, 'nozoom'], [16, 'norotate'], [32, 'noview'], [64, 'readonly'], [128, 'locked'], [256, 'togglenoview']];
const flagWords = (n) => FLAG_WORDS.filter(([bit]) => n & bit).map(([, w]) => w).join(',');

const numArray = (arr) => (arr instanceof PDFArray ? arr.asArray().map((x) => (x instanceof PDFNumber ? x.asNumber() : Number(x))) : null);

/**
 * Every markup annotation in the document as XFDF.
 * Returns { xml, count, skipped } — skipped counts links, widgets and other
 * non-comment annotations, which XFDF comment exchange leaves out.
 */
export async function exportXfdf(bytes, { fileName = 'document.pdf' } = {}) {
  const doc = await load(bytes);
  const ctx = doc.context;
  const lines = [];
  let count = 0, skipped = 0;

  doc.getPages().forEach((page, pageIndex) => {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (!annots) return;
    for (const ref of annots.asArray()) {
      const d = ctx.lookup(ref, PDFDict);
      if (!d) continue;
      const subtype = valueText(d.get(PDFName.of('Subtype')));
      const el = ELEMENT_OF[subtype];
      if (!el) { skipped++; continue; }

      const attrs = { page: pageIndex };
      const rect = numArray(d.lookup(PDFName.of('Rect')));
      if (rect) attrs.rect = rect.map((n) => +n.toFixed(3)).join(',');
      const color = toHexColor(numArray(d.lookup(PDFName.of('C'))));
      if (color) attrs.color = color;
      const ic = toHexColor(numArray(d.lookup(PDFName.of('IC'))));
      if (ic) attrs['interior-color'] = ic;
      const ca = d.get(PDFName.of('CA'));
      if (ca instanceof PDFNumber) attrs.opacity = ca.asNumber();
      const t = d.get(PDFName.of('T'));
      if (t) attrs.title = valueText(t);
      const nm = d.get(PDFName.of('NM'));
      if (nm) attrs.name = valueText(nm);
      const mdate = d.get(PDFName.of('M'));
      if (mdate) attrs.date = valueText(mdate);
      const bs = d.lookupMaybe(PDFName.of('BS'), PDFDict);
      const w = bs?.get(PDFName.of('W'));
      if (w instanceof PDFNumber) attrs.width = w.asNumber();
      const it = d.get(PDFName.of('IT'));
      if (it) attrs.intent = valueText(it);
      const flags = d.get(PDFName.of('F'));
      if (flags instanceof PDFNumber) { const f = flagWords(flags.asNumber()); if (f) attrs.flags = f; }

      const quads = numArray(d.lookup(PDFName.of('QuadPoints')));
      if (quads) attrs.coords = quads.map((n) => +n.toFixed(3)).join(',');
      const verts = numArray(d.lookup(PDFName.of('Vertices')));
      if (verts) attrs.vertices = verts.map((n) => +n.toFixed(3)).join(',');
      const l = numArray(d.lookup(PDFName.of('L')));
      if (l && l.length >= 4) { attrs.start = `${l[0]},${l[1]}`; attrs.end = `${l[2]},${l[3]}`; }
      const le = d.lookup(PDFName.of('LE'));
      if (le instanceof PDFArray && le.size() >= 2) attrs.head = valueText(le.get(1)) || 'None';
      if (subtype === 'Stamp') { const icon = d.get(PDFName.of('Name')); if (icon) attrs.icon = valueText(icon); }
      if (subtype === 'Text') { const icon = d.get(PDFName.of('Name')); attrs.icon = icon ? valueText(icon) : 'Note'; }

      const attrText = Object.entries(attrs).map(([k, v]) => `${k}="${encodeEntities(v)}"`).join(' ');
      const inner = [];
      const contents = d.get(PDFName.of('Contents'));
      if (contents) inner.push(`<contents>${encodeEntities(valueText(contents))}</contents>`);
      const ink = d.lookup(PDFName.of('InkList'));
      if (ink instanceof PDFArray) {
        const gestures = ink.asArray().map((g) => numArray(ctx.lookup(g)) || []).filter((g) => g.length >= 2);
        inner.push(`<inklist>${gestures.map((g) => `<gesture>${pairs(g).map(([x, y]) => `${+x.toFixed(3)},${+y.toFixed(3)}`).join(';')}</gesture>`).join('')}</inklist>`);
      }
      lines.push(inner.length ? `    <${el} ${attrText}>${inner.join('')}</${el}>` : `    <${el} ${attrText}/>`);
      count++;
    }
  });

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve">',
    '  <annots>',
    ...lines,
    '  </annots>',
    `  <f href="${encodeEntities(fileName)}"/>`,
    '</xfdf>',
    '',
  ].join('\n');
  return { xml, count, skipped };
}

// ── import ──────────────────────────────────────────────────────────────────

const boundsOf = (points) => {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

/**
 * XFDF → the app's annotation model.
 *
 * Returns { annots, skipped: [{ element, reason }], fileName }. Pages are
 * 0-based in XFDF and 1-based here. Pass `pageCount` to drop comments aimed
 * at pages the document does not have.
 */
export function parseXfdf(xml, { pageCount = Infinity } = {}) {
  const root = parseXml(xml);
  const xfdf = root.children.find((c) => localName(c.name) === 'xfdf');
  if (!xfdf) throw new Error('This is not an XFDF file — there is no <xfdf> element.');
  const annotsNode = childNamed(xfdf, 'annots');
  const f = childNamed(xfdf, 'f');
  const annots = [];
  const skipped = [];

  for (const node of annotsNode?.children || []) {
    const el = localName(node.name);
    const a = node.attrs;
    const page = Number(a.page) + 1;
    if (!Number.isFinite(page) || page < 1) { skipped.push({ element: el, reason: 'no page' }); continue; }
    if (page > pageCount) { skipped.push({ element: el, reason: `page ${page} is beyond the end of the document` }); continue; }

    const rect = nums(a.rect);
    const base = {
      page,
      color: a.color || '#FFD400',
      opacity: a.opacity != null ? Number(a.opacity) : 1,
      width: a.width != null ? Number(a.width) : 2,
      author: a.title || '',
      created: pdfDateToMs(a.date) ?? Date.now(),
      contents: childNamed(node, 'contents')?.text?.trim() || '',
      xfdfName: a.name || null,
    };
    if (rect.length === 4) base.rect = rect;

    switch (el) {
      case 'highlight': case 'underline': case 'strikeout': case 'squiggly': {
        const c = nums(a.coords);
        const quads = [];
        for (let i = 0; i + 7 < c.length; i += 8) quads.push(c.slice(i, i + 8));
        if (!quads.length && !base.rect) { skipped.push({ element: el, reason: 'no position' }); continue; }
        const type = el === 'strikeout' ? 'strikethrough' : el === 'squiggly' ? 'underline' : el;
        annots.push({ ...base, type, quads, rect: base.rect || boundsOf(quads.flatMap((q) => pairs(q))) });
        break;
      }
      case 'square': case 'circle':
        if (!base.rect) { skipped.push({ element: el, reason: 'no rectangle' }); continue; }
        annots.push({ ...base, type: el === 'square' ? 'rect' : 'circle', ...(a['interior-color'] ? { fill: a['interior-color'] } : {}) });
        break;
      case 'line': {
        const s = nums(a.start), e = nums(a.end);
        if (s.length < 2 || e.length < 2) { skipped.push({ element: el, reason: 'no end points' }); continue; }
        const line = [s[0], s[1], e[0], e[1]];
        if (a.intent === 'LineDimension') {
          annots.push({ ...base, type: 'measureDistance', points: [[s[0], s[1]], [e[0], e[1]]], rect: boundsOf([[s[0], s[1]], [e[0], e[1]]]), label: base.contents });
        } else {
          const arrow = /arrow/i.test(a.head || '');
          annots.push({ ...base, type: arrow ? 'arrow' : 'line', line, rect: base.rect || boundsOf([[s[0], s[1]], [e[0], e[1]]]) });
        }
        break;
      }
      case 'polygon': case 'polyline': {
        const pts = pairs(nums(a.vertices));
        if (pts.length < 2) { skipped.push({ element: el, reason: 'no vertices' }); continue; }
        if (a.intent === 'PolygonDimension' || a.intent === 'PolyLineDimension') {
          annots.push({ ...base, type: el === 'polygon' ? 'measureArea' : 'measurePerimeter', points: pts, rect: boundsOf(pts), label: base.contents });
        } else {
          // no plain polygon type in the app: keep the shape as a freehand path
          const path = el === 'polygon' ? [...pts, pts[0]] : pts;
          annots.push({ ...base, type: 'ink', paths: [path], rect: boundsOf(path) });
        }
        break;
      }
      case 'ink': {
        const list = childNamed(node, 'inklist');
        const paths = (list?.children || [])
          .filter((g) => localName(g.name) === 'gesture')
          .map((g) => g.text.split(';').map((p) => nums(p)).filter((p) => p.length >= 2).map((p) => [p[0], p[1]]))
          .filter((p) => p.length >= 2);
        if (!paths.length) { skipped.push({ element: el, reason: 'no strokes' }); continue; }
        annots.push({ ...base, type: 'ink', paths, rect: boundsOf(paths.flat()) });
        break;
      }
      case 'text':
        if (!base.rect) { skipped.push({ element: el, reason: 'no position' }); continue; }
        annots.push({ ...base, type: 'note', text: base.contents });
        break;
      case 'freetext':
        if (!base.rect) { skipped.push({ element: el, reason: 'no position' }); continue; }
        annots.push({ ...base, type: 'text', text: base.contents, fontSize: 12, textColor: '#111111' });
        break;
      case 'stamp':
        if (!base.rect) { skipped.push({ element: el, reason: 'no position' }); continue; }
        annots.push({ ...base, type: 'stamp', text: base.contents || (a.icon || 'APPROVED').replace(/^SB/, '').toUpperCase() });
        break;
      default:
        skipped.push({ element: el, reason: 'not a comment type this app edits' });
    }
  }

  return { annots, skipped, fileName: f?.attrs?.href || null };
}

export { msToPdfDate, pdfDateToMs };
