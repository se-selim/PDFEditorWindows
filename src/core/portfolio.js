// PDF Portfolios: one PDF that carries a collection of files — any type — with
// a cover sheet for readers that do not understand portfolios.
import { PDFDocument, PDFName, PDFDict, PDFArray, PDFString, PDFHexString, StandardFonts, rgb } from 'pdf-lib';
import { load, save } from './pdfOps.js';

const MIME = {
  pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain', csv: 'text/csv', md: 'text/markdown', html: 'text/html', htm: 'text/html', xml: 'application/xml', json: 'application/json',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', tif: 'image/tiff', tiff: 'image/tiff', webp: 'image/webp', svg: 'image/svg+xml',
  zip: 'application/zip', eml: 'message/rfc822', msg: 'application/vnd.ms-outlook', mp3: 'audio/mpeg', mp4: 'video/mp4',
};
export const mimeFor = (name) => MIME[(String(name).split('.').pop() || '').toLowerCase()] || 'application/octet-stream';

export const VIEWS = [['D', 'Details (list)'], ['T', 'Tiles'], ['H', 'Hidden — show the cover sheet']];

const human = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

/**
 * Build a portfolio from files [{ name, bytes, description? }].
 * Names must be unique; the first PDF (if any) opens by default.
 */
export async function createPortfolio(files, { title = 'Portfolio', view = 'D' } = {}) {
  if (!files?.length) throw new Error('Add at least one file.');
  const seen = new Set();
  for (const f of files) {
    const key = f.name.toLowerCase();
    if (seen.has(key)) throw new Error(`Two files are called “${f.name}”. Rename one first.`);
    seen.add(key);
  }

  const doc = await PDFDocument.create();
  doc.setTitle(title);

  // the cover sheet readers without portfolio support show instead
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page = doc.addPage([612, 792]);
  let y = 720;
  page.drawText(title, { x: 60, y, size: 22, font: bold, color: rgb(0.1, 0.1, 0.1) });
  y -= 28;
  page.drawText(`This PDF Portfolio contains ${files.length} file${files.length === 1 ? '' : 's'}. Open it in a portfolio-aware reader, or use the attachments panel.`,
    { x: 60, y, size: 10, font, color: rgb(0.35, 0.35, 0.35), maxWidth: 492 });
  y -= 36;
  for (const f of files) {
    if (y < 72) { page = doc.addPage([612, 792]); y = 720; }
    const safe = (s) => s.replace(/[^\x20-\x7E]/g, '?');   // standard fonts are WinAnsi
    page.drawText(safe(f.name), { x: 60, y, size: 11, font: bold });
    page.drawText(human(f.bytes.length), { x: 460, y, size: 10, font, color: rgb(0.4, 0.4, 0.4) });
    if (f.description) { y -= 14; page.drawText(safe(f.description).slice(0, 110), { x: 72, y, size: 9, font, color: rgb(0.35, 0.35, 0.35) }); }
    y -= 22;
  }

  const now = new Date();
  for (const f of files) {
    await doc.attach(f.bytes, f.name, {
      mimeType: f.mimeType || mimeFor(f.name), description: f.description || '',
      creationDate: now, modificationDate: now,
    });
  }

  const ctx = doc.context;
  const field = (subtype, name, order, visible = true) => ctx.obj({ Type: 'CollectionField', Subtype: subtype, N: PDFString.of(name), O: order, V: visible });
  const collection = ctx.obj({
    Type: 'Collection',
    View: PDFName.of(['D', 'T', 'H'].includes(view) ? view : 'D'),
    Schema: ctx.obj({
      Type: 'CollectionSchema',
      FileName: field('F', 'Name', 1),
      Desc: field('Desc', 'Description', 2),
      Size: field('Size', 'Size', 3),
      ModDate: field('ModDate', 'Modified', 4),
    }),
    Sort: ctx.obj({ S: PDFName.of('FileName'), A: true }),
  });
  const firstPdf = files.find((f) => /\.pdf$/i.test(f.name));
  if (firstPdf && view !== 'H') collection.set(PDFName.of('D'), PDFHexString.fromText(firstPdf.name));
  doc.catalog.set(PDFName.of('Collection'), ctx.register(collection));
  doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseAttachments'));
  return save(doc);
}

/** Walk an embedded-files name tree, including /Kids, yielding [name, filespec]. */
function* nameTree(ctx, node) {
  if (!node) return;
  const names = node.lookupMaybe(PDFName.of('Names'), PDFArray);
  if (names) {
    const items = names.asArray();
    for (let i = 0; i + 1 < items.length; i += 2) yield [ctx.lookup(items[i]), ctx.lookup(items[i + 1], PDFDict)];
  }
  const kids = node.lookupMaybe(PDFName.of('Kids'), PDFArray);
  for (const k of kids?.asArray() || []) yield* nameTree(ctx, ctx.lookup(k, PDFDict));
}

const text = (v) => (v?.decodeText ? v.decodeText() : v?.asString?.() ?? '');

/** Is this a portfolio, and what does it carry? */
export async function readPortfolio(bytes) {
  const doc = await load(bytes);
  const ctx = doc.context;
  const collection = doc.catalog.lookupMaybe(PDFName.of('Collection'), PDFDict);
  const names = doc.catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
  const ef = names?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict);
  const files = [];
  for (const [key, spec] of nameTree(ctx, ef)) {
    if (!spec) continue;
    const efDict = spec.lookupMaybe(PDFName.of('EF'), PDFDict);
    const stream = efDict ? ctx.lookup(efDict.get(PDFName.of('F')) || efDict.get(PDFName.of('UF'))) : null;
    const params = stream?.dict?.lookupMaybe(PDFName.of('Params'), PDFDict);
    const size = params?.get(PDFName.of('Size'))?.asNumber?.() ?? stream?.getContentsSize?.() ?? 0;
    files.push({
      name: text(spec.get(PDFName.of('UF'))) || text(spec.get(PDFName.of('F'))) || text(key),
      description: text(spec.get(PDFName.of('Desc'))),
      size,
    });
  }
  return {
    isPortfolio: !!collection,
    view: collection ? (collection.get(PDFName.of('View'))?.asString?.().slice(1) || 'D') : null,
    initial: collection ? text(collection.get(PDFName.of('D'))) || null : null,
    files,
  };
}
