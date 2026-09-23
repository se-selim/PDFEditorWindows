// Preflight: the inventory (fonts, placed image resolution, colour,
// transparency, scripts) and how each profile judges it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { PDFDocument, PDFName, StandardFonts, rgb } from 'pdf-lib';
import { inventory, judge, preflight, placements, multiply, STATUS } from '../src/core/preflight.js';

/** A real RGB PNG of the given pixel size, so resolution maths has exact answers. */
function png(width, height) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height, 0x80);
  for (let y = 0; y < height; y++) raw[y * (width * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function docWithImage(placedPt, pixels = 600) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const img = await doc.embedPng(png(pixels, pixels));
  page.drawImage(img, { x: 20, y: 20, width: placedPt, height: placedPt });
  return Buffer.from(await doc.save());
}

const byId = (r) => Object.fromEntries(r.checks.map((c) => [c.id, c]));

test('matrix multiplication applies the first matrix first', () => {
  const scale = [2, 0, 0, 2, 0, 0], move = [1, 0, 0, 1, 10, 20];
  assert.deepEqual(multiply(scale, move), [2, 0, 0, 2, 10, 20], 'scale then translate');
  assert.deepEqual(multiply(move, scale), [2, 0, 0, 2, 20, 40], 'translate then scale doubles the offset');
});

test('placements follow cm and restore on Q', () => {
  const img = { kind: 'image', value: 'X' };
  const found = placements('q 100 0 0 50 0 0 cm /Im0 Do Q q 10 0 0 10 0 0 cm /Im0 Do Q /Im0 Do', () => img);
  assert.deepEqual(found.map((p) => [Math.round(p.width), Math.round(p.height)]), [[100, 50], [10, 10], [1, 1]]);
});

test('placements multiply nested cm operators', () => {
  const found = placements('q 2 0 0 2 0 0 cm q 50 0 0 50 0 0 cm /Im0 Do Q Q', () => ({ kind: 'image', value: 1 }));
  assert.equal(Math.round(found[0].width), 100, '50 inside a 2× scale is 100');
});

test('placements walk into forms using the form matrix and its own names', () => {
  const inner = () => ({ kind: 'image', value: 'inner-image' });
  const outer = (name) => (name === 'Fm0'
    ? { kind: 'form', content: 'q 40 0 0 40 0 0 cm /Img Do Q', matrix: [0.5, 0, 0, 0.5, 0, 0], resolve: inner }
    : null);
  const found = placements('q 3 0 0 3 0 0 cm /Fm0 Do Q', outer);
  assert.equal(found.length, 1);
  assert.equal(found[0].value, 'inner-image', 'resolved against the form, not the page');
  assert.equal(Math.round(found[0].width), 60, '40 × 0.5 × 3');
  assert.equal(found[0].depth, 1);
});

test('effective resolution is pixels over placed inches', async () => {
  const inv = await inventory(await docWithImage(144));        // 600 px across 2 inches
  assert.equal(inv.images.length, 1);
  assert.equal(inv.images[0].ppi, 300);
  assert.deepEqual(inv.images[0].pixels, [600, 600]);
  assert.equal(inv.images[0].colour, 'DeviceRGB');
});

test('commercial print passes 300 ppi, warns under it and fails under 150', async () => {
  assert.equal(byId(judge(await inventory(await docWithImage(144)), 'print')).resolution.status, STATUS.pass);
  assert.equal(byId(judge(await inventory(await docWithImage(216)), 'print')).resolution.status, STATUS.warn, '200 ppi');
  const soft = byId(judge(await inventory(await docWithImage(576)), 'print')).resolution;
  assert.equal(soft.status, STATUS.fail, '75 ppi');
  assert.match(soft.items[0], /600×600 px placed at 576×576 pt → 75 ppi/);
});

test('office printing is more forgiving than the press', async () => {
  const inv = await inventory(await docWithImage(216));        // 200 ppi
  assert.equal(byId(judge(inv, 'office')).resolution.status, STATUS.pass);
  assert.equal(byId(judge(inv, 'print')).resolution.status, STATUS.warn);
});

test('an image drawn inside a form XObject is still found and measured', async () => {
  const src = await PDFDocument.create();
  const srcPage = src.addPage([200, 200]);
  srcPage.drawImage(await src.embedPng(png(400, 400)), { x: 0, y: 0, width: 200, height: 200 });
  const doc = await PDFDocument.create();
  const [embedded] = await doc.embedPdf(Buffer.from(await src.save()));
  doc.addPage([612, 792]).drawPage(embedded, { x: 0, y: 0, width: 100, height: 100 });  // half size
  const inv = await inventory(Buffer.from(await doc.save()));
  assert.equal(inv.images.length, 1, 'the image inside the embedded page was found');
  assert.equal(inv.images[0].inForm, true);
  // 400 px drawn 200 pt inside the form, and the form is shown at half size → 100 pt → 288 ppi
  assert.equal(inv.images[0].ppi, 288);
});

test('screen profile flags images far above screen resolution', async () => {
  const r = byId(judge(await inventory(await docWithImage(72)), 'screen'));  // 600 ppi
  assert.equal(r.oversized.status, STATUS.warn);
  assert.equal(r.resolution, undefined, 'screen does not demand a minimum resolution');
});

test('a standard font that is not embedded fails print and passes screen with a warning', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 300]);
  page.drawText('Hello', { x: 10, y: 10, font: await doc.embedFont(StandardFonts.Helvetica) });
  const inv = await inventory(Buffer.from(await doc.save()));
  assert.equal(inv.fonts.length, 1);
  assert.equal(inv.fonts[0].name, 'Helvetica');
  assert.equal(inv.fonts[0].embedded, false);
  assert.equal(byId(judge(inv, 'print')).fonts.status, STATUS.fail);
  assert.equal(byId(judge(inv, 'screen')).fonts.status, STATUS.warn);
  assert.match(byId(judge(inv, 'print')).fonts.items[0], /Helvetica \(Type1\) — pages 1/);
});

test('a font with a font file is recognised as embedded', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 300]);
  const ctx = doc.context;
  const fontFile = ctx.register(ctx.flateStream('fake font program'));
  const descriptor = ctx.register(ctx.obj({ Type: 'FontDescriptor', FontName: 'ABCDEF+Garamond', FontFile3: fontFile }));
  const font = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'ABCDEF+Garamond', FontDescriptor: descriptor }));
  page.node.setFontDictionary(PDFName.of('F9'), font);
  const inv = await inventory(Buffer.from(await doc.save()));
  const g = inv.fonts.find((f) => f.name === 'Garamond');
  assert.ok(g, 'subset prefix stripped from the name');
  assert.equal(g.embedded, true);
  assert.equal(g.subset, true);
});

test('RGB images are flagged for the press only', async () => {
  const inv = await inventory(await docWithImage(144));
  assert.equal(byId(judge(inv, 'print')).colour.status, STATUS.warn);
  assert.equal(byId(judge(inv, 'office')).colour, undefined);
});

test('transparency is detected from graphics state opacity', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 300]).drawRectangle({ x: 10, y: 10, width: 50, height: 50, color: rgb(1, 0, 0), opacity: 0.5 });
  const inv = await inventory(Buffer.from(await doc.save()));
  assert.equal(inv.transparency.length, 1);
  assert.deepEqual(inv.transparency[0].reasons, ['opacity']);
  assert.equal(byId(judge(inv, 'print')).transparency.status, STATUS.warn);
});

test('document JavaScript is found and fails archive and print', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 300]);
  doc.catalog.set(PDFName.of('OpenAction'), doc.context.obj({ S: 'JavaScript', JS: 'app.alert("hi")' }));
  const inv = await inventory(Buffer.from(await doc.save()));
  assert.equal(inv.javascript.openAction, true);
  assert.equal(byId(judge(inv, 'pdfa')).javascript.status, STATUS.fail);
  assert.equal(byId(judge(inv, 'screen')).javascript.status, STATUS.warn);
});

test('attachments are counted', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 300]);
  await doc.attach(Buffer.from('hello'), 'note.txt', { mimeType: 'text/plain' });
  const inv = await inventory(Buffer.from(await doc.save()));
  assert.equal(inv.attachments, 1);
});

test('a plain document fails the PDF/A identity checks and names the fix', async () => {
  const r = byId(judge(await inventory(await docWithImage(144)), 'pdfa'));
  assert.equal(r.outputIntent.status, STATUS.fail);
  assert.equal(r.pdfaId.status, STATUS.fail);
  assert.equal(r.outputIntent.fix, 'pdfa');
});

test('mixed page sizes are listed', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]); doc.addPage([595, 842]); doc.addPage([612, 792]);
  const r = byId(judge(await inventory(Buffer.from(await doc.save())), 'print'));
  assert.equal(r.pageSizes.status, STATUS.warn);
  assert.deepEqual(r.pageSizes.items, ['612×792 pt — pages 1, 3', '595×842 pt — pages 2']);
});

test('a clean vector document with nothing to object to passes print', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  page.drawRectangle({ x: 10, y: 10, width: 100, height: 100, color: rgb(0, 0, 0) });
  page.node.set(PDFName.of('TrimBox'), doc.context.obj([0, 0, 612, 792]));
  const r = await preflight(Buffer.from(await doc.save()), 'print');
  assert.equal(r.failed, 0, r.checks.filter((c) => c.status === STATUS.fail).map((c) => c.id).join(','));
  assert.equal(r.warnings, 0, r.checks.filter((c) => c.status === STATUS.warn).map((c) => c.id).join(','));
});
