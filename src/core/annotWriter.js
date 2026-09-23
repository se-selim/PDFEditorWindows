// Writes the in-app annotation model into a PDF as real annotation objects
// with appearance streams, so Acrobat / Edge / Preview all render them.
//
// Model (all coordinates in PDF user space of the page, origin bottom-left):
//   { id, type, page (1-based), rect:[x1,y1,x2,y2], color:'#rrggbb', opacity, width,
//     quads:[[x1,y1,x2,y2,x3,y3,x4,y4]], paths:[[[x,y],...]], text, fontSize,
//     textColor, author, created, imageDataUrl, imageType, contents }
import { PDFName, PDFNumber, PDFArray, PDFDict, PDFHexString, PDFString, PDFRef, PDFStream, StandardFonts } from 'pdf-lib';
import { load, save } from './pdfOps.js';
import { applyFieldSpecs } from './formOps.js';
import { measureDict } from './measure.js';
import { hexToRgb, dataUrlToBytes } from './util.js';

const f = (n) => (Math.round(n * 100) / 100).toString();
const colorOp = (hex, stroke) => { const c = hexToRgb(hex); return `${f(c.r)} ${f(c.g)} ${f(c.b)} ${stroke ? 'RG' : 'rg'}`; };
const colorArr = (hex) => { const c = hexToRgb(hex); return [c.r, c.g, c.b]; };
const pdfDate = (d = new Date()) => `D:${d.toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`;

function makeAP(doc, content, bbox, resources = {}, extra = {}) {
  const dict = { Type: 'XObject', Subtype: 'Form', BBox: bbox, Resources: doc.context.obj(resources), ...extra };
  const stream = doc.context.flateStream(content, dict);
  return doc.context.register(stream);
}

function extGState(doc, { opacity = 1, blend } = {}) {
  const gs = { Type: 'ExtGState', CA: opacity, ca: opacity };
  if (blend) gs.BM = PDFName.of(blend);
  return doc.context.register(doc.context.obj(gs));
}

function escapePdfText(s) { return String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)'); }

function wrapText(font, text, size, maxWidth) {
  const lines = [];
  for (const para of String(text || '').split(/\r?\n/)) {
    const words = para.split(/(\s+)/);
    let line = '';
    for (const w of words) {
      const test = line + w;
      if (font.widthOfTextAtSize(test, size) > maxWidth && line.trim()) { lines.push(line.trimEnd()); line = w.trimStart(); }
      else line = test;
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

export async function writeAnnotations(bytes, annots, { author = '' } = {}) {
  if (!annots?.length) return bytes;
  const doc = await load(bytes);
  const pages = doc.getPages();
  let helv = null, helvBold = null;
  const font = async (bold) => {
    if (bold) return (helvBold ||= await doc.embedFont(StandardFonts.HelveticaBold));
    return (helv ||= await doc.embedFont(StandardFonts.Helvetica));
  };
  // Form fields are AcroForm objects, not annotations — collect them and let
  // formOps build them once the ordinary annotations are in place.
  const fieldSpecs = [];
  for (const a of annots) {
    if (a.type === 'field') { fieldSpecs.push(a); continue; }
    const page = pages[a.page - 1];
    if (!page) continue;
    const ref = await buildAnnotation(doc, page, a, font, author);
    if (ref) page.node.addAnnot(ref);
  }
  if (fieldSpecs.length) await applyFieldSpecs(doc, fieldSpecs);
  return save(doc, { updateFieldAppearances: fieldSpecs.length > 0 });
}

async function buildAnnotation(doc, page, a, getFont, defaultAuthor) {
  const ctx = doc.context;
  const [x1, y1, x2, y2] = normRect(a.rect);
  const w = x2 - x1, h = y2 - y1;
  const opacity = a.opacity ?? 1;
  const color = a.color || '#ffd400';
  const width = a.width ?? 2;
  const base = {
    Type: 'Annot', Rect: [x1, y1, x2, y2], F: 4, P: page.ref,
    T: PDFHexString.fromText(a.author || defaultAuthor || ''),
    M: PDFString.of(pdfDate(a.created ? new Date(a.created) : new Date())),
    CreationDate: PDFString.of(pdfDate(a.created ? new Date(a.created) : new Date())),
    NM: PDFString.of(a.id || String(Math.random()).slice(2)),
  };
  if (a.contents) base.Contents = PDFHexString.fromText(a.contents);
  if (opacity < 1) base.CA = opacity;

  let dict, ap;
  switch (a.type) {
    case 'highlight': case 'underline': case 'strikethrough': {
      const quads = a.quads?.length ? a.quads : [[x1, y2, x2, y2, x1, y1, x2, y1]];
      const gs = extGState(doc, { opacity, blend: a.type === 'highlight' ? 'Multiply' : undefined });
      let content = `/GS gs ${colorOp(color)} ${colorOp(color, true)}\n`;
      for (const q of quads) {
        const qx1 = Math.min(q[0], q[4]), qx2 = Math.max(q[2], q[6]), qy1 = Math.min(q[5], q[7]), qy2 = Math.max(q[1], q[3]);
        const qh = qy2 - qy1;
        if (a.type === 'highlight') content += `${f(qx1)} ${f(qy1)} ${f(qx2 - qx1)} ${f(qh)} re f\n`;
        else if (a.type === 'underline') content += `${f(Math.max(0.8, qh * 0.07))} w ${f(qx1)} ${f(qy1 + qh * 0.08)} m ${f(qx2)} ${f(qy1 + qh * 0.08)} l S\n`;
        else content += `${f(Math.max(0.8, qh * 0.07))} w ${f(qx1)} ${f(qy1 + qh * 0.45)} m ${f(qx2)} ${f(qy1 + qh * 0.45)} l S\n`;
      }
      ap = makeAP(doc, content, [x1, y1, x2, y2], { ExtGState: { GS: gs } });
      dict = { ...base, Subtype: a.type === 'highlight' ? 'Highlight' : a.type === 'underline' ? 'Underline' : 'StrikeOut', C: colorArr(color), QuadPoints: quads.flat() };
      break;
    }
    case 'ink': {
      const gs = extGState(doc, { opacity });
      let content = `/GS gs ${colorOp(color, true)} ${f(width)} w 1 J 1 j\n`;
      const inkList = [];
      for (const path of a.paths || []) {
        if (!path.length) continue;
        content += `${f(path[0][0])} ${f(path[0][1])} m ` + path.slice(1).map(([x, y]) => `${f(x)} ${f(y)} l`).join(' ') + ' S\n';
        inkList.push(path.flat());
      }
      ap = makeAP(doc, content, [x1 - width, y1 - width, x2 + width, y2 + width], { ExtGState: { GS: gs } });
      dict = { ...base, Rect: [x1 - width, y1 - width, x2 + width, y2 + width], Subtype: 'Ink', C: colorArr(color), BS: ctx.obj({ W: width, S: 'S' }), InkList: inkList };
      break;
    }
    case 'rect': case 'circle': {
      const gs = extGState(doc, { opacity });
      const hw = width / 2;
      let content = `/GS gs ${colorOp(color, true)} ${f(width)} w\n`;
      if (a.fill) content += `${colorOp(a.fill)}\n`;
      if (a.type === 'rect') content += `${f(x1 + hw)} ${f(y1 + hw)} ${f(w - width)} ${f(h - width)} re ${a.fill ? 'B' : 'S'}\n`;
      else content += ellipsePath(x1 + hw, y1 + hw, w - width, h - width) + (a.fill ? ' B\n' : ' S\n');
      ap = makeAP(doc, content, [x1, y1, x2, y2], { ExtGState: { GS: gs } });
      dict = { ...base, Subtype: a.type === 'rect' ? 'Square' : 'Circle', C: colorArr(color), BS: ctx.obj({ W: width, S: 'S' }) };
      if (a.fill) dict.IC = colorArr(a.fill);
      break;
    }
    // Measurements are written as the standard dimension annotations, with the
    // /Measure dictionary that tells any reader how page units map to the real
    // world — so Acrobat and PDF-XChange show the same numbers we do.
    case 'measureDistance': case 'measurePerimeter': case 'measureArea': {
      const pts = (a.points || []).filter(Boolean);
      if (pts.length < 2) return null;
      const closed = a.type === 'measureArea';
      const gs = extGState(doc, { opacity });
      const font = await getFont(false);
      const size = 9;
      const label = a.label || '';

      let content = `/GS gs ${colorOp(color, true)} ${colorOp(color)} ${f(width)} w 1 J 1 j\n`;
      content += `${f(pts[0][0])} ${f(pts[0][1])} m ` + pts.slice(1).map(([px, py]) => `${f(px)} ${f(py)} l`).join(' ');
      content += closed ? ' h B\n' : ' S\n';
      for (const [px, py] of pts) content += `${f(px - width)} ${f(py - width)} ${f(width * 2)} ${f(width * 2)} re f\n`;
      if (label) {
        const [ex, ey] = pts.at(-1);
        const tw = font.widthOfTextAtSize(label, size);
        content += `q 0.07 0.07 0.07 rg ${f(ex + 6)} ${f(ey + 2)} ${f(tw + 6)} ${f(size + 5)} re f Q\n`;
        content += `BT /HeBo ${size} Tf 1 1 1 rg ${f(ex + 9)} ${f(ey + 5)} Td (${escapePdfText(label)}) Tj ET\n`;
      }

      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const pad = width * 4 + (label ? 120 : 8);
      const bbox = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
      ap = makeAP(doc, content, bbox, { ExtGState: { GS: gs }, Font: { HeBo: font.ref } });

      const flat = pts.flat();
      dict = {
        ...base, Rect: bbox,
        Subtype: closed ? 'Polygon' : a.type === 'measurePerimeter' ? 'PolyLine' : 'Line',
        IT: PDFName.of(closed ? 'PolygonDimension' : a.type === 'measurePerimeter' ? 'PolyLineDimension' : 'LineDimension'),
        C: colorArr(color), BS: ctx.obj({ W: width, S: 'S' }),
        Contents: PDFHexString.fromText(label),
      };
      if (a.type === 'measureDistance') dict.L = flat.slice(0, 4);
      else dict.Vertices = flat;
      if (a.scale) { try { dict.Measure = ctx.obj(measureDict(a.scale)); } catch { /* keep the annotation without it */ } }
      break;
    }
    case 'line': case 'arrow': {
      const gs = extGState(doc, { opacity });
      const [lx1, ly1, lx2, ly2] = a.line || [x1, y1, x2, y2];
      let content = `/GS gs ${colorOp(color, true)} ${colorOp(color)} ${f(width)} w 1 J 1 j ${f(lx1)} ${f(ly1)} m ${f(lx2)} ${f(ly2)} l S\n`;
      if (a.type === 'arrow') content += arrowHead(lx1, ly1, lx2, ly2, Math.max(8, width * 4));
      const pad = width * 4 + 4;
      const bbox = [Math.min(lx1, lx2) - pad, Math.min(ly1, ly2) - pad, Math.max(lx1, lx2) + pad, Math.max(ly1, ly2) + pad];
      ap = makeAP(doc, content, bbox, { ExtGState: { GS: gs } });
      dict = { ...base, Rect: bbox, Subtype: 'Line', C: colorArr(color), IC: colorArr(color), L: [lx1, ly1, lx2, ly2], BS: ctx.obj({ W: width, S: 'S' }) };
      if (a.type === 'arrow') dict.LE = [PDFName.of('None'), PDFName.of('ClosedArrow')];
      break;
    }
    case 'text': {
      const font = await getFont(false);
      const size = a.fontSize || 12;
      const tc = a.textColor || '#000000';
      const pad = 3;
      const lines = wrapText(font, a.text || '', size, Math.max(10, w - pad * 2));
      let content = `/Tx BMC q ${f(pad)} ${f(pad)} ${f(w - pad * 2)} ${f(h - pad * 2)} re W n BT /Helv ${f(size)} Tf ${colorOp(tc)} ${f(size * 1.2)} TL ${f(pad)} ${f(h - pad - size)} Td\n`;
      for (const line of lines) content += `${font.encodeText(line).toString()} Tj T*\n`;
      content += 'ET Q EMC\n';
      if (a.background) content = `${colorOp(a.background)} 0 0 ${f(w)} ${f(h)} re f\n` + content;
      if (a.border) content = `${colorOp(color, true)} 1 w 0.5 0.5 ${f(w - 1)} ${f(h - 1)} re S\n` + content;
      ap = makeAP(doc, content, [0, 0, w, h], { Font: { Helv: font.ref } }, { Matrix: [1, 0, 0, 1, 0, 0] });
      const c = hexToRgb(tc);
      dict = { ...base, Subtype: 'FreeText', Contents: PDFHexString.fromText(a.text || ''), DA: PDFString.of(`/Helv ${size} Tf ${f(c.r)} ${f(c.g)} ${f(c.b)} rg`), Q: 0, C: a.background ? colorArr(a.background) : undefined };
      if (!a.background) delete dict.C;
      dict.DR = ctx.obj({ Font: ctx.obj({ Helv: font.ref }) });
      break;
    }
    case 'note': {
      // 20×20 comment icon; contents carried in the annotation (viewers show popup)
      const gs = extGState(doc, { opacity });
      const sz = 20;
      const content = `/GS gs ${colorOp(color)} 0.2 0.2 0.2 RG 1 w 1 1 18 14 re B 4 15 m 9 15 l 6.5 19 l h B\n`
        + `0.2 0.2 0.2 RG 1.2 w 4 5 m 15 5 l S 4 8 m 15 8 l S 4 11 m 12 11 l S\n`;
      ap = makeAP(doc, content, [0, 0, sz, sz], { ExtGState: { GS: gs } });
      dict = { ...base, Rect: [x1, y2 - sz, x1 + sz, y2], Subtype: 'Text', Name: 'Comment', Open: false, C: colorArr(color), Contents: PDFHexString.fromText(a.text || a.contents || '') };
      break;
    }
    case 'stamp': {
      const font = await getFont(true);
      const text = a.text || 'DRAFT';
      const size = Math.min(h * 0.55, (w - 16) / Math.max(1, font.widthOfTextAtSize(text, 1)));
      const tw = font.widthOfTextAtSize(text, size);
      const gs = extGState(doc, { opacity });
      const content = `/GS gs ${colorOp(color, true)} ${colorOp(color)} 2.5 w 2 2 ${f(w - 4)} ${f(h - 4)} re S BT /HeBo ${f(size)} Tf ${f((w - tw) / 2)} ${f((h - size * 0.72) / 2)} Td ${font.encodeText(text).toString()} Tj ET\n`;
      ap = makeAP(doc, content, [0, 0, w, h], { Font: { HeBo: font.ref }, ExtGState: { GS: gs } }, { Matrix: rotMatrix(a.rotation || 0, w, h) });
      dict = { ...base, Subtype: 'Stamp', Name: PDFName.of('Draft'), C: colorArr(color), Contents: PDFHexString.fromText(text) };
      break;
    }
    case 'image': case 'signature': {
      if (!a.imageDataUrl) return null;
      const bytesImg = dataUrlToBytes(a.imageDataUrl);
      const img = a.imageDataUrl.startsWith('data:image/jpeg') ? await doc.embedJpg(bytesImg) : await doc.embedPng(bytesImg);
      const gs = extGState(doc, { opacity });
      const content = `/GS gs q ${f(w)} 0 0 ${f(h)} 0 0 cm /Im0 Do Q\n`;
      ap = makeAP(doc, content, [0, 0, w, h], { XObject: { Im0: img.ref }, ExtGState: { GS: gs } });
      dict = { ...base, Subtype: 'Stamp', Name: PDFName.of(a.type === 'signature' ? 'Signature' : 'Image'), Contents: PDFHexString.fromText(a.type === 'signature' ? 'Signature' : 'Image') };
      break;
    }
    case 'redact': {
      const content = `1 0 0 RG 1 w 0.5 0.5 ${f(w - 1)} ${f(h - 1)} re S\n`;
      ap = makeAP(doc, content, [0, 0, w, h]);
      dict = { ...base, Subtype: 'Redact', IC: [0, 0, 0], C: [1, 0, 0], QuadPoints: [x1, y2, x2, y2, x1, y1, x2, y1] };
      break;
    }
    default: return null;
  }
  dict.AP = ctx.obj({ N: ap });
  const annot = ctx.obj(dict);
  return ctx.register(annot);
}

function normRect(r) {
  const [a, b, c, d] = r;
  return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
}

function rotMatrix(deg, w, h) {
  if (!deg) return [1, 0, 0, 1, 0, 0];
  const r = (deg * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r);
  const cx = w / 2, cy = h / 2;
  return [cos, sin, -sin, cos, cx - cx * cos + cy * sin, cy - cx * sin - cy * cos];
}

function ellipsePath(x, y, w, h) {
  const k = 0.5523, rx = w / 2, ry = h / 2, cx = x + rx, cy = y + ry;
  return `${f(cx + rx)} ${f(cy)} m ` +
    `${f(cx + rx)} ${f(cy + ry * k)} ${f(cx + rx * k)} ${f(cy + ry)} ${f(cx)} ${f(cy + ry)} c ` +
    `${f(cx - rx * k)} ${f(cy + ry)} ${f(cx - rx)} ${f(cy + ry * k)} ${f(cx - rx)} ${f(cy)} c ` +
    `${f(cx - rx)} ${f(cy - ry * k)} ${f(cx - rx * k)} ${f(cy - ry)} ${f(cx)} ${f(cy - ry)} c ` +
    `${f(cx + rx * k)} ${f(cy - ry)} ${f(cx + rx)} ${f(cy - ry * k)} ${f(cx + rx)} ${f(cy)} c h`;
}

function arrowHead(x1, y1, x2, y2, len) {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const a1 = ang + Math.PI * 0.8, a2 = ang - Math.PI * 0.8;
  return `${f(x2)} ${f(y2)} m ${f(x2 + len * Math.cos(a1))} ${f(y2 + len * Math.sin(a1))} l ${f(x2 + len * Math.cos(a2))} ${f(y2 + len * Math.sin(a2))} l h B\n`;
}

// ── Existing annotations ────────────────────────────────────────────────────
/** pdf.js ids look like "12R" (object number) or "12R0"; delete those objects from every page's /Annots. */
export async function deleteAnnotationsByIds(bytes, ids) {
  const doc = await load(bytes);
  const wanted = new Set(ids.map((id) => parseInt(String(id), 10)).filter((n) => !isNaN(n)));
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (const ref of [...annots.asArray()]) {
      if (ref instanceof PDFRef && wanted.has(ref.objectNumber)) page.node.removeAnnot(ref);
    }
  }
  return save(doc);
}

/** Burn every annotation with an appearance stream into the page content and remove it. */
export async function flattenAnnotations(bytes) {
  const doc = await load(bytes);
  const ctx = doc.context;
  let count = 0;
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    const refs = [...annots.asArray()];
    for (const ref of refs) {
      const annot = ctx.lookup(ref);
      if (!(annot instanceof PDFDict)) continue;
      const subtype = annot.get(PDFName.of('Subtype'))?.toString();
      if (subtype === '/Link' || subtype === '/Popup') continue;
      if (subtype === '/Widget') continue; // forms are flattened by flattenForms
      const flags = annot.get(PDFName.of('F'));
      if (flags instanceof PDFNumber && (flags.asNumber() & 2)) { page.node.removeAnnot(ref); continue; } // hidden
      const ap = annot.lookupMaybe(PDFName.of('AP'), PDFDict);
      let n = ap?.get(PDFName.of('N'));
      if (n instanceof PDFRef) n = ctx.lookup(n);
      if (n instanceof PDFDict && !(n instanceof PDFStream)) {
        // appearance sub-dictionary keyed by state
        const as = annot.get(PDFName.of('AS'));
        const key = as instanceof PDFName ? as : n.keys()[0];
        n = key ? ctx.lookup(n.get(key)) : null;
      }
      if (!(n instanceof PDFStream)) { page.node.removeAnnot(ref); continue; }
      const rect = annot.lookupMaybe(PDFName.of('Rect'), PDFArray)?.asArray().map((v) => v.asNumber?.() ?? 0);
      if (!rect || rect.length !== 4) { page.node.removeAnnot(ref); continue; }
      const bbox = n.dict.lookupMaybe(PDFName.of('BBox'), PDFArray)?.asArray().map((v) => v.asNumber?.() ?? 0) || [0, 0, 1, 1];
      const matrix = n.dict.lookupMaybe(PDFName.of('Matrix'), PDFArray)?.asArray().map((v) => v.asNumber?.() ?? 0) || [1, 0, 0, 1, 0, 0];
      // PDF 12.5.5 algorithm: transform bbox by Matrix, map its bounds to Rect
      const pts = [[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[2], bbox[3]], [bbox[0], bbox[3]]].map(([x, y]) => [
        matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]]);
      const bx1 = Math.min(...pts.map((p) => p[0])), bx2 = Math.max(...pts.map((p) => p[0]));
      const by1 = Math.min(...pts.map((p) => p[1])), by2 = Math.max(...pts.map((p) => p[1]));
      const rx1 = Math.min(rect[0], rect[2]), rx2 = Math.max(rect[0], rect[2]), ry1 = Math.min(rect[1], rect[3]), ry2 = Math.max(rect[1], rect[3]);
      const sx = bx2 - bx1 > 1e-6 ? (rx2 - rx1) / (bx2 - bx1) : 1, sy = by2 - by1 > 1e-6 ? (ry2 - ry1) / (by2 - by1) : 1;
      const tx = rx1 - bx1 * sx, ty = ry1 - by1 * sy;
      const name = page.node.newXObject('FlatAnnot', n instanceof PDFStream ? (ctx.getObjectRef(n) || ctx.register(n)) : n);
      const alpha = annot.get(PDFName.of('CA'));
      let gsOp = '';
      if (alpha instanceof PDFNumber && alpha.asNumber() < 1) {
        const gsName = page.node.newExtGState('FlatGS', ctx.register(ctx.obj({ Type: 'ExtGState', CA: alpha.asNumber(), ca: alpha.asNumber() })));
        gsOp = `/${gsName.asString?.() ?? gsName.toString().slice(1)} gs `;
      }
      const xName = name.toString();
      const content = `q ${gsOp}${f(sx)} 0 0 ${f(sy)} ${f(tx)} ${f(ty)} cm ${xName} Do Q\n`;
      page.node.addContentStream(ctx.register(ctx.flateStream(content)));
      page.node.removeAnnot(ref);
      count++;
    }
  }
  try { doc.getForm().flatten(); } catch {}
  return { bytes: await save(doc), count };
}
