// Accessibility: checking a document against the things PDF/UA and WCAG
// actually require, and fixing the ones that can be fixed automatically.
//
// The checks are run locally against the file's own structure — no external
// validator. They cover the failures that account for most real-world
// remediation work; they are not a complete PDF/UA conformance claim, and the
// UI says so.
import {
  PDFName, PDFDict, PDFArray, PDFString, PDFHexString, PDFNumber, PDFBool,
} from 'pdf-lib';
import { load, save } from './pdfOps.js';
import { taggableRegions, wrapRegions, tokenize } from './contentStream.js';
import { pageContent } from './pdfStreams.js';

export const SEVERITY = { fail: 'fail', warn: 'warn', pass: 'pass', skip: 'skip' };

/**
 * Readable form of a PDF value.
 *
 * Names are compared as `/Image`, `/Figure` and so on, so they must go through
 * asString(). PDFName also implements decodeText(), which returns something
 * else entirely — checking it first silently breaks every name comparison.
 */
const text = (v) => {
  if (!v) return '';
  if (v instanceof PDFName) return v.asString();
  if (typeof v.decodeText === 'function') return v.decodeText();
  if (typeof v.asString === 'function') return v.asString();
  return String(v);
};

const catalogOf = (doc) => doc.catalog;

function structTreeRoot(doc) {
  return catalogOf(doc).lookupMaybe(PDFName.of('StructTreeRoot'), PDFDict) || null;
}

function isMarked(doc) {
  const mi = catalogOf(doc).lookupMaybe(PDFName.of('MarkInfo'), PDFDict);
  const marked = mi?.get(PDFName.of('Marked'));
  return marked instanceof PDFBool ? marked.asBoolean() : false;
}

/** Walk every struct element under the tree root. */
function walkStructElems(doc, visit) {
  const root = structTreeRoot(doc);
  if (!root) return;
  const seen = new Set();
  const step = (node, depth) => {
    if (!node || depth > 60) return;
    const dict = node instanceof PDFDict ? node : doc.context.lookup(node, PDFDict);
    if (!dict) return;
    const key = dict.toString().slice(0, 40) + depth;
    if (seen.has(key) && depth > 4) return;
    seen.add(key);
    if (dict.get(PDFName.of('S'))) visit(dict);
    const k = dict.get(PDFName.of('K'));
    const kids = k instanceof PDFArray ? k.asArray() : k ? [k] : [];
    for (const kid of kids) {
      const resolved = doc.context.lookup(kid);
      if (resolved instanceof PDFDict) step(resolved, depth + 1);
    }
  };
  const k = root.get(PDFName.of('K'));
  const kids = k instanceof PDFArray ? k.asArray() : k ? [k] : [];
  for (const kid of kids) step(doc.context.lookup(kid), 0);
}

/** Figures in the structure tree, with whatever alternative text they carry. */
export async function listFigures(bytes) {
  const doc = await load(bytes);
  const out = [];
  let i = 0;
  walkStructElems(doc, (dict) => {
    const s = dict.get(PDFName.of('S'));
    if (!s || text(s) !== '/Figure') return;
    const alt = dict.get(PDFName.of('Alt'));
    out.push({ index: i++, alt: alt ? text(alt) : '', hasAlt: !!alt && text(alt).trim().length > 0 });
  });
  return out;
}

/**
 * Where each figure is drawn: { index, page (1-based), rect [x1, y1, x2, y2] }
 * in PDF user space, or null when it cannot be traced. A figure's structure
 * element points at marked-content IDs on a page; the images and forms drawn
 * inside that marked content, transformed by the current matrix, give its box.
 */
export async function locateFigures(bytes) {
  const doc = await load(bytes);
  const pages = doc.getPages();
  const pageIndex = (ref) => pages.findIndex((p) => p.ref === ref || (ref && p.ref.tag === ref.tag));
  const figs = [];
  walkStructElems(doc, (dict) => {
    if (text(dict.get(PDFName.of('S'))) !== '/Figure') return;
    const pg = dict.get(PDFName.of('Pg'));
    const mcids = new Set();
    let page = pg ? pageIndex(pg) : -1;
    const k = dict.get(PDFName.of('K'));
    for (const kid of k instanceof PDFArray ? k.asArray() : k != null ? [k] : []) {
      const v = doc.context.lookup(kid);
      if (v instanceof PDFNumber) mcids.add(v.asNumber());
      else if (v instanceof PDFDict && text(v.get(PDFName.of('Type'))) === '/MCR') {
        const id = v.get(PDFName.of('MCID'));
        if (id instanceof PDFNumber) mcids.add(id.asNumber());
        const p = v.get(PDFName.of('Pg'));
        if (page < 0 && p) page = pageIndex(p);
      }
    }
    figs.push({ index: figs.length, page, mcids });
  });

  const boxes = new Map();          // page → Map(mcid → [x1,y1,x2,y2])
  const boxesOn = (pi) => {
    if (boxes.has(pi)) return boxes.get(pi);
    const found = new Map();
    const { content } = pageContent(doc, pages[pi]);
    const mul = (m, n) => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [], marks = [];      // marks: MCID (or null) of each open BDC/BMC
    let operands = [];
    const grow = (mcid) => {
      const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => [x * ctm[0] + y * ctm[2] + ctm[4], x * ctm[1] + y * ctm[3] + ctm[5]]);
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const r = found.get(mcid);
      const nb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      found.set(mcid, r ? [Math.min(r[0], nb[0]), Math.min(r[1], nb[1]), Math.max(r[2], nb[2]), Math.max(r[3], nb[3])] : nb);
    };
    for (const t of tokenize(content)) {
      if (t.type !== 'operator' && t.type !== 'inlineImage') { operands.push(t); continue; }
      const op = t.type === 'inlineImage' ? 'BI' : t.value;
      if (op === 'q') stack.push(ctm);
      else if (op === 'Q') ctm = stack.pop() || ctm;
      else if (op === 'cm') { const a = operands.map((o) => Number(o.value)); if (a.length === 6 && a.every(Number.isFinite)) ctm = mul(a, ctm); }
      else if (op === 'BDC') { const m = /\/MCID\s+(\d+)/.exec(operands[1]?.value || ''); marks.push(m ? Number(m[1]) : null); }
      else if (op === 'BMC') marks.push(null);
      else if (op === 'EMC') marks.pop();
      else if (op === 'Do' || op === 'BI') {
        const mcid = [...marks].reverse().find((m) => m != null);
        if (mcid != null) grow(mcid);
      }
      operands = [];
    }
    boxes.set(pi, found);
    return found;
  };

  return figs.map((f) => {
    if (f.page < 0 || !f.mcids.size) return { index: f.index, page: null, rect: null };
    const found = boxesOn(f.page);
    let rect = null;
    for (const id of f.mcids) {
      const r = found.get(id);
      if (r) rect = rect ? [Math.min(rect[0], r[0]), Math.min(rect[1], r[1]), Math.max(rect[2], r[2]), Math.max(rect[3], r[3])] : r;
    }
    return { index: f.index, page: rect ? f.page + 1 : null, rect };
  });
}

/** Set alternative text on figures by their position in the structure tree. */
export async function setFigureAlts(bytes, alts /* { [index]: string } */) {
  const doc = await load(bytes);
  let i = 0, changed = 0;
  walkStructElems(doc, (dict) => {
    const s = dict.get(PDFName.of('S'));
    if (!s || text(s) !== '/Figure') return;
    const value = alts[i];
    i++;
    if (value == null) return;
    const trimmed = String(value).trim();
    if (trimmed) dict.set(PDFName.of('Alt'), PDFHexString.fromText(trimmed));
    else dict.delete(PDFName.of('Alt'));
    changed++;
  });
  return { bytes: await save(doc), changed };
}

// ── fixes ───────────────────────────────────────────────────────────────────

export async function setLanguage(bytes, lang) {
  const doc = await load(bytes);
  const value = String(lang || '').trim();
  if (!value) throw new Error('Choose a language.');
  catalogOf(doc).set(PDFName.of('Lang'), PDFString.of(value));
  return save(doc);
}

/** A title, plus the viewer preference that makes readers announce it. */
export async function setTitle(bytes, title, { display = true } = {}) {
  const doc = await load(bytes);
  const value = String(title || '').trim();
  if (!value) throw new Error('Enter a document title.');
  doc.setTitle(value);
  if (display) {
    const cat = catalogOf(doc);
    let prefs = cat.lookupMaybe(PDFName.of('ViewerPreferences'), PDFDict);
    if (!prefs) { prefs = doc.context.obj({}); cat.set(PDFName.of('ViewerPreferences'), prefs); }
    prefs.set(PDFName.of('DisplayDocTitle'), PDFBool.True);
  }
  return save(doc);
}

export async function setDisplayDocTitle(bytes, on = true) {
  const doc = await load(bytes);
  const cat = catalogOf(doc);
  let prefs = cat.lookupMaybe(PDFName.of('ViewerPreferences'), PDFDict);
  if (!prefs) { prefs = doc.context.obj({}); cat.set(PDFName.of('ViewerPreferences'), prefs); }
  prefs.set(PDFName.of('DisplayDocTitle'), on ? PDFBool.True : PDFBool.False);
  return save(doc);
}

// ── tagging ─────────────────────────────────────────────────────────────────

/** Names in a page's /XObject resources whose Subtype is /Image. */
function imageNames(doc, page) {
  const names = new Set();
  const res = page.node.lookupMaybe(PDFName.of('Resources'), PDFDict);
  const xo = res?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  if (!xo) return names;
  for (const key of xo.keys()) {
    const obj = xo.lookup(key);
    const sub = obj?.dict ? obj.dict.get(PDFName.of('Subtype')) : obj?.get?.(PDFName.of('Subtype'));
    if (sub && text(sub) === '/Image') names.add(key.asString().slice(1));
  }
  return names;
}

/** The largest font size set inside a region, used to spot headings. */
function regionFontSize(content, region) {
  const tokens = tokenize(content.slice(region.start, region.end));
  let max = 0;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type === 'operator' && tokens[i].value === 'Tf') {
      const size = Number(tokens[i - 1]?.value);
      if (Number.isFinite(size)) max = Math.max(max, Math.abs(size));
    }
  }
  return max;
}

/**
 * Tag a document: wrap every text object and image in marked content, then
 * build the structure tree that points at them.
 *
 * Headings are inferred from font size relative to the document's most common
 * size — enough for a reader to navigate by, though a human should still check
 * the levels. Reading order follows the order content appears in the page's
 * own content stream, which is how it was drawn.
 */
export async function autoTag(bytes, { headingRatio = 1.2 } = {}) {
  const doc = await load(bytes);
  const ctx = doc.context;
  const pages = doc.getPages();

  // first pass: collect regions and their font sizes so headings can be judged
  // against the document as a whole rather than one page
  const perPage = [];
  const sizeCounts = new Map();
  for (const page of pages) {
    // deliberately not normalize(): it injects synthetic q/Q streams that are
    // not raw streams, and the file as loaded already has what we need
    const { content, readable } = pageContent(doc, page);
    const images = imageNames(doc, page);
    const regions = content ? taggableRegions(content, { isImage: (n) => images.has(n) }) : [];
    for (const r of regions) {
      if (r.kind !== 'text') continue;
      const size = Math.round(regionFontSize(content, r) * 2) / 2;
      if (size > 0) sizeCounts.set(size, (sizeCounts.get(size) || 0) + 1);
    }
    perPage.push({ page, content, regions, readable });
  }

  const bodySize = [...sizeCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 0;

  const root = ctx.obj({ Type: 'StructTreeRoot', K: [], ParentTree: ctx.obj({ Nums: [] }), ParentTreeNextKey: 0 });
  const rootRef = ctx.register(root);
  const docElem = ctx.obj({ Type: 'StructElem', S: 'Document', P: rootRef, K: [] });
  const docRef = ctx.register(docElem);
  root.set(PDFName.of('K'), ctx.obj([docRef]));

  const docKids = docElem.lookup(PDFName.of('K'), PDFArray);
  const nums = root.lookup(PDFName.of('ParentTree'), PDFDict).lookup(PDFName.of('Nums'), PDFArray);

  let structParents = 0;
  let tagged = 0, skipped = 0;

  for (const { page, content, regions, readable } of perPage) {
    if (!readable || !regions.length) { skipped++; continue; }

    const specs = regions.map((r, i) => {
      if (r.kind === 'image') return { tag: 'Figure', mcid: i };
      const size = regionFontSize(content, r);
      if (bodySize && size >= bodySize * headingRatio * 1.35) return { tag: 'H1', mcid: i };
      if (bodySize && size >= bodySize * headingRatio) return { tag: 'H2', mcid: i };
      return { tag: 'P', mcid: i };
    });

    const wrapped = wrapRegions(content, regions, (r, i) => specs[i]);
    const newStream = ctx.flateStream(wrapped);
    page.node.set(PDFName.of('Contents'), ctx.obj([ctx.register(newStream)]));
    page.node.set(PDFName.of('StructParents'), PDFNumber.of(structParents));

    const kidRefs = [];
    specs.forEach((spec, i) => {
      const elem = ctx.obj({
        Type: 'StructElem', S: spec.tag, P: docRef, Pg: page.ref, K: PDFNumber.of(spec.mcid),
      });
      if (spec.tag === 'Figure') elem.set(PDFName.of('Alt'), PDFHexString.fromText(''));
      const ref = ctx.register(elem);
      kidRefs.push(ref);
      docKids.push(ref);
      void i;
    });

    nums.push(PDFNumber.of(structParents));
    nums.push(ctx.obj(kidRefs));
    structParents++;
    tagged += specs.length;
  }

  // Never label a document as tagged when nothing was actually tagged: an empty
  // structure tree passes a naive check while helping no one.
  if (tagged === 0) {
    const err = new Error(skipped
      ? `Nothing could be tagged: ${skipped} page${skipped === 1 ? '' : 's'} had no readable text or images. Scanned pages need OCR first.`
      : 'This document has no content that can be tagged.');
    err.code = 'NOTHING_TO_TAG';
    err.pagesSkipped = skipped;
    throw err;
  }

  root.set(PDFName.of('ParentTreeNextKey'), PDFNumber.of(structParents));
  const cat = catalogOf(doc);
  cat.set(PDFName.of('StructTreeRoot'), rootRef);
  cat.set(PDFName.of('MarkInfo'), ctx.obj({ Marked: true }));

  return { bytes: await save(doc), elements: tagged, pagesTagged: structParents, pagesSkipped: skipped };
}

// ── the checker ─────────────────────────────────────────────────────────────

const check = (id, title, status, detail, { fix = null, why = '' } = {}) => ({ id, title, status, detail, fix, why });

/**
 * Audit a document.
 *
 * `pdf` is an optional pdf.js document; without it the text-layer check is
 * skipped rather than guessed at.
 */
export async function auditDocument(bytes, { pdf } = {}) {
  const doc = await load(bytes);
  const cat = catalogOf(doc);
  const pages = doc.getPages();
  const checks = [];

  const tree = structTreeRoot(doc);
  const marked = isMarked(doc);
  // A tree with nothing in it is not a tagged document, however the catalog is
  // labelled — count the elements rather than trusting the entry's presence.
  let elementCount = 0;
  walkStructElems(doc, (d) => { if (text(d.get(PDFName.of('S'))) !== '/Document') elementCount++; });
  const reallyTagged = !!tree && marked && elementCount > 0;

  checks.push(reallyTagged
    ? check('tagged', 'Document is tagged', SEVERITY.pass, `A structure tree with ${elementCount} element${elementCount === 1 ? '' : 's'} is present.`)
    : check('tagged', 'Document is tagged', SEVERITY.fail,
      !tree ? 'There is no structure tree, so assistive technology cannot determine reading order.'
        : elementCount === 0 ? 'A structure tree exists but contains no elements, so nothing is actually tagged.'
          : 'A structure tree exists but the document is not marked as tagged.',
      { fix: 'autoTag', why: 'PDF/UA 7.1 — content must be tagged so it can be read in a meaningful order.' }));

  const lang = cat.get(PDFName.of('Lang'));
  const langValue = lang ? text(lang).replace(/^\(|\)$/g, '') : '';
  checks.push(langValue
    ? check('lang', 'Document language is set', SEVERITY.pass, `Language is “${langValue}”.`)
    : check('lang', 'Document language is set', SEVERITY.fail, 'No language is declared, so screen readers cannot choose a voice.',
      { fix: 'setLanguage', why: 'WCAG 3.1.1 Language of Page.' }));

  const title = doc.getTitle?.() || '';
  checks.push(title.trim()
    ? check('title', 'Document has a title', SEVERITY.pass, `Title is “${title}”.`)
    : check('title', 'Document has a title', SEVERITY.fail, 'The document has no title, so it is announced by file name.',
      { fix: 'setTitle', why: 'WCAG 2.4.2 Page Titled.' }));

  const prefs = cat.lookupMaybe(PDFName.of('ViewerPreferences'), PDFDict);
  const ddt = prefs?.get(PDFName.of('DisplayDocTitle'));
  const showsTitle = ddt instanceof PDFBool ? ddt.asBoolean() : false;
  checks.push(showsTitle
    ? check('displayDocTitle', 'Title is shown instead of the file name', SEVERITY.pass, 'DisplayDocTitle is on.')
    : check('displayDocTitle', 'Title is shown instead of the file name', SEVERITY.fail, 'Readers will show the file name in the window title.',
      { fix: 'setDisplayDocTitle', why: 'PDF/UA 7.1 — the title must be the thing presented to the user.' }));

  // figures
  let figures = 0, figuresWithAlt = 0;
  walkStructElems(doc, (dict) => {
    if (text(dict.get(PDFName.of('S'))) !== '/Figure') return;
    figures++;
    const alt = dict.get(PDFName.of('Alt'));
    if (alt && text(alt).trim()) figuresWithAlt++;
  });
  if (!tree) {
    checks.push(check('figureAlt', 'Images have alternative text', SEVERITY.skip, 'Cannot be checked until the document is tagged.'));
  } else if (figures === 0) {
    checks.push(check('figureAlt', 'Images have alternative text', SEVERITY.pass, 'No figures are tagged in this document.'));
  } else {
    checks.push(figuresWithAlt === figures
      ? check('figureAlt', 'Images have alternative text', SEVERITY.pass, `All ${figures} figure${figures === 1 ? '' : 's'} have alternative text.`)
      : check('figureAlt', 'Images have alternative text', SEVERITY.fail,
        `${figures - figuresWithAlt} of ${figures} figures have no alternative text.`,
        { fix: 'altText', why: 'WCAG 1.1.1 Non-text Content.' }));
  }

  // form fields need a description a screen reader can announce
  let fields = 0, described = 0;
  const acro = cat.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  const fieldArr = acro?.lookupMaybe(PDFName.of('Fields'), PDFArray);
  if (fieldArr) {
    for (const ref of fieldArr.asArray()) {
      const d = doc.context.lookup(ref, PDFDict);
      if (!d) continue;
      fields++;
      const tu = d.get(PDFName.of('TU'));
      if (tu && text(tu).trim()) described++;
    }
  }
  checks.push(fields === 0
    ? check('fieldLabels', 'Form fields are labelled', SEVERITY.pass, 'This document has no form fields.')
    : described === fields
      ? check('fieldLabels', 'Form fields are labelled', SEVERITY.pass, `All ${fields} fields have a tooltip.`)
      : check('fieldLabels', 'Form fields are labelled', SEVERITY.fail,
        `${fields - described} of ${fields} fields have no tooltip, so they are announced without a name.`,
        { why: 'WCAG 1.3.1 / 4.1.2 — fix these in Form Fields → properties.' }));

  // tab order must follow the structure, not the order widgets were added
  let widgetPages = 0, orderedPages = 0;
  for (const page of pages) {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    const hasWidget = annots?.asArray().some((ref) => {
      const d = doc.context.lookup(ref, PDFDict);
      return d && text(d.get(PDFName.of('Subtype'))) === '/Widget';
    });
    if (!hasWidget) continue;
    widgetPages++;
    if (text(page.node.get(PDFName.of('Tabs'))) === '/S') orderedPages++;
  }
  checks.push(widgetPages === 0
    ? check('tabOrder', 'Tab order is defined', SEVERITY.pass, 'No pages carry form fields.')
    : orderedPages === widgetPages
      ? check('tabOrder', 'Tab order is defined', SEVERITY.pass, `All ${widgetPages} pages with fields declare a tab order.`)
      : check('tabOrder', 'Tab order is defined', SEVERITY.fail,
        `${widgetPages - orderedPages} page${widgetPages - orderedPages === 1 ? '' : 's'} with fields do not declare a tab order.`,
        { fix: 'setTabOrder', why: 'PDF/UA 7.18.1 — keyboard users must move through fields predictably.' }));

  // bookmarks help navigation in long documents
  const outlines = cat.lookupMaybe(PDFName.of('Outlines'), PDFDict);
  const hasOutline = !!outlines?.get(PDFName.of('First'));
  checks.push(pages.length < 10
    ? check('bookmarks', 'Long documents have bookmarks', SEVERITY.pass, 'Short document — bookmarks are not required.')
    : hasOutline
      ? check('bookmarks', 'Long documents have bookmarks', SEVERITY.pass, 'An outline is present.')
      : check('bookmarks', 'Long documents have bookmarks', SEVERITY.warn,
        `${pages.length} pages with no bookmarks makes navigation slow.`, { why: 'WCAG 2.4.5 Multiple Ways.' }));

  // scanned pages carry no text at all
  if (pdf) {
    const empty = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const content = await (await pdf.getPage(p)).getTextContent();
      const chars = content.items.reduce((n, it) => n + (it.str || '').trim().length, 0);
      if (chars === 0) empty.push(p);
    }
    checks.push(empty.length === 0
      ? check('textLayer', 'Every page has real text', SEVERITY.pass, 'No image-only pages found.')
      : check('textLayer', 'Every page has real text', SEVERITY.fail,
        `${empty.length} page${empty.length === 1 ? '' : 's'} contain no text (${empty.slice(0, 8).join(', ')}${empty.length > 8 ? '…' : ''}). Scanned pages are invisible to a screen reader.`,
        { fix: 'ocr', why: 'WCAG 1.4.5 Images of Text.' }));
  } else {
    checks.push(check('textLayer', 'Every page has real text', SEVERITY.skip, 'Open the document to check for scanned pages.'));
  }

  const counted = checks.filter((c) => c.status !== SEVERITY.skip);
  const passed = counted.filter((c) => c.status === SEVERITY.pass).length;
  return {
    checks,
    passed,
    total: counted.length,
    failed: counted.filter((c) => c.status === SEVERITY.fail).length,
    warnings: counted.filter((c) => c.status === SEVERITY.warn).length,
    tagged: reallyTagged,
    figures,
  };
}
