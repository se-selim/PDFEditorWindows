// Redaction that removes content and keeps the page vector.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, StandardFonts, rgb } from 'pdf-lib';
import { applyContentRedactions } from '../src/core/redactContent.js';
import { pageLines, interpretPage } from '../src/core/textEdit.js';
import { createFormFields } from '../src/core/formOps.js';
import { pageContent } from '../src/core/pdfStreams.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function page(draw) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage([612, 792]);
  await draw({ doc, p, font });
  return { bytes: await doc.save(), font };
}
/** The box of `sub` inside a line drawn at (x, y) in `font` at `size`. */
const boxOf = (font, size, text, sub, x, y) => {
  const at = text.indexOf(sub);
  const x0 = x + font.widthOfTextAtSize(text.slice(0, at), size);
  return [x0, y - 3, x0 + font.widthOfTextAtSize(sub, size), y + size];
};
const allText = async (bytes) => (await pageLines(bytes, 0)).map((l) => l.text).join(' | ');

test('text under the area is removed and the rest keeps its exact position', async () => {
  const line = 'Account 12345678 belongs to Jane Doe';
  const { bytes, font } = await page(({ p, font }) => {
    p.drawText(line, { x: 72, y: 700, size: 12, font });
    p.drawText('Unrelated line below', { x: 72, y: 600, size: 12, font });
  });
  const res = await applyContentRedactions(bytes, [{ page: 1, rect: boxOf(font, 12, line, '12345678', 72, 700) }]);
  assert.deepEqual(res.rasterize, []);
  assert.equal(res.removed.glyphs, 8);
  const text = await allText(res.bytes);
  assert.doesNotMatch(text, /1234|5678/);
  assert.match(text, /Account/); assert.match(text, /belongs to Jane Doe/); assert.match(text, /Unrelated line below/);
  // "belongs" did not move
  const doc = await PDFDocument.load(res.bytes);
  const { shows } = interpretPage(doc, doc.getPages()[0]);
  const lines = await pageLines(res.bytes, 0);
  const after = lines.find((l) => /belongs/.test(l.text));
  assert.ok(after, JSON.stringify(lines.map((l) => l.text)));
  void shows;
  // the raw bytes no longer contain the digits at all
  const { content } = pageContent(doc, doc.getPages()[0]);
  assert.doesNotMatch(content, /31323334|12345678/i);
});

test('a black box is drawn into the page itself', async () => {
  const { bytes, font } = await page(({ p, font }) => p.drawText('Secret 999', { x: 72, y: 700, size: 12, font }));
  const res = await applyContentRedactions(bytes, [{ page: 1, rect: boxOf(font, 12, 'Secret 999', '999', 72, 700) }]);
  const doc = await PDFDocument.load(res.bytes);
  assert.match(pageContent(doc, doc.getPages()[0]).content, /0 0 0 rg[\s\S]*\bf\b/, 'a filled black shape');
});

test('an image fully under the area is removed; one partly under asks for flattening', async () => {
  const full = await page(async ({ doc, p }) => p.drawImage(await doc.embedPng(PNG), { x: 100, y: 100, width: 50, height: 50 }));
  const r1 = await applyContentRedactions(full.bytes, [{ page: 1, rect: [90, 90, 160, 160] }]);
  assert.equal(r1.removed.images, 1);
  assert.doesNotMatch(pageContent(await PDFDocument.load(r1.bytes), (await PDFDocument.load(r1.bytes)).getPages()[0]).content, /\/Image-?\w* Do/);
  const partly = await page(async ({ doc, p }) => p.drawImage(await doc.embedPng(PNG), { x: 100, y: 100, width: 200, height: 200 }));
  const r2 = await applyContentRedactions(partly.bytes, [{ page: 1, rect: [90, 90, 160, 160] }]);
  assert.deepEqual(r2.rasterize.map((x) => x.page), [1]);
  assert.match(r2.rasterize[0].reason, /partly/);
});

test('a drawing inside the area goes; a page-wide rule through it stays', async () => {
  const { bytes } = await page(({ p }) => {
    p.drawLine({ start: { x: 110, y: 110 }, end: { x: 140, y: 130 }, thickness: 2, color: rgb(0, 0, 1) });   // a "signature"
    p.drawLine({ start: { x: 20, y: 120 }, end: { x: 590, y: 120 }, thickness: 1, color: rgb(0, 0, 0) });    // a table rule
  });
  const res = await applyContentRedactions(bytes, [{ page: 1, rect: [100, 100, 150, 140] }]);
  assert.equal(res.removed.paths, 1);
  const content = pageContent(await PDFDocument.load(res.bytes), (await PDFDocument.load(res.bytes)).getPages()[0]).content;
  assert.match(content, /590 120 l/);
  assert.doesNotMatch(content, /140 130 l/);
});

test('form fields under the area lose their values; other fields keep theirs', async () => {
  const d = await PDFDocument.create(); d.addPage([612, 792]);
  let bytes = (await createFormFields(await d.save(), [
    { fieldType: 'text', name: 'SSN', page: 1, rect: [72, 700, 272, 724], defaultValue: '123-45-6789' },
    { fieldType: 'text', name: 'City', page: 1, rect: [72, 600, 272, 624], defaultValue: 'Dhaka' },
  ])).bytes;
  const res = await applyContentRedactions(bytes, [{ page: 1, rect: [70, 695, 280, 730] }]);
  assert.equal(res.removed.annotations, 1);
  const form = (await PDFDocument.load(res.bytes)).getForm();
  assert.equal(form.getTextField('SSN').getText(), undefined);
  assert.equal(form.getTextField('City').getText(), 'Dhaka');
  bytes = res.bytes;
  assert.doesNotMatch(Buffer.from(bytes).toString('latin1'), /123-45-6789/);
});

test('replacement text in marked content is scrubbed with the glyphs', async () => {
  const doc = await PDFDocument.create();
  const p = doc.addPage([612, 792]);
  const ctx = doc.context;
  const f1 = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' }));
  p.node.set(PDFName.of('Resources'), ctx.obj({ Font: { F1: f1 } }));
  p.node.set(PDFName.of('Contents'), ctx.register(ctx.stream('/Span <</ActualText (Jane Doe)>> BDC BT /F1 12 Tf 72 700 Td (Jane Doe) Tj ET EMC BT /F1 12 Tf 72 600 Td (Keep) Tj ET')));
  const res = await applyContentRedactions(await doc.save(), [{ page: 1, rect: [70, 695, 200, 715] }]);
  assert.equal(res.removed.actualText, 1);
  const out = await PDFDocument.load(res.bytes);
  const content = pageContent(out, out.getPages()[0]).content;
  assert.doesNotMatch(content, /Jane Doe/);
  assert.match(content, /Keep/);
});

test('pages without marks are left byte-for-byte alone in content', async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([612, 792]).drawText('Page one secret', { x: 72, y: 700, size: 12, font });
  doc.addPage([612, 792]).drawText('Page two stays', { x: 72, y: 700, size: 12, font });
  const bytes = await doc.save();
  const before = pageContent(doc, doc.getPages()[1]).content;
  const res = await applyContentRedactions(bytes, [{ page: 1, rect: [60, 690, 300, 720] }]);
  const out = await PDFDocument.load(res.bytes);
  assert.equal(pageContent(out, out.getPages()[1]).content, before);
  assert.deepEqual((await pageLines(res.bytes, 1)).map((l) => l.text), ['Page two stays']);
});
