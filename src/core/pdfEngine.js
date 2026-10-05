// pdf.js wrapper: document loading, rendering, text extraction, structure.
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { checkpoint, abortable } from './tasks.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export const CSS_UNITS = 96 / 72; // 100% zoom == 96 dpi like every desktop viewer
export { pdfjsLib };

const assetBase = new URL('./pdfjs/', document.baseURI).toString();

export class PasswordRequired extends Error {
  constructor(wrong) { super(wrong ? 'Incorrect password' : 'This document is password protected'); this.name = 'PasswordRequired'; this.wrong = wrong; }
}

/** Load a document from bytes. Throws PasswordRequired when locked. */
export async function loadDocument(bytes, password) {
  const data = new Uint8Array(bytes); // pdf.js transfers the buffer to the worker; keep ours intact
  const task = pdfjsLib.getDocument({
    data, password,
    cMapUrl: assetBase + 'cmaps/', cMapPacked: true,
    standardFontDataUrl: assetBase + 'standard_fonts/',
    wasmUrl: assetBase + 'wasm/',
    isEvalSupported: false,
  });
  try {
    const pdf = await task.promise;
    // pdf.js 6 moved document destruction to the loading task. Keep the
    // application's document lifetime contract stable across engine versions.
    if (typeof pdf.destroy !== 'function') Object.defineProperty(pdf, 'destroy', { value: () => task.destroy() });
    return pdf;
  } catch (e) {
    await task.destroy().catch(() => {});
    if (e?.name === 'PasswordException') throw new PasswordRequired(e.code === 2 /* INCORRECT_PASSWORD */);
    throw e;
  }
}

export function getViewport(page, zoom, rotation = 0) {
  return page.getViewport({ scale: zoom * CSS_UNITS, rotation: (page.rotate + rotation) % 360 });
}

export async function renderPageToCanvas(page, { scale = 1, canvas, rotation, annotations = true, optionalContentConfigPromise, background, signal } = {}) {
  checkpoint(signal);
  const viewport = page.getViewport({ scale, rotation: rotation ?? page.rotate });
  const c = canvas || document.createElement('canvas');
  c.width = Math.max(1, Math.floor(viewport.width));
  c.height = Math.max(1, Math.floor(viewport.height));
  const ctx = c.getContext('2d', { alpha: false });
  const task = page.render({
    canvasContext: ctx, viewport,
    annotationMode: annotations ? pdfjsLib.AnnotationMode.ENABLE : pdfjsLib.AnnotationMode.DISABLE,
    optionalContentConfigPromise, background,
  });
  try { await abortable(task.promise, signal, () => task.cancel()); }
  catch (error) { c.width = c.height = 0; throw error; }
  return { canvas: c, viewport };
}

/** Render a page at a DPI to a JPEG/PNG byte array. */
export async function rasterizePage(pdf, pageNumber, { dpi = 150, mime = 'image/png', quality = 0.9, maxPixels, signal } = {}) {
  checkpoint(signal);
  const page = await pdf.getPage(pageNumber);
  let scale = dpi / 72;
  const base = page.getViewport({ scale: 1 });
  if (maxPixels) {
    const px = base.width * base.height * scale * scale;
    if (px > maxPixels) scale *= Math.sqrt(maxPixels / px);
  }
  const { canvas, viewport } = await renderPageToCanvas(page, { scale, signal });
  try {
    const blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Encoding failed'))), mime, quality));
    checkpoint(signal);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    checkpoint(signal);
    return { bytes, width: viewport.width, height: viewport.height, pointsWidth: base.width, pointsHeight: base.height, canvas: null };
  } finally { canvas.width = canvas.height = 0; }
}

export async function renderThumbnail(pdf, pageNumber, width = 140) {
  const page = await pdf.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const { canvas } = await renderPageToCanvas(page, { scale: width / base.width });
  const url = canvas.toDataURL('image/jpeg', 0.8);
  canvas.width = canvas.height = 0;
  return url;
}

// ── Text ────────────────────────────────────────────────────────────────────
/** Group text items into lines using their y position. Returns array of lines (strings). */
export async function pageLines(page) {
  const content = await page.getTextContent();
  const items = content.items.filter((it) => it.str !== undefined);
  const lines = [];
  let current = null;
  for (const it of items) {
    const y = it.transform[5], x = it.transform[4];
    const h = Math.abs(it.transform[3]) || it.height || 10;
    if (!current || Math.abs(current.y - y) > h * 0.5) {
      current = { y, x, h, parts: [], lastX: x, lastW: 0 };
      lines.push(current);
    }
    const gap = x - (current.lastX + current.lastW);
    if (current.parts.length && gap > h * 0.25 && !current.parts.at(-1).endsWith(' ') && !it.str.startsWith(' ')) current.parts.push(' ');
    current.parts.push(it.str);
    current.lastX = x; current.lastW = it.width;
    if (it.hasEOL) current.eol = true;
  }
  // sort by y descending (top of page first), then x
  lines.sort((a, b) => (Math.abs(b.y - a.y) > 2 ? b.y - a.y : a.x - b.x));
  // width/height let callers map a position inside the line back to page space
  return lines.map((l) => ({
    text: l.parts.join('').replace(/\s+$/g, ''),
    y: l.y, x: l.x, size: l.h,
    width: Math.max(0, l.lastX + l.lastW - l.x), height: l.h,
  }));
}

export async function pageText(page) {
  const lines = await pageLines(page);
  return lines.map((l) => l.text).join('\n');
}

export async function documentText(pdf, { onProgress, maxChars } = {}) {
  const out = [];
  let total = 0;
  for (let i = 1; i <= pdf.numPages; i++) {
    const t = await pageText(await pdf.getPage(i));
    out.push(t);
    total += t.length;
    onProgress?.(i, pdf.numPages);
    if (maxChars && total > maxChars) break;
  }
  return out;
}

/** Search all pages. Returns [{page, index (item), text snippet, count}] */
export async function searchDocument(pdf, query, { caseSensitive = false, wholeWord = false } = {}) {
  const results = [];
  if (!query) return results;
  const flags = caseSensitive ? 'g' : 'gi';
  const esc = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(wholeWord ? `\\b${esc}\\b` : esc, flags);
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const items = content.items;
    // concatenate with item boundaries so we can map match → item
    let text = '';
    const bounds = [];
    for (let i = 0; i < items.length; i++) {
      bounds.push(text.length);
      text += items[i].str + (items[i].hasEOL ? '\n' : '');
    }
    let m;
    while ((m = re.exec(text))) {
      const start = m.index;
      let itemIndex = bounds.findIndex((b, i) => start >= b && (i === bounds.length - 1 || start < bounds[i + 1]));
      if (itemIndex < 0) itemIndex = 0;
      const it = items[itemIndex];
      const snippetStart = Math.max(0, start - 40);
      results.push({
        page: p, itemIndex, offset: start - bounds[itemIndex], length: m[0].length,
        snippet: text.slice(snippetStart, start + m[0].length + 40).replace(/\s+/g, ' ').trim(),
        matchStart: Math.min(40, start - snippetStart), matchLength: m[0].length,
        rect: it ? itemRect(it, page) : null,
      });
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  return results;
}

function itemRect(it, page) {
  const [a, b, c, d, e, f] = it.transform;
  const h = Math.hypot(c, d) || it.height;
  return [e, f, e + it.width, f + h];
}

// ── Structure ───────────────────────────────────────────────────────────────
export async function getOutline(pdf) {
  const outline = await pdf.getOutline();
  if (!outline) return [];
  const resolve = async (items, depth = 0) => {
    const out = [];
    for (const it of items) {
      let pageIndex = null;
      try {
        let dest = it.dest;
        if (typeof dest === 'string') dest = await pdf.getDestination(dest);
        if (Array.isArray(dest) && dest[0]) pageIndex = typeof dest[0] === 'object' ? await pdf.getPageIndex(dest[0]) : dest[0];
      } catch {}
      out.push({ title: it.title, page: pageIndex != null ? pageIndex + 1 : null, url: it.url || null, depth, items: it.items?.length ? await resolve(it.items, depth + 1) : [] });
    }
    return out;
  };
  return resolve(outline);
}

export async function getAttachments(pdf) {
  const att = await pdf.getAttachments();
  if (!att) return [];
  return Object.entries(att).map(([key, v]) => ({ key, name: v.filename || key, bytes: v.content, size: v.content?.length || 0, description: v.description || '' }));
}

export async function getLayers(pdf) {
  const cfg = await pdf.getOptionalContentConfig();
  if (!cfg) return { config: null, groups: [] };
  const order = cfg.getOrder() || [];
  const groups = [];
  const walk = (list) => {
    for (const entry of list) {
      if (typeof entry === 'string') { const g = cfg.getGroup(entry); if (g) groups.push({ id: entry, name: g.name || entry, visible: g.visible !== false }); }
      else if (entry && entry.order) walk(entry.order);
    }
  };
  walk(order);
  return { config: cfg, groups };
}

export async function getAnnotationsList(pdf) {
  const out = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const annots = await page.getAnnotations();
    for (const a of annots) {
      if (['Link', 'Widget', 'Popup'].includes(a.subtype)) continue;
      out.push({
        id: a.id, page: p, subtype: a.subtype, rect: a.rect,
        contents: a.contentsObj?.str || a.contents || '', author: a.titleObj?.str || a.title || '',
        modified: a.modificationDate || null, color: a.color ? `#${[...a.color].map((c) => c.toString(16).padStart(2, '0')).join('')}` : null,
        existing: true,
      });
    }
  }
  return out;
}

export async function getFormFieldsPdfjs(pdf) {
  const fields = await pdf.getFieldObjects();
  return fields || {};
}

export async function getInfo(pdf) {
  const { info, metadata } = await pdf.getMetadata().catch(() => ({ info: {}, metadata: null }));
  const page1 = await pdf.getPage(1);
  const vp = page1.getViewport({ scale: 1 });
  return {
    title: info?.Title || '', author: info?.Author || '', subject: info?.Subject || '', keywords: info?.Keywords || '',
    creator: info?.Creator || '', producer: info?.Producer || '', created: info?.CreationDate || '', modified: info?.ModDate || '',
    version: info?.PDFFormatVersion || '', linearized: !!info?.IsLinearized, acroForm: !!info?.IsAcroFormPresent, xfa: !!info?.IsXFAPresent,
    tagged: !!metadata?.get?.('pdf:Tagged') || false, pageSize: { width: vp.width, height: vp.height }, pages: pdf.numPages,
    xmp: metadata ? metadata.getAll?.() : null,
  };
}

/** Parse a PDF date string like D:20240131120000+01'00' */
export function parsePdfDate(s) {
  if (!s) return null;
  const m = String(s).match(/D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/);
  if (!m) { const d = new Date(s); return isNaN(d) ? null : d; }
  return new Date(+m[1], (+m[2] || 1) - 1, +m[3] || 1, +m[4] || 0, +m[5] || 0, +m[6] || 0);
}

/** Extract embedded images of a page using the decoded bitmaps pdf.js produced. */
export async function extractPageImages(page) {
  const ops = await page.getOperatorList();
  const names = new Set();
  for (let i = 0; i < ops.fnArray.length; i++) {
    if (ops.fnArray[i] === pdfjsLib.OPS.paintImageXObject || ops.fnArray[i] === pdfjsLib.OPS.paintImageXObjectRepeat) names.add(ops.argsArray[i][0]);
  }
  const images = [];
  for (const name of names) {
    let obj = null;
    try {
      obj = await new Promise((resolve) => {
        try { page.objs.get(name, resolve); } catch { resolve(null); }
      });
    } catch { obj = null; }
    if (!obj) continue;
    const canvas = document.createElement('canvas');
    if (obj.bitmap) {
      canvas.width = obj.bitmap.width; canvas.height = obj.bitmap.height;
      canvas.getContext('2d').drawImage(obj.bitmap, 0, 0);
    } else if (obj.data && obj.width && obj.height) {
      canvas.width = obj.width; canvas.height = obj.height;
      const ctx = canvas.getContext('2d');
      const img = ctx.createImageData(obj.width, obj.height);
      const src = obj.data;
      const n = obj.width * obj.height;
      if (src.length === n * 4) img.data.set(src);
      else if (src.length === n * 3) { for (let i = 0, j = 0; i < n; i++, j += 3) { img.data[i * 4] = src[j]; img.data[i * 4 + 1] = src[j + 1]; img.data[i * 4 + 2] = src[j + 2]; img.data[i * 4 + 3] = 255; } }
      else if (src.length === n) { for (let i = 0; i < n; i++) { img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = src[i]; img.data[i * 4 + 3] = 255; } }
      else continue;
      ctx.putImageData(img, 0, 0);
    } else continue;
    images.push({ name, width: canvas.width, height: canvas.height, canvas });
  }
  return images;
}
