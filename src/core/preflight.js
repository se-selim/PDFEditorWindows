// Preflight: inspecting a document for what print shops, archives and screens
// each need, before it is sent anywhere.
//
// The inventory is gathered once — fonts, images at their placed resolution,
// colour spaces, transparency, scripts, attachments, page boxes — and then
// judged against a profile. The same inventory drives the PDF/A checks.
import { PDFName, PDFDict, PDFArray, PDFNumber, PDFStream, PDFRef, PDFBool } from 'pdf-lib';
import { load } from './pdfOps.js';
import { tokenize } from './contentStream.js';
import { pageContent, decodeStream } from './pdfStreams.js';

export const STATUS = { pass: 'pass', warn: 'warn', fail: 'fail', info: 'info' };

export const PROFILES = [
  ['print', 'Commercial print', 'Press-ready: embedded fonts, 300 ppi images, no scripts.'],
  ['office', 'Office printing', 'Desktop printers: embedded fonts, 150 ppi images.'],
  ['screen', 'Screen & email', 'Small and fast: flags oversized images, needs no embedding.'],
  ['pdfa', 'PDF/A archive', 'Long-term archiving: embedded fonts, output intent, no scripts or encryption.'],
];

const nameOf = (v) => (v instanceof PDFName ? v.asString().slice(1) : v?.asString?.()?.replace(/^\//, '') ?? null);
const num = (v) => (v instanceof PDFNumber ? v.asNumber() : Number.NaN);

// ── 2D affine matrices [a b c d e f] ────────────────────────────────────────
const IDENTITY = [1, 0, 0, 1, 0, 0];
export function multiply(m, n) {
  // m then n: the result maps a point through m first, then n
  return [
    m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

/**
 * Where images are drawn, and how big: walk the operators keeping the
 * graphics-state stack, and at each `Do` read the size the unit square is
 * mapped to.
 *
 * `resolve(name)` says what an XObject name means *in the current resources*:
 *   { kind: 'image', value }                          — reported with its placement
 *   { kind: 'form', content, matrix, resolve }        — walked into, with its own
 *                                                       resolver, since a form's
 *                                                       names refer to its own
 *                                                       resources, not the page's
 * Returns one entry per image drawn: { name, value, width, height, depth }.
 */
export function placements(content, resolve, ctm = IDENTITY, depth = 0) {
  const tokens = tokenize(content);
  const stack = [];
  let m = ctm;
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type !== 'operator') continue;
    if (t.value === 'q') stack.push(m);
    else if (t.value === 'Q') m = stack.pop() || ctm;
    else if (t.value === 'cm') {
      const args = tokens.slice(i - 6, i).map((x) => Number(x.value));
      if (args.length === 6 && args.every(Number.isFinite)) m = multiply(args, m);
    } else if (t.value === 'Do') {
      const prev = tokens[i - 1];
      if (prev?.type !== 'name') continue;
      const name = prev.value.slice(1);
      const target = resolve?.(name);
      if (!target) continue;
      if (target.kind === 'image') {
        out.push({ name, value: target.value, width: Math.hypot(m[0], m[1]), height: Math.hypot(m[2], m[3]), depth });
      } else if (target.kind === 'form' && depth < 8 && target.content) {
        out.push(...placements(target.content, target.resolve, multiply(target.matrix || IDENTITY, m), depth + 1));
      }
    }
  }
  return out;
}

// ── fonts ───────────────────────────────────────────────────────────────────

function fontInfo(doc, fontDict) {
  const subtype = nameOf(fontDict.get(PDFName.of('Subtype')));
  const base = nameOf(fontDict.get(PDFName.of('BaseFont'))) || '(unnamed)';
  if (subtype === 'Type3') return { name: base, subtype, embedded: true, subset: false };

  let descriptor = fontDict.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);
  if (subtype === 'Type0') {
    const desc = fontDict.lookupMaybe(PDFName.of('DescendantFonts'), PDFArray);
    const child = desc ? doc.context.lookup(desc.get(0), PDFDict) : null;
    descriptor = child?.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict) || null;
  }
  const embedded = !!descriptor && ['FontFile', 'FontFile2', 'FontFile3'].some((k) => descriptor.get(PDFName.of(k)));
  return { name: base.replace(/^[A-Z]{6}\+/, ''), subtype, embedded, subset: /^[A-Z]{6}\+/.test(base) };
}

// ── colour ──────────────────────────────────────────────────────────────────

/** A colour space reduced to a family: DeviceRGB, DeviceCMYK, DeviceGray, ICCBased, … */
function colourFamily(doc, cs) {
  if (!cs) return null;
  const resolved = cs instanceof PDFRef ? doc.context.lookup(cs) : cs;
  if (resolved instanceof PDFName) return nameOf(resolved);
  if (resolved instanceof PDFArray) {
    const family = nameOf(resolved.get(0));
    if (family === 'ICCBased') {
      const stream = doc.context.lookup(resolved.get(1));
      const n = stream instanceof PDFStream ? num(stream.dict.get(PDFName.of('N'))) : Number.NaN;
      return n === 4 ? 'ICCBased CMYK' : n === 1 ? 'ICCBased Gray' : 'ICCBased RGB';
    }
    if (family === 'Indexed') return `Indexed ${colourFamily(doc, resolved.get(1)) || ''}`.trim();
    return family;
  }
  return null;
}

const isRgb = (family) => /RGB/.test(family || '');

// ── the inventory ───────────────────────────────────────────────────────────

/**
 * Everything preflight judges, gathered in one pass over the document.
 */
export async function inventory(bytes) {
  const doc = await load(bytes);
  const ctx = doc.context;
  const cat = doc.catalog;
  const pages = doc.getPages();

  const fonts = new Map();       // name+subtype → info with pages
  const images = [];             // one per placement
  const transparency = [];
  const colourSpaces = new Set();
  const unreadablePages = [];

  const seenGs = new Set();

  /** Record the fonts and transparency a resource dictionary declares. */
  const scanResources = (res, pageNo) => {
    if (!res) return;
    const fontRes = res.lookupMaybe(PDFName.of('Font'), PDFDict);
    for (const key of fontRes?.keys() || []) {
      const fd = fontRes.lookupMaybe(key, PDFDict);
      if (!fd) continue;
      const info = fontInfo(doc, fd);
      const id = `${info.name}|${info.subtype}`;
      const existing = fonts.get(id) || { ...info, pages: new Set() };
      existing.pages.add(pageNo);
      fonts.set(id, existing);
    }

    const gsRes = res.lookupMaybe(PDFName.of('ExtGState'), PDFDict);
    for (const key of gsRes?.keys() || []) {
      const gs = gsRes.lookupMaybe(key, PDFDict);
      if (!gs) continue;
      const id = `${pageNo}|${key.asString()}`;
      if (seenGs.has(id)) continue;
      seenGs.add(id);
      const ca = num(gs.get(PDFName.of('ca'))), CA = num(gs.get(PDFName.of('CA')));
      const bm = nameOf(gs.get(PDFName.of('BM')));
      const smask = gs.get(PDFName.of('SMask'));
      const reasons = [];
      if (ca < 1 || CA < 1) reasons.push('opacity');
      if (bm && !['Normal', 'Compatible'].includes(bm)) reasons.push(`${bm} blending`);
      if (smask && nameOf(smask) !== 'None') reasons.push('soft mask');
      if (reasons.length) transparency.push({ page: pageNo, reasons });
    }
  };

  /**
   * A name resolver for one resource dictionary. Forms get a resolver over
   * their own resources, because the names inside a form refer to those.
   */
  const resolverFor = (res, pageNo) => {
    scanResources(res, pageNo);
    const xo = res?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    const byName = new Map();
    for (const key of xo?.keys() || []) byName.set(key.asString().slice(1), xo.lookup(key));
    return (name) => {
      const obj = byName.get(name);
      if (!(obj instanceof PDFStream)) return null;
      const sub = nameOf(obj.dict.get(PDFName.of('Subtype')));
      if (sub === 'Image') return { kind: 'image', value: obj };
      if (sub !== 'Form') return null;
      const formRes = obj.dict.lookupMaybe(PDFName.of('Resources'), PDFDict) || res;
      const matrixArr = obj.dict.lookupMaybe(PDFName.of('Matrix'), PDFArray);
      return {
        kind: 'form',
        content: decodeStream(obj) || '',
        matrix: matrixArr ? matrixArr.asArray().map(num) : IDENTITY,
        resolve: resolverFor(formRes, pageNo),
      };
    };
  };

  const recordImages = (content, resolve, pageNo) => {
    for (const p of placements(content, resolve)) {
      const img = p.value;
      const w = num(img.dict.get(PDFName.of('Width'))), h = num(img.dict.get(PDFName.of('Height')));
      const family = colourFamily(doc, img.dict.get(PDFName.of('ColorSpace')));
      const isMask = img.dict.get(PDFName.of('ImageMask')) instanceof PDFBool;
      const filter = img.dict.get(PDFName.of('Filter'));
      const filters = filter instanceof PDFArray ? filter.asArray().map(nameOf) : filter ? [nameOf(filter)] : [];
      const ppiX = p.width > 0 ? w / (p.width / 72) : Infinity;
      const ppiY = p.height > 0 ? h / (p.height / 72) : Infinity;
      if (family) colourSpaces.add(family);
      if (img.dict.get(PDFName.of('SMask'))) transparency.push({ page: pageNo, reasons: ['image soft mask'] });
      images.push({
        page: pageNo, name: p.name, pixels: [w, h],
        placed: [Math.round(p.width * 10) / 10, Math.round(p.height * 10) / 10],
        ppi: Math.round(Math.min(ppiX, ppiY)), colour: isMask ? 'Mask' : family || 'Unknown',
        filters, bytes: img.getContentsSize?.() ?? 0, inForm: p.depth > 0,
      });
    }
  };

  pages.forEach((page, i) => {
    const pageNo = i + 1;
    const { content, readable } = pageContent(doc, page);
    if (!readable) unreadablePages.push(pageNo);
    recordImages(content, resolverFor(page.node.Resources(), pageNo), pageNo);
  });

  // document-level facts
  const names = cat.lookupMaybe(PDFName.of('Names'), PDFDict);
  const jsTree = names?.get(PDFName.of('JavaScript'));
  const openAction = cat.lookup(PDFName.of('OpenAction'));
  const openActionJs = openAction instanceof PDFDict && nameOf(openAction.get(PDFName.of('S'))) === 'JavaScript';
  const catalogAA = !!cat.get(PDFName.of('AA'));
  let annotJs = 0, annotsWithoutAppearance = 0, annotsHidden = 0, annotCount = 0;
  const pageSizes = new Map();
  let pagesWithTrim = 0;

  for (const [i, page] of pages.entries()) {
    const { width, height } = page.getSize();
    const key = `${Math.round(width)}×${Math.round(height)}`;
    pageSizes.set(key, (pageSizes.get(key) || []).concat(i + 1));
    if (page.node.get(PDFName.of('TrimBox'))) pagesWithTrim++;

    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    for (const ref of annots?.asArray() || []) {
      const a = ctx.lookup(ref, PDFDict);
      if (!a) continue;
      const sub = nameOf(a.get(PDFName.of('Subtype')));
      if (sub === 'Popup') continue;
      annotCount++;
      const act = a.lookup(PDFName.of('A'));
      if (act instanceof PDFDict && nameOf(act.get(PDFName.of('S'))) === 'JavaScript') annotJs++;
      if (a.get(PDFName.of('AA'))) annotJs++;
      if (sub !== 'Link' && !a.get(PDFName.of('AP'))) annotsWithoutAppearance++;
      const f = num(a.get(PDFName.of('F')));
      if (Number.isFinite(f) && (f & 2 || f & 1)) annotsHidden++;
    }
  }

  const ef = names?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict);
  const efNames = ef?.lookupMaybe(PDFName.of('Names'), PDFArray);
  const attachments = efNames ? Math.floor(efNames.size() / 2) : 0;

  const intents = cat.lookupMaybe(PDFName.of('OutputIntents'), PDFArray);
  const outputIntents = (intents?.asArray() || []).map((r) => {
    const d = ctx.lookup(r, PDFDict);
    return d ? { subtype: nameOf(d.get(PDFName.of('S'))), identifier: d.get(PDFName.of('OutputConditionIdentifier'))?.decodeText?.() || '' } : null;
  }).filter(Boolean);

  const metaStream = cat.lookup(PDFName.of('Metadata'));
  const xmp = metaStream instanceof PDFStream ? decodeStream(metaStream) || '' : '';
  const pdfaPart = (/pdfaid:part(?:>|=")\s*(\d)/.exec(xmp) || [])[1] || null;
  const pdfaConformance = (/pdfaid:conformance(?:>|=")\s*([ABUabu])/.exec(xmp) || [])[1] || null;
  const metadataFiltered = metaStream instanceof PDFStream && !!metaStream.dict.get(PDFName.of('Filter'));

  const encrypted = !!ctx.trailerInfo?.Encrypt;
  const hasId = !!ctx.trailerInfo?.ID;
  const header = bytesHeader(bytes);

  const lzw = images.some((im) => im.filters.includes('LZWDecode'));

  return {
    pages: pages.length,
    fonts: [...fonts.values()].map((f) => ({ ...f, pages: [...f.pages].sort((a, b) => a - b) })),
    images,
    colourSpaces: [...colourSpaces],
    transparency,
    javascript: { documentLevel: !!jsTree, openAction: openActionJs, catalogActions: catalogAA, annotations: annotJs },
    annotations: { count: annotCount, withoutAppearance: annotsWithoutAppearance, hidden: annotsHidden },
    attachments,
    pageSizes: [...pageSizes.entries()].map(([size, list]) => ({ size, pages: list })),
    pagesWithTrim,
    outputIntents,
    xmp: { present: !!xmp, pdfaPart, pdfaConformance, filtered: metadataFiltered },
    encrypted, hasId, header, lzw, unreadablePages,
    tagged: !!cat.get(PDFName.of('StructTreeRoot')),
  };
}

function bytesHeader(bytes) {
  const head = String.fromCharCode(...bytes.subarray(0, 16));
  return (/%PDF-(\d\.\d)/.exec(head) || [])[1] || null;
}

// ── judging ─────────────────────────────────────────────────────────────────

const c = (id, title, status, detail, extra = {}) => ({ id, title, status, detail, ...extra });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const pageList = (list) => (list.length > 8 ? `${list.slice(0, 8).join(', ')}…` : list.join(', '));

/** Judge an inventory against a profile. */
export function judge(inv, profile = 'print') {
  const checks = [];
  const archive = profile === 'pdfa';
  const press = profile === 'print';
  const needsEmbedding = profile !== 'screen';

  // fonts
  const missing = inv.fonts.filter((f) => !f.embedded);
  checks.push(missing.length === 0
    ? c('fonts', 'Fonts are embedded', STATUS.pass, inv.fonts.length ? `All ${plural(inv.fonts.length, 'font')} are embedded.` : 'The document uses no fonts.')
    : c('fonts', 'Fonts are embedded', needsEmbedding ? STATUS.fail : STATUS.warn,
      `${plural(missing.length, 'font')} not embedded: ${missing.map((f) => f.name).slice(0, 6).join(', ')}${missing.length > 6 ? '…' : ''}. Other machines will substitute them.`,
      { items: missing.map((f) => `${f.name} (${f.subtype}) — pages ${pageList(f.pages)}`) }));

  // image resolution
  const minPpi = press ? 300 : profile === 'office' ? 150 : archive ? 0 : 0;
  const hardFloor = press ? 150 : profile === 'office' ? 96 : 0;
  const photos = inv.images.filter((im) => im.colour !== 'Mask' && Number.isFinite(im.ppi));
  if (minPpi) {
    const low = photos.filter((im) => im.ppi < minPpi);
    const veryLow = photos.filter((im) => im.ppi < hardFloor);
    checks.push(low.length === 0
      ? c('resolution', `Images are at least ${minPpi} ppi`, STATUS.pass, photos.length ? `All ${plural(photos.length, 'image')} are sharp enough.` : 'No images.')
      : c('resolution', `Images are at least ${minPpi} ppi`, veryLow.length ? STATUS.fail : STATUS.warn,
        `${plural(low.length, 'image')} below ${minPpi} ppi (lowest ${Math.min(...low.map((i) => i.ppi))} ppi) will print soft.`,
        { items: low.map((im) => `Page ${im.page}: ${im.pixels.join('×')} px placed at ${im.placed.join('×')} pt → ${im.ppi} ppi`) }));
  }
  if (profile === 'screen') {
    const big = photos.filter((im) => im.ppi > 200);
    checks.push(big.length === 0
      ? c('oversized', 'Images are not larger than needed', STATUS.pass, 'No image is far above screen resolution.')
      : c('oversized', 'Images are not larger than needed', STATUS.warn,
        `${plural(big.length, 'image')} above 200 ppi — Compress would shrink the file without visible loss.`,
        { items: big.map((im) => `Page ${im.page}: ${im.ppi} ppi`) }));
  }

  // colour
  if (press) {
    const rgbImages = photos.filter((im) => isRgb(im.colour));
    checks.push(rgbImages.length === 0
      ? c('colour', 'Images are CMYK or greyscale', STATUS.pass, 'No RGB images found.')
      : c('colour', 'Images are CMYK or greyscale', STATUS.warn,
        `${plural(rgbImages.length, 'image')} are RGB; the printer will convert them, and colours may shift.`,
        { items: rgbImages.map((im) => `Page ${im.page}: ${im.colour}`) }));
  }
  if (archive) {
    const deviceDependent = inv.colourSpaces.some((cs) => /^Device(RGB|CMYK)/.test(cs));
    const hasIntent = inv.outputIntents.some((o) => o.subtype === 'GTS_PDFA1');
    checks.push(hasIntent
      ? c('outputIntent', 'An output intent defines the colours', STATUS.pass, `Output intent: ${inv.outputIntents[0].identifier || 'present'}.`)
      : c('outputIntent', 'An output intent defines the colours', deviceDependent || inv.images.length || inv.fonts.length ? STATUS.fail : STATUS.warn,
        'There is no PDF/A output intent, so device colours have no defined meaning.', { fix: 'pdfa' }));
  }

  // transparency
  if (press || profile === 'office') {
    checks.push(inv.transparency.length === 0
      ? c('transparency', 'No live transparency', STATUS.pass, 'Nothing needs flattening.')
      : c('transparency', 'No live transparency', press ? STATUS.warn : STATUS.info,
        `Transparency on ${plural(new Set(inv.transparency.map((t) => t.page)).size, 'page')} — older RIPs may render it wrongly.`,
        { items: inv.transparency.map((t) => `Page ${t.page}: ${t.reasons.join(', ')}`) }));
  }

  // scripts
  const js = inv.javascript;
  const jsCount = (js.documentLevel ? 1 : 0) + (js.openAction ? 1 : 0) + (js.catalogActions ? 1 : 0) + js.annotations;
  checks.push(jsCount === 0
    ? c('javascript', 'No JavaScript', STATUS.pass, 'The document runs no scripts.')
    : c('javascript', 'No JavaScript', archive || press ? STATUS.fail : STATUS.warn,
      `The document contains ${plural(jsCount, 'script')} (${[js.documentLevel && 'document-level', js.openAction && 'on open', js.catalogActions && 'document actions', js.annotations && `${js.annotations} on links or fields`].filter(Boolean).join(', ')}).`,
      { fix: archive ? 'pdfa' : null }));

  // encryption
  checks.push(!inv.encrypted
    ? c('encryption', 'Not encrypted', STATUS.pass, 'Anyone can open and process the file.')
    : c('encryption', 'Not encrypted', archive ? STATUS.fail : STATUS.warn,
      archive ? 'PDF/A forbids encryption. Unlock the document first.' : 'Encryption may stop a print workflow from processing the file.'));

  // attachments
  if (archive || press) {
    checks.push(inv.attachments === 0
      ? c('attachments', 'No embedded files', STATUS.pass, 'Nothing is attached.')
      : c('attachments', 'No embedded files', archive ? STATUS.warn : STATUS.info,
        archive ? `${plural(inv.attachments, 'attachment')} — PDF/A-2 only permits PDF/A attachments; PDF/A-3 permits any, with a declared relationship.`
          : `${plural(inv.attachments, 'attachment')} will be ignored by the printer.`));
  }

  // annotations
  if (archive) {
    const a = inv.annotations;
    checks.push(a.withoutAppearance === 0 && a.hidden === 0
      ? c('annotations', 'Comments render the same everywhere', STATUS.pass, a.count ? `${plural(a.count, 'annotation')}, all with appearances.` : 'No annotations.')
      : c('annotations', 'Comments render the same everywhere', STATUS.fail,
        [a.withoutAppearance && `${plural(a.withoutAppearance, 'annotation')} have no appearance stream`, a.hidden && `${a.hidden} are hidden`].filter(Boolean).join('; ') + '.'));
  } else if (press && inv.annotations.count) {
    checks.push(c('annotations', 'Comments will not print', STATUS.info, `${plural(inv.annotations.count, 'annotation')} — flatten them if they should appear on paper.`));
  }

  // page geometry
  if (press) {
    checks.push(inv.pagesWithTrim === inv.pages
      ? c('trim', 'Pages declare a trim box', STATUS.pass, 'Every page has a TrimBox.')
      : c('trim', 'Pages declare a trim box', STATUS.warn, `${plural(inv.pages - inv.pagesWithTrim, 'page')} have no TrimBox; the printer will assume the media size.`));
  }
  if (inv.pageSizes.length > 1) {
    checks.push(c('pageSizes', 'Pages are one size', press ? STATUS.warn : STATUS.info,
      `${inv.pageSizes.length} different page sizes.`, { items: inv.pageSizes.map((s) => `${s.size} pt — pages ${pageList(s.pages)}`) }));
  } else {
    checks.push(c('pageSizes', 'Pages are one size', STATUS.pass, inv.pageSizes[0] ? `All pages are ${inv.pageSizes[0].size} pt.` : 'No pages.'));
  }

  // archive-only structure
  if (archive) {
    checks.push(inv.xmp.pdfaPart
      ? c('pdfaId', 'Identifies itself as PDF/A', STATUS.pass, `Declares PDF/A-${inv.xmp.pdfaPart}${(inv.xmp.pdfaConformance || '').toLowerCase()}.`)
      : c('pdfaId', 'Identifies itself as PDF/A', STATUS.fail, 'The XMP metadata carries no PDF/A identification.', { fix: 'pdfa' }));
    checks.push(!inv.xmp.filtered
      ? c('xmpFilter', 'Metadata is readable without decoding', STATUS.pass, inv.xmp.present ? 'The XMP stream is unfiltered.' : 'No XMP yet.')
      : c('xmpFilter', 'Metadata is readable without decoding', STATUS.fail, 'The XMP metadata stream is compressed; PDF/A requires it in the clear.', { fix: 'pdfa' }));
    checks.push(inv.hasId
      ? c('fileId', 'Has a file identifier', STATUS.pass, 'The trailer carries an /ID.')
      : c('fileId', 'Has a file identifier', STATUS.fail, 'The trailer has no /ID.', { fix: 'pdfa' }));
    checks.push(!inv.lzw
      ? c('lzw', 'No LZW compression', STATUS.pass, 'No forbidden filters.')
      : c('lzw', 'No LZW compression', STATUS.fail, 'LZW-compressed images are forbidden in PDF/A.'));
  }

  const judged = checks.filter((x) => x.status !== STATUS.info);
  return {
    profile,
    checks,
    passed: judged.filter((x) => x.status === STATUS.pass).length,
    failed: judged.filter((x) => x.status === STATUS.fail).length,
    warnings: judged.filter((x) => x.status === STATUS.warn).length,
    total: judged.length,
  };
}

/** Inventory and judge in one call. */
export async function preflight(bytes, profile = 'print') {
  const inv = await inventory(bytes);
  return { inventory: inv, ...judge(inv, profile) };
}
