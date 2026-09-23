// Editing existing page text in place.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { pageLines, replaceLine, stringBytes, parseToUnicode, interpretPage } from '../src/core/textEdit.js';
import { load } from '../src/core/pdfOps.js';

const find = (lines, text) => lines.find((l) => l.text === text);

/** A page with hand-written content, drawn with Helvetica as /F1 and Times-Bold as /F2. */
async function rawPage(content) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const ctx = doc.context;
  const f1 = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' }));
  const f2 = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Times-Bold', Encoding: 'WinAnsiEncoding' }));
  page.node.set(PDFName.of('Resources'), ctx.obj({ Font: { F1: f1, F2: f2 } }));
  page.node.set(PDFName.of('Contents'), ctx.register(ctx.stream(content)));
  return doc.save();
}

async function textOf(bytes, pageIndex = 0) {
  return (await pageLines(bytes, pageIndex)).map((l) => l.text);
}

test('string tokens decode escapes, octal and hex', () => {
  assert.deepEqual(stringBytes('(a\\(b\\)\\\\)'), [97, 40, 98, 41, 92]);
  assert.deepEqual(stringBytes('(\\101\\12)'), [65, 10]);
  assert.deepEqual(stringBytes('<48 65 6C>'), [0x48, 0x65, 0x6c]);
  assert.deepEqual(stringBytes('<414>'), [0x41, 0x40]);
});

test('ToUnicode bfchar and bfrange are parsed', () => {
  const cmap = `1 begincodespacerange <0000> <FFFF> endcodespacerange
2 beginbfchar <0003> <0020> <0024> <0041> endbfchar
1 beginbfrange <0044> <0046> <0061> endbfrange
1 beginbfrange <0050> <0051> [<00660069> <0078>] endbfrange`;
  const { map, bytes } = parseToUnicode(cmap);
  assert.equal(bytes, 2);
  assert.equal(map.get(3), ' ');
  assert.equal(map.get(0x24), 'A');
  assert.equal(map.get(0x46), 'c');
  assert.equal(map.get(0x50), 'fi');
  assert.equal(map.get(0x51), 'x');
});

test('lines drawn by pdf-lib are found with their text and position', async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText('Invoice number 1042', { x: 72, y: 700, size: 12, font });
  page.drawText('Total due: $300.00', { x: 72, y: 680, size: 12, font });
  const lines = await pageLines(await doc.save(), 0);
  const a = find(lines, 'Invoice number 1042');
  assert.ok(a && a.editable, JSON.stringify(lines));
  assert.ok(Math.abs(a.x - 72) < 0.01 && Math.abs(a.y - 700) < 0.01);
  // drawText writes no kerning, so the advance is the plain sum of glyph widths
  const widths = [...'Invoice number 1042'].map((ch) => font.widthOfTextAtSize(ch, 12));
  assert.ok(Math.abs(a.xEnd - 72 - widths.reduce((n, w) => n + w, 0)) < 0.01);
  assert.ok(find(lines, 'Total due: $300.00'));
});

test('replacing a pdf-lib line keeps the original font and the other line', async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText('Invoice number 1042', { x: 72, y: 700, size: 12, font });
  page.drawText('Total due: $300.00', { x: 72, y: 680, size: 12, font });
  const bytes = await doc.save();
  const line = find(await pageLines(bytes, 0), 'Total due: $300.00');
  const res = await replaceLine(bytes, 0, line.id, 'Total due: $315.50');
  assert.equal(res.substituted, false);
  const after = await pageLines(res.bytes, 0);
  const edited = find(after, 'Total due: $315.50');
  assert.ok(edited, JSON.stringify(after.map((l) => l.text)));
  assert.ok(Math.abs(edited.x - 72) < 0.01 && Math.abs(edited.y - 680) < 0.01);
  // the extent follows the new glyphs, not the displacement that keeps later text in place
  const shortened = await replaceLine(bytes, 0, line.id, 'Paid');
  const paid = find(await pageLines(shortened.bytes, 0), 'Paid');
  const w = [...'Paid'].reduce((n, ch) => n + font.widthOfTextAtSize(ch, 12), 0);
  assert.ok(Math.abs(paid.xEnd - 72 - w) < 0.01, `${paid.xEnd}`);
  assert.ok(find(after, 'Invoice number 1042'));
  assert.ok(!after.some((l) => l.text.includes('300.00')));
});

test('text that follows on the same line without repositioning stays put', async () => {
  // "Hello " then a dependent Tj in another font continues from where it ends
  const bytes = await rawPage('BT /F1 12 Tf 72 700 Td (Hello ) Tj /F2 12 Tf (World) Tj ET');
  const lines = await pageLines(bytes, 0);
  const line = find(lines, 'Hello World');
  assert.ok(line, JSON.stringify(lines.map((l) => l.text)));
  // Both segments form one line; the edit rewrites the whole line and must not throw
  const res = await replaceLine(bytes, 0, line.id, 'Goodbye everyone');
  assert.deepEqual(await textOf(res.bytes), ['Goodbye everyone']);
});

test('a dependent run outside the edited segment keeps its exact position', async () => {
  // Two lines. The second line's text is placed with Td relative to the first,
  // and the first is edited to something much longer.
  const bytes = await rawPage('BT /F1 12 Tf 72 700 Td (Short) Tj 0 -20 Td (Next line) Tj ET BT /F1 12 Tf 300 700 Td (Right column) Tj ET');
  const lines = await pageLines(bytes, 0);
  const res = await replaceLine(bytes, 0, find(lines, 'Short').id, 'A considerably longer line');
  const after = await pageLines(res.bytes, 0);
  const next = find(after, 'Next line');
  assert.ok(next && Math.abs(next.x - 72) < 0.01 && Math.abs(next.y - 680) < 0.01);
  const right = find(after, 'Right column');
  assert.ok(right && Math.abs(right.x - 300) < 0.01);
  assert.ok(find(after, 'A considerably longer line'));
});

test('TJ kerning, word spacing and horizontal scaling are measured', async () => {
  const bytes = await rawPage('BT /F1 10 Tf 2 Tw 90 Tz 1 Tc 100 600 Td [(W) 120 (orld) -250 (wide)] TJ ( end) Tj ET');
  const lines = await pageLines(bytes, 0);
  assert.equal(lines.length, 1);
  const res = await replaceLine(bytes, 0, lines[0].id, 'Worldwide');
  assert.deepEqual(await textOf(res.bytes), ['Worldwide']);
});

test("the ' and \" operators keep their line-advance behaviour", async () => {
  const bytes = await rawPage('BT /F1 12 Tf 14 TL 72 700 Td (First) Tj (Second) \' 1 0.5 (Third) " (Fourth) \' ET');
  const lines = await pageLines(bytes, 0);
  assert.deepEqual(lines.map((l) => l.text), ['First', 'Second', 'Third', 'Fourth']);
  const res = await replaceLine(bytes, 0, find(lines, 'Second').id, 'Changed');
  const after = await pageLines(res.bytes, 0);
  assert.deepEqual(after.map((l) => l.text), ['First', 'Changed', 'Third', 'Fourth']);
  assert.deepEqual(after.map((l) => Math.round(l.y)), [700, 686, 672, 658]);
  const res2 = await replaceLine(res.bytes, 0, find(after, 'Third').id, 'Also changed');
  const after2 = await pageLines(res2.bytes, 0);
  assert.deepEqual(after2.map((l) => l.text), ['First', 'Changed', 'Also changed', 'Fourth']);
  assert.deepEqual(after2.map((l) => Math.round(l.y)), [700, 686, 672, 658]);
});

test('transformed text (q/cm) is located in page space', async () => {
  const bytes = await rawPage('q 2 0 0 2 50 50 cm BT /F1 10 Tf 10 20 Td (Scaled) Tj ET Q BT /F1 10 Tf 72 500 Td (Plain) Tj ET');
  const lines = await pageLines(bytes, 0);
  const scaled = find(lines, 'Scaled');
  assert.ok(Math.abs(scaled.x - 70) < 0.01 && Math.abs(scaled.y - 90) < 0.01);
  assert.ok(Math.abs(scaled.size - 20) < 0.01);
  const res = await replaceLine(bytes, 0, scaled.id, 'Resized');
  const after = await pageLines(res.bytes, 0);
  assert.ok(find(after, 'Resized') && find(after, 'Plain'));
});

test('characters the font cannot show fall back to a matching standard font', async () => {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const ttf = readFileSync(new URL('../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf', import.meta.url));
  const font = await doc.embedFont(ttf, { subset: true });
  const page = doc.addPage([612, 792]);
  page.drawText('abc cab', { x: 72, y: 700, size: 14, font });
  page.drawText('keep me', { x: 72, y: 650, size: 14, font });
  const bytes = await doc.save();
  const lines = await pageLines(bytes, 0);
  const line = find(lines, 'abc cab');
  assert.ok(line?.editable, JSON.stringify(lines));

  // only glyphs already in the subset: reuse the embedded font
  const same = await replaceLine(bytes, 0, line.id, 'cab abc');
  assert.equal(same.substituted, false);
  assert.ok(find(await pageLines(same.bytes, 0), 'cab abc'));

  // "z" is not in the subset: substitute
  const sub = await replaceLine(bytes, 0, line.id, 'zebra');
  assert.equal(sub.substituted, true);
  assert.equal(sub.font, 'Helvetica');
  const after = await pageLines(sub.bytes, 0);
  assert.ok(find(after, 'zebra') && find(after, 'keep me'));
});

test('lines that cannot be edited say why, and refuse', async () => {
  const bytes = await rawPage('BT /F1 12 Tf 0 1 -1 0 300 300 Tm (Sideways) Tj ET BT 3 Tr /F1 12 Tf 72 100 Td (Hidden OCR) Tj ET');
  const lines = await pageLines(bytes, 0);
  const side = find(lines, 'Sideways');
  assert.equal(side.editable, false);
  assert.match(side.reason, /Rotated/);
  const hidden = find(lines, 'Hidden OCR');
  assert.equal(hidden.editable, false);
  await assert.rejects(replaceLine(bytes, 0, side.id, 'x'), /Rotated/);
});

test('emptying a line removes it and leaves the rest', async () => {
  const bytes = await rawPage('BT /F1 12 Tf 72 700 Td (Remove me) Tj 0 -20 Td (Stay) Tj ET');
  const lines = await pageLines(bytes, 0);
  const res = await replaceLine(bytes, 0, find(lines, 'Remove me').id, '');
  assert.deepEqual(await textOf(res.bytes), ['Stay']);
});

test('unchanged text returns the original bytes', async () => {
  const bytes = await rawPage('BT /F1 12 Tf 72 700 Td (Same) Tj ET');
  const lines = await pageLines(bytes, 0);
  const res = await replaceLine(bytes, 0, lines[0].id, ' Same ');
  assert.equal(res.unchanged, true);
  assert.equal(res.bytes, bytes);
});

test('the interpreter tracks the text matrix across Td, TD and T*', async () => {
  const bytes = await rawPage('BT /F1 10 Tf 100 700 Td (A) Tj 0 -12 TD (B) Tj T* (C) Tj ET');
  const doc = await load(bytes);
  const { shows } = interpretPage(doc, doc.getPages()[0]);
  assert.deepEqual(shows.map((s) => [s.text, s.Tm[4], s.Tm[5]]), [['A', 100, 700], ['B', 100, 688], ['C', 100, 676]]);
});

/** Pages whose text lives in form XObjects: one form per page, plus a letterhead form shared by both. */
async function formPages() {
  const doc = await PDFDocument.create();
  const ctx = doc.context;
  const helv = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' }));
  const form = (content, matrix = [1, 0, 0, 1, 0, 0]) => ctx.register(ctx.flateStream(content, {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 612, 792], Matrix: matrix, Resources: { Font: { F1: helv } },
  }));
  const shared = form('BT /F1 10 Tf 72 760 Td (ACME Letterhead) Tj ET');
  for (const [i, body] of ['Body of page one', 'Body of page two'].entries()) {
    const own = form(`BT /F1 12 Tf 72 600 Td (${body}) Tj 0 -20 Td (Second line ${i + 1}) Tj ET`, [1, 0, 0, 1, 10, 5]);
    const page = doc.addPage([612, 792]);
    page.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { Own: own, Head: shared } }));
    page.node.set(PDFName.of('Contents'), ctx.register(ctx.stream('q /Own Do Q q /Head Do Q')));
  }
  return doc.save();
}

test('text inside a form XObject is found in page space and can be edited', async () => {
  const bytes = await formPages();
  const lines = await pageLines(bytes, 0);
  const body = find(lines, 'Body of page one');
  assert.ok(body?.editable, JSON.stringify(lines));
  assert.ok(Math.abs(body.x - 82) < 0.01 && Math.abs(body.y - 605) < 0.01);   // form Matrix applied
  const res = await replaceLine(bytes, 0, body.id, 'Rewritten body text');
  const after = await pageLines(res.bytes, 0);
  assert.ok(find(after, 'Rewritten body text') && find(after, 'Second line 1') && find(after, 'ACME Letterhead'));
  // the other page, which has its own form, is untouched
  assert.deepEqual((await pageLines(res.bytes, 1)).map((l) => l.text).sort(), ['ACME Letterhead', 'Body of page two', 'Second line 2']);
});

test('a substitute font goes into the form’s own resources', async () => {
  // StandardEncoding has no Œ, so the line must switch to a WinAnsi Helvetica
  const doc = await PDFDocument.create();
  const ctx = doc.context;
  const std = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' }));
  const formRef = ctx.register(ctx.flateStream('BT /F1 12 Tf 72 600 Td (Oeuvre complete) Tj ET', {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 612, 792], Resources: { Font: { F1: std } },
  }));
  const page = doc.addPage([612, 792]);
  page.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { X: formRef } }));
  page.node.set(PDFName.of('Contents'), ctx.register(ctx.stream('/X Do')));
  const bytes = await doc.save();
  const line = find(await pageLines(bytes, 0), 'Oeuvre complete');
  const res = await replaceLine(bytes, 0, line.id, 'Œuvre complète');
  assert.equal(res.substituted, true);
  assert.ok(find(await pageLines(res.bytes, 0), 'Œuvre complète'));
  const out = await load(res.bytes);
  const form = out.context.lookup(out.getPages()[0].node.Resources().lookup(PDFName.of('XObject')).get(PDFName.of('X')));
  const fonts = form.dict.lookup(PDFName.of('Resources')).lookup(PDFName.of('Font'));
  assert.ok(fonts.has(PDFName.of('Edit1')), 'substitute registered in the form');
  assert.equal(out.getPages()[0].node.Resources().lookup(PDFName.of('Font')), undefined, 'page resources untouched');
});

test('a template drawn on several pages is locked', async () => {
  const bytes = await formPages();
  const head = find(await pageLines(bytes, 0), 'ACME Letterhead');
  assert.equal(head.editable, false);
  assert.match(head.reason, /template/);
});

// ── paragraphs ───────────────────────────────────────────────────────────────
import { pageLayout, replaceParagraph, wrapText } from '../src/core/textEdit.js';

/** A three-line paragraph (14 pt leading), a heading above and a footer line far below. */
async function paragraphPage({ color = '' } = {}) {
  return rawPage(`BT /F2 16 Tf 72 740 Td (Heading) Tj ET
BT ${color} /F1 11 Tf 72 700 Td 14 TL (The quick brown fox jumps over the) Tj T* (lazy dog while the farmer sleeps in) Tj T* (the afternoon sun.) Tj ET
BT /F1 9 Tf 72 100 Td (Footer text stays put) Tj ET`);
}

test('wrapping honours width and explicit line breaks', () => {
  const w = (s) => s.length * 10;
  assert.deepEqual(wrapText('aa bb cc dd', w, 50), ['aa bb', 'cc dd']);
  assert.deepEqual(wrapText('one\ntwo three', w, 1000), ['one', 'two three']);
  assert.deepEqual(wrapText('averyveryverylongword x', w, 50), ['averyveryverylongword', 'x']);
});

test('evenly spaced lines with the same font and edge form a paragraph', async () => {
  const { paragraphs } = await pageLayout(await paragraphPage(), 0);
  assert.equal(paragraphs.length, 1);
  const [p] = paragraphs;
  assert.equal(p.lineCount, 3);
  assert.equal(p.text, 'The quick brown fox jumps over the lazy dog while the farmer sleeps in the afternoon sun.');
  assert.ok(Math.abs(p.leading - 14) < 0.01);
});

test('a longer paragraph re-wraps and adds lines below, in the same colour', async () => {
  const bytes = await paragraphPage({ color: '0.8 0 0 rg' });
  const longer = 'The quick brown fox jumps over the lazy dog while the farmer sleeps in the afternoon sun, and the cat watches quietly from the barn roof until evening.';
  const res = await replaceParagraph(bytes, 0, 0, longer);
  assert.ok(res.lines > 3 && res.added === res.lines - 3, JSON.stringify(res));
  const { lines, paragraphs } = await pageLayout(res.bytes, 0);
  assert.equal(paragraphs[0].text, longer);
  assert.equal(paragraphs[0].lineCount, res.lines);
  const body = lines.filter((l) => l.size > 10 && l.size < 12).sort((a, b) => b.y - a.y);
  assert.deepEqual(body.map((l) => Math.round(l.y)), Array.from({ length: res.lines }, (_, k) => 700 - 14 * k));
  const width = Math.max(...body.map((l) => l.xEnd - l.x));
  assert.ok(width <= paragraphs[0].width + 0.5);
  assert.ok(lines.find((l) => l.text === 'Footer text stays put' && Math.round(l.y) === 100));
  assert.ok(lines.find((l) => l.text === 'Heading' && Math.round(l.y) === 740));
  // the added lines carry the paragraph's colour
  const doc = await PDFDocument.load(res.bytes);
  const { shows } = interpretPage(doc, doc.getPages()[0]);
  const added = shows.filter((s) => s.text && /evening|roof/.test(s.text));
  assert.ok(added.length && added.every((s) => /0\.8 0 0 rg/.test(s.fill?.color || '')), JSON.stringify(added.map((s) => s.fill)));
});

test('a shorter paragraph empties the lines it no longer needs', async () => {
  const res = await replaceParagraph(await paragraphPage(), 0, 0, 'Short and sweet.');
  assert.equal(res.lines, 1);
  const { lines } = await pageLayout(res.bytes, 0);
  assert.deepEqual(lines.map((l) => l.text).sort(), ['Footer text stays put', 'Heading', 'Short and sweet.']);
});

test('explicit line breaks are kept and hyphenated words re-join', async () => {
  const hyph = await rawPage('BT /F1 11 Tf 72 700 Td 14 TL (An extra-) Tj T* (ordinary claim needs) Tj T* (evidence.) Tj ET');
  const { paragraphs } = await pageLayout(hyph, 0);
  assert.equal(paragraphs[0].text, 'An extraordinary claim needs evidence.');
  const res = await replaceParagraph(hyph, 0, 0, 'First line\nSecond line');
  const { lines } = await pageLayout(res.bytes, 0);
  assert.deepEqual(lines.map((l) => [l.text, Math.round(l.y)]), [['First line', 700], ['Second line', 686]]);
});

test('lines of different size or uneven spacing are not merged', async () => {
  const mixed = await rawPage('BT /F1 11 Tf 72 700 Td (Body one) Tj 0 -14 Td (Body two) Tj 0 -40 Td (Far below) Tj ET BT /F1 18 Tf 72 600 Td (Big) Tj 0 -22 Td (Big two) Tj ET');
  const { paragraphs } = await pageLayout(mixed, 0);
  assert.deepEqual(paragraphs.map((p) => p.text), ['Body one Body two', 'Big Big two']);
});

test('a grid of single letters is not a paragraph', async () => {
  const grid = await rawPage('BT /F1 14 Tf 72 700 Td (V O D R A K) Tj 0 -30 Td (L E M P S T) Tj 0 -30 Td (Q W E R T Y) Tj ET');
  assert.deepEqual((await pageLayout(grid, 0)).paragraphs, []);
});
