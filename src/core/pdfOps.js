// pdf-lib based document operations. Every function takes bytes and returns
// new bytes so the store can keep an undo stack of immutable snapshots.
import {
  PDFDocument, PDFName, PDFArray, PDFDict, PDFNumber, PDFString, PDFHexString, PDFRef, PDFStream, PDFRawStream,
  StandardFonts, degrees, rgb, AFRelationship, PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown, PDFOptionList, PDFButton, PDFSignature,
} from 'pdf-lib';
import { hexToRgb, PAGE_SIZES } from './util.js';

export async function load(bytes, opts = {}) {
  return PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false, ...opts });
}
export async function save(doc, opts = {}) {
  return doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false, ...opts });
}

const norm = (deg) => ((deg % 360) + 360) % 360;

// ── Pages ───────────────────────────────────────────────────────────────────
export async function rotatePages(bytes, indices, delta) {
  const doc = await load(bytes);
  const pages = doc.getPages();
  for (const i of indices) { const p = pages[i]; if (p) p.setRotation(degrees(norm(p.getRotation().angle + delta))); }
  return save(doc);
}

export async function deletePages(bytes, indices) {
  const doc = await load(bytes);
  const sorted = [...new Set(indices)].sort((a, b) => b - a);
  if (sorted.length >= doc.getPageCount()) throw new Error('A document must keep at least one page.');
  for (const i of sorted) doc.removePage(i);
  return save(doc);
}

export async function insertBlankPage(bytes, index, size) {
  const doc = await load(bytes);
  const pages = doc.getPages();
  const ref = pages[Math.max(0, Math.min(index - 1, pages.length - 1))] || pages[0];
  const [w, h] = size || (ref ? [ref.getWidth(), ref.getHeight()] : PAGE_SIZES.A4);
  doc.insertPage(Math.max(0, Math.min(index, pages.length)), [w, h]);
  return save(doc);
}

export async function duplicatePage(bytes, index) {
  const doc = await load(bytes);
  const [copy] = await doc.copyPages(doc, [index]);
  doc.insertPage(index + 1, copy);
  return save(doc);
}

export async function reorderPages(bytes, order /* array of old indices in new order */) {
  const src = await load(bytes);
  const out = await PDFDocument.create();
  const copied = await out.copyPages(src, order);
  for (const p of copied) out.addPage(p);
  copyDocumentLevel(src, out);
  return save(out);
}

export async function movePage(bytes, from, to) {
  const doc = await load(bytes);
  const n = doc.getPageCount();
  if (from === to || from < 0 || to < 0 || from >= n || to >= n) return bytes;
  const order = [...Array(n).keys()];
  order.splice(from, 1); order.splice(to, 0, from);
  return reorderPages(bytes, order);
}

export async function extractPages(bytes, indices) {
  const src = await load(bytes);
  const out = await PDFDocument.create();
  const copied = await out.copyPages(src, indices);
  for (const p of copied) out.addPage(p);
  copyDocumentLevel(src, out);
  return save(out);
}

export async function mergeDocuments(list /* [{bytes}] */) {
  const out = await PDFDocument.create();
  for (const item of list) {
    const src = await load(item.bytes);
    const pages = await out.copyPages(src, src.getPageIndices());
    for (const p of pages) out.addPage(p);
  }
  return save(out);
}

/** Split into chunks: mode 'each' | 'every' (n pages) | 'ranges' ([[a,b]...] 1-based inclusive) */
export async function splitDocument(bytes, { mode = 'each', every = 1, ranges = [] } = {}) {
  const src = await load(bytes);
  const n = src.getPageCount();
  let groups = [];
  if (mode === 'each') groups = [...Array(n).keys()].map((i) => [i]);
  else if (mode === 'every') { for (let i = 0; i < n; i += every) groups.push([...Array(Math.min(every, n - i)).keys()].map((k) => i + k)); }
  else groups = ranges.map(([a, b]) => { const idx = []; for (let i = Math.max(1, a); i <= Math.min(n, b); i++) idx.push(i - 1); return idx; }).filter((g) => g.length);
  const outputs = [];
  for (const g of groups) {
    const out = await PDFDocument.create();
    const pages = await out.copyPages(src, g);
    for (const p of pages) out.addPage(p);
    outputs.push({ bytes: await save(out), pages: g.map((i) => i + 1) });
  }
  return outputs;
}

export async function cropPage(bytes, index, box /* {x,y,width,height} in PDF units */, all = false) {
  const doc = await load(bytes);
  const pages = doc.getPages();
  const targets = all ? pages : [pages[index]];
  for (const p of targets) {
    if (!p) continue;
    p.setCropBox(box.x, box.y, box.width, box.height);
    p.node.set(PDFName.of('TrimBox'), doc.context.obj([box.x, box.y, box.x + box.width, box.y + box.height]));
  }
  return save(doc);
}

export async function resetCrop(bytes, index) {
  const doc = await load(bytes);
  const p = doc.getPages()[index];
  if (p) { p.node.delete(PDFName.of('CropBox')); p.node.delete(PDFName.of('TrimBox')); }
  return save(doc);
}

// ── Layout ──────────────────────────────────────────────────────────────────
export async function nUp(bytes, { cols = 2, rows = 1, spacing = 8, pageSize = 'A4', landscape } = {}) {
  const src = await load(bytes);
  const out = await PDFDocument.create();
  let [W, H] = PAGE_SIZES[pageSize] || PAGE_SIZES.A4;
  if (landscape === undefined ? cols > rows : landscape) [W, H] = [H, W];
  const per = cols * rows;
  const embedded = await out.embedPages(src.getPages());
  const cellW = (W - spacing * (cols + 1)) / cols, cellH = (H - spacing * (rows + 1)) / rows;
  for (let i = 0; i < embedded.length; i += per) {
    const page = out.addPage([W, H]);
    for (let k = 0; k < per && i + k < embedded.length; k++) {
      const e = embedded[i + k];
      const c = k % cols, r = Math.floor(k / cols);
      const s = Math.min(cellW / e.width, cellH / e.height);
      const w = e.width * s, h = e.height * s;
      const x = spacing + c * (cellW + spacing) + (cellW - w) / 2;
      const y = H - spacing - (r + 1) * cellH - r * spacing + (cellH - h) / 2;
      page.drawPage(e, { x, y, xScale: s, yScale: s });
    }
  }
  return save(out);
}

export async function resizePages(bytes, { pageSize = 'A4', landscape = false, mode = 'fit' } = {}) {
  const src = await load(bytes);
  const out = await PDFDocument.create();
  let [W, H] = PAGE_SIZES[pageSize] || PAGE_SIZES.A4;
  if (landscape) [W, H] = [H, W];
  const embedded = await out.embedPages(src.getPages());
  for (const e of embedded) {
    const page = out.addPage([W, H]);
    const s = mode === 'stretch' ? null : Math.min(W / e.width, H / e.height);
    if (s) page.drawPage(e, { x: (W - e.width * s) / 2, y: (H - e.height * s) / 2, xScale: s, yScale: s });
    else page.drawPage(e, { x: 0, y: 0, xScale: W / e.width, yScale: H / e.height });
  }
  return save(out);
}

export async function halvePages(bytes, { horizontal = true } = {}) {
  const src = await load(bytes);
  const out = await PDFDocument.create();
  const n = src.getPageCount();
  for (let i = 0; i < n; i++) {
    const [a, b] = await out.copyPages(src, [i, i]);
    for (const [k, p] of [a, b].entries()) {
      const box = p.getCropBox();
      if (horizontal) p.setCropBox(box.x + (k === 0 ? 0 : box.width / 2), box.y, box.width / 2, box.height);
      else p.setCropBox(box.x, box.y + (k === 0 ? box.height / 2 : 0), box.width, box.height / 2);
      p.setMediaBox(p.getCropBox().x, p.getCropBox().y, p.getCropBox().width, p.getCropBox().height);
      out.addPage(p);
    }
  }
  return save(out);
}

export async function overlay(bytes, overlayBytes, { opacity = 0.5, align = 'center', scale = 1, repeat = true, pages = 'all', under = false } = {}) {
  const doc = await load(bytes);
  const ov = await load(overlayBytes);
  const ovPages = ov.getPages();
  const embedded = await doc.embedPages(ovPages);
  const targets = doc.getPages();
  for (let i = 0; i < targets.length; i++) {
    if (pages !== 'all' && !pages.includes(i + 1)) continue;
    const e = repeat ? embedded[i % embedded.length] : embedded[i];
    if (!e) continue;
    const page = targets[i];
    const w = e.width * scale, h = e.height * scale;
    const pw = page.getWidth(), ph = page.getHeight();
    let x = (pw - w) / 2, y = (ph - h) / 2;
    if (align.includes('left')) x = 0; if (align.includes('right')) x = pw - w;
    if (align.includes('top')) y = ph - h; if (align.includes('bottom')) y = 0;
    const before = contentRefs(page);
    page.drawPage(e, { x, y, xScale: scale, yScale: scale, opacity });
    if (under) {
      const after = contentRefs(page);
      const added = after.filter((r) => !before.includes(r));
      page.node.set(PDFName.of('Contents'), doc.context.obj([...added, ...before]));
    }
  }
  return save(doc);
}

function contentRefs(page) {
  const c = page.node.Contents();
  if (!c) return [];
  return c instanceof PDFArray ? [...c.asArray()] : [page.node.get(PDFName.of('Contents'))];
}

// ── Header / footer / watermark ─────────────────────────────────────────────
function expandTokens(text, page, total, date) {
  return String(text || '').replace(/\{page\}/gi, page).replace(/\{total\}/gi, total).replace(/\{date\}/gi, date)
    .replace(/\{pages\}/gi, total);
}

export async function addHeaderFooter(bytes, { header = '', footer = '', fontSize = 10, margin = 28, color = '#444444', headerAlign = 'center', footerAlign = 'center', pages = 'all', fontName = 'Helvetica' } = {}) {
  const doc = await load(bytes);
  const font = await doc.embedFont(StandardFonts[fontName] || StandardFonts.Helvetica);
  const c = hexToRgb(color);
  const date = new Date().toLocaleDateString();
  const all = doc.getPages();
  all.forEach((page, i) => {
    if (pages !== 'all' && !pages.includes(i + 1)) return;
    const w = page.getWidth(), h = page.getHeight();
    const put = (text, align, y) => {
      if (!text) return;
      const t = expandTokens(text, i + 1, all.length, date);
      const tw = font.widthOfTextAtSize(t, fontSize);
      const x = align === 'left' ? margin : align === 'right' ? w - margin - tw : (w - tw) / 2;
      page.drawText(t, { x, y, size: fontSize, font, color: rgb(c.r, c.g, c.b) });
    };
    put(header, headerAlign, h - margin);
    put(footer, footerAlign, margin - fontSize / 2);
  });
  return save(doc);
}

export async function addWatermark(bytes, { text = 'CONFIDENTIAL', fontSize = 60, opacity = 0.2, color = '#ff0000', angle = 45, pages = 'all' } = {}) {
  const doc = await load(bytes);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const c = hexToRgb(color);
  doc.getPages().forEach((page, i) => {
    if (pages !== 'all' && !pages.includes(i + 1)) return;
    const w = page.getWidth(), h = page.getHeight();
    const tw = font.widthOfTextAtSize(text, fontSize);
    const rad = (angle * Math.PI) / 180;
    // centre the rotated baseline
    const cx = w / 2, cy = h / 2;
    const x = cx - (tw / 2) * Math.cos(rad) + (fontSize / 2) * Math.sin(rad);
    const y = cy - (tw / 2) * Math.sin(rad) - (fontSize / 2) * Math.cos(rad);
    page.drawText(text, { x, y, size: fontSize, font, color: rgb(c.r, c.g, c.b), opacity, rotate: degrees(angle) });
  });
  return save(doc);
}

// ── Metadata ────────────────────────────────────────────────────────────────
export async function setMetadata(bytes, meta) {
  const doc = await load(bytes, { updateMetadata: false });
  if (meta.title !== undefined) doc.setTitle(meta.title || '');
  if (meta.author !== undefined) doc.setAuthor(meta.author || '');
  if (meta.subject !== undefined) doc.setSubject(meta.subject || '');
  if (meta.keywords !== undefined) doc.setKeywords(meta.keywords ? String(meta.keywords).split(/[,;]\s*/).filter(Boolean) : []);
  if (meta.creator !== undefined) doc.setCreator(meta.creator || '');
  if (meta.producer !== undefined) doc.setProducer(meta.producer || '');
  doc.setModificationDate(new Date());
  return save(doc);
}

export async function stripMetadata(bytes) {
  const doc = await load(bytes, { updateMetadata: false });
  const infoRef = doc.context.trailerInfo.Info;
  if (infoRef) {
    const info = doc.context.lookup(infoRef);
    if (info instanceof PDFDict) for (const k of ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer', 'CreationDate', 'ModDate']) info.delete(PDFName.of(k));
  }
  doc.catalog.delete(PDFName.of('Metadata'));
  return save(doc);
}

// ── Attachments ─────────────────────────────────────────────────────────────
export async function addAttachment(bytes, fileBytes, name, { mimeType = 'application/octet-stream', description = '', relationship } = {}) {
  const doc = await load(bytes);
  await doc.attach(fileBytes, name, { mimeType, description, creationDate: new Date(), modificationDate: new Date(), afRelationship: relationship ? AFRelationship[relationship] : undefined });
  return save(doc);
}

export async function removeAttachment(bytes, name) {
  const doc = await load(bytes);
  const names = doc.catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
  const ef = names?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict);
  const arr = ef?.lookupMaybe(PDFName.of('Names'), PDFArray);
  if (!arr) return bytes;
  const kept = [];
  const items = arr.asArray();
  for (let i = 0; i + 1 < items.length; i += 2) {
    const key = doc.context.lookup(items[i]);
    const keyStr = key?.decodeText ? key.decodeText() : key?.asString?.() ?? String(key);
    if (keyStr !== name) kept.push(items[i], items[i + 1]);
  }
  ef.set(PDFName.of('Names'), doc.context.obj(kept));
  return save(doc);
}

// ── Outline (bookmarks / table of contents) ─────────────────────────────────
/** items: [{title, page (1-based), items: [...]}] — replaces the whole outline */
export async function setOutline(bytes, items) {
  const doc = await load(bytes);
  const pages = doc.getPages();
  const ctx = doc.context;
  const outlinesRef = ctx.nextRef();
  const build = (list, parentRef) => {
    const refs = list.map(() => ctx.nextRef());
    list.forEach((it, i) => {
      const dict = ctx.obj({ Title: PDFHexString.fromText(it.title || 'Untitled'), Parent: parentRef });
      const pg = pages[Math.max(0, Math.min(pages.length - 1, (it.page || 1) - 1))];
      if (pg) dict.set(PDFName.of('Dest'), ctx.obj([pg.ref, PDFName.of('XYZ'), null, pg.getHeight(), null]));
      if (i > 0) dict.set(PDFName.of('Prev'), refs[i - 1]);
      if (i < refs.length - 1) dict.set(PDFName.of('Next'), refs[i + 1]);
      if (it.items?.length) {
        const kids = build(it.items, refs[i]);
        dict.set(PDFName.of('First'), kids.first); dict.set(PDFName.of('Last'), kids.last); dict.set(PDFName.of('Count'), PDFNumber.of(kids.count));
      }
      ctx.assign(refs[i], dict);
    });
    return { first: refs[0], last: refs.at(-1), count: list.length };
  };
  if (!items.length) { doc.catalog.delete(PDFName.of('Outlines')); return save(doc); }
  const root = build(items, outlinesRef);
  ctx.assign(outlinesRef, ctx.obj({ Type: 'Outlines', First: root.first, Last: root.last, Count: root.count }));
  doc.catalog.set(PDFName.of('Outlines'), outlinesRef);
  doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  return save(doc);
}

// ── Forms ───────────────────────────────────────────────────────────────────
export async function listFormFields(bytes) {
  const doc = await load(bytes);
  let form;
  try { form = doc.getForm(); } catch { return []; }
  const out = [];
  for (const f of form.getFields()) {
    const name = f.getName();
    const base = { name, readOnly: f.isReadOnly?.() || false };
    if (f instanceof PDFTextField) out.push({ ...base, type: 'text', value: f.getText() || '', multiline: f.isMultiline?.() || false });
    else if (f instanceof PDFCheckBox) out.push({ ...base, type: 'checkbox', value: f.isChecked() });
    else if (f instanceof PDFRadioGroup) out.push({ ...base, type: 'radio', value: f.getSelected() || '', options: f.getOptions() });
    else if (f instanceof PDFDropdown) out.push({ ...base, type: 'dropdown', value: f.getSelected()[0] || '', options: f.getOptions(), editable: f.isEditable?.() || false });
    else if (f instanceof PDFOptionList) out.push({ ...base, type: 'list', value: f.getSelected(), options: f.getOptions(), multi: f.isMultiselect?.() || false });
    else if (f instanceof PDFSignature) out.push({ ...base, type: 'signature' });
    else if (f instanceof PDFButton) out.push({ ...base, type: 'button' });
  }
  return out;
}

export async function setFormFields(bytes, values /* {name: value} */, { flatten = false } = {}) {
  const doc = await load(bytes);
  const form = doc.getForm();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const [name, value] of Object.entries(values)) {
    let f;
    try { f = form.getField(name); } catch { continue; }
    try {
      if (f instanceof PDFTextField) f.setText(value == null ? '' : String(value));
      else if (f instanceof PDFCheckBox) value ? f.check() : f.uncheck();
      else if (f instanceof PDFRadioGroup) { if (value) f.select(String(value)); }
      else if (f instanceof PDFDropdown) { if (value) f.select(String(value)); else f.clear?.(); }
      else if (f instanceof PDFOptionList) { f.select(Array.isArray(value) ? value : [value].filter(Boolean)); }
    } catch (e) { console.warn('field', name, e.message); }
  }
  try { form.updateFieldAppearances(font); } catch {}
  if (flatten) form.flatten();
  return save(doc, { updateFieldAppearances: true });
}

export async function flattenForms(bytes) {
  const doc = await load(bytes);
  try { const form = doc.getForm(); form.flatten(); } catch {}
  return save(doc);
}

// ── Images → PDF ────────────────────────────────────────────────────────────
/** images: [{bytes, type:'png'|'jpg', width, height}] */
export async function imagesToPdf(images, { pageSize = 'fit', margin = 0, landscape = false, fit = 'contain' } = {}) {
  const doc = await PDFDocument.create();
  for (const im of images) {
    const img = im.type === 'png' ? await doc.embedPng(im.bytes) : await doc.embedJpg(im.bytes);
    let w = img.width, h = img.height;
    if (im.dpi) {
      // a scan: the page is the size of what was scanned
      const page = doc.addPage([(w * 72) / im.dpi, (h * 72) / im.dpi]);
      page.drawImage(img, { x: 0, y: 0, width: (w * 72) / im.dpi, height: (h * 72) / im.dpi });
      continue;
    }
    if (pageSize === 'fit') {
      // 96 dpi → points, capped so very large photos don't produce 40-inch pages
      let pw = (w * 72) / 96, ph = (h * 72) / 96;
      const cap = 1400;
      const s = Math.min(1, cap / Math.max(pw, ph));
      pw *= s; ph *= s;
      const page = doc.addPage([pw + margin * 2, ph + margin * 2]);
      page.drawImage(img, { x: margin, y: margin, width: pw, height: ph });
    } else {
      let [pw, ph] = PAGE_SIZES[pageSize] || PAGE_SIZES.A4;
      const auto = landscape === 'auto' ? w > h : landscape;
      if (auto) [pw, ph] = [ph, pw];
      const page = doc.addPage([pw, ph]);
      const aw = pw - margin * 2, ah = ph - margin * 2;
      const s = fit === 'cover' ? Math.max(aw / w, ah / h) : Math.min(aw / w, ah / h);
      const dw = w * s, dh = h * s;
      page.drawImage(img, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
    }
  }
  return save(doc);
}

/** Replace pages with rasterised images (used by compression + redaction). pagesData: [{index, bytes, type, pointsWidth, pointsHeight}] */
export async function replacePagesWithImages(bytes, pagesData) {
  const doc = await load(bytes);
  const pages = doc.getPages();
  for (const pd of pagesData) {
    const old = pages[pd.index];
    if (!old) continue;
    const img = pd.type === 'png' ? await doc.embedPng(pd.bytes) : await doc.embedJpg(pd.bytes);
    const w = pd.pointsWidth ?? old.getWidth(), h = pd.pointsHeight ?? old.getHeight();
    const fresh = doc.insertPage(pd.index + 1, [w, h]);
    fresh.drawImage(img, { x: 0, y: 0, width: w, height: h });
    doc.removePage(pd.index);
  }
  return save(doc);
}

/** Build a brand-new PDF where every page is a raster image. */
export async function pdfFromRasterPages(pagesData) {
  const doc = await PDFDocument.create();
  for (const pd of pagesData) {
    const img = pd.type === 'png' ? await doc.embedPng(pd.bytes) : await doc.embedJpg(pd.bytes);
    const page = doc.addPage([pd.pointsWidth, pd.pointsHeight]);
    page.drawImage(img, { x: 0, y: 0, width: pd.pointsWidth, height: pd.pointsHeight });
  }
  return save(doc);
}

/** Add an invisible text layer (OCR) under the page. words: [{text, x0,y0,x1,y1}] in image pixel coords, scale = points per pixel */
export async function addTextLayer(bytes, pageIndex, words, scale, imageHeightPx) {
  const doc = await load(bytes);
  const page = doc.getPages()[pageIndex];
  if (!page) return bytes;
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const w of words) {
    if (!w.text?.trim()) continue;
    const x = w.x0 * scale, y = (imageHeightPx - w.y1) * scale;
    const boxW = (w.x1 - w.x0) * scale, boxH = (w.y1 - w.y0) * scale;
    const size = Math.max(4, boxH * 0.85);
    const tw = font.widthOfTextAtSize(w.text, size) || 1;
    try {
      page.drawText(w.text, { x, y: y + boxH * 0.2, size, font, opacity: 0, color: rgb(0, 0, 0), ...(tw > 0 ? { xScale: boxW / tw } : {}) });
    } catch {}
  }
  return save(doc);
}

// ── Misc ────────────────────────────────────────────────────────────────────
export async function pageCount(bytes) { const d = await load(bytes); return d.getPageCount(); }

export async function pageSizes(bytes) {
  const d = await load(bytes);
  return d.getPages().map((p) => { const b = p.getCropBox(); return { width: b.width, height: b.height, rotation: p.getRotation().angle, x: b.x, y: b.y, media: p.getMediaBox() }; });
}

export async function repairWithPdfLib(bytes) {
  const doc = await load(bytes, { throwOnInvalidObject: false, ignoreEncryption: true });
  return save(doc, { useObjectStreams: false });
}

function copyDocumentLevel(src, out) {
  try {
    const t = src.getTitle?.(); if (t) out.setTitle(t);
    const a = src.getAuthor?.(); if (a) out.setAuthor(a);
    const s = src.getSubject?.(); if (s) out.setSubject(s);
  } catch {}
}

export { PDFDocument, PDFName, PDFArray, PDFDict, PDFNumber, PDFString, PDFHexString, PDFRef, PDFStream, PDFRawStream, StandardFonts, rgb, degrees };
