// Embedding replacements for the 14 standard fonts (PDF/A needs every font embedded).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFDocument, PDFName, PDFDict, PDFArray, StandardFonts, rgb } from 'pdf-lib';
import { Font as StdFont } from '@pdf-lib/standard-fonts';
import { classifyStandardFont, embedStandardFonts, cffFontName } from '../src/core/fontEmbed.js';
import { convertToPdfA } from '../src/core/pdfa.js';

const FONT_DIR = new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url);
const loadFont = async (f) => readFileSync(new URL(f, FONT_DIR));

async function docWith(fonts) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  let y = 700;
  for (const [name, text] of fonts) { page.drawText(text, { x: 50, y, size: 12, font: await doc.embedFont(name), color: rgb(0, 0, 0) }); y -= 30; }
  return doc.save();
}

const fontDicts = (doc) => [...doc.context.enumerateIndirectObjects()].map(([, o]) => o)
  .filter((o) => o instanceof PDFDict && String(o.get(PDFName.of('Type'))) === '/Font');

test('standard fonts and their Windows aliases are recognised', () => {
  assert.equal(classifyStandardFont('Helvetica-BoldOblique').file, 'LiberationSans-BoldItalic.ttf');
  assert.equal(classifyStandardFont('ArialMT').file, 'LiberationSans-Regular.ttf');
  assert.equal(classifyStandardFont('Arial,Bold').file, 'LiberationSans-Bold.ttf');
  assert.equal(classifyStandardFont('Times-Roman').std, 'Times-Roman');
  assert.equal(classifyStandardFont('TimesNewRomanPS-BoldItalicMT').file, 'FoxitSerifBoldItalic.pfb');
  assert.equal(classifyStandardFont('CourierNewPSMT').file, 'FoxitFixed.pfb');
  assert.equal(classifyStandardFont('Symbol').symbolic, true);
  assert.equal(classifyStandardFont('Calibri'), null);
  assert.equal(classifyStandardFont('Arial-Black'), null, 'Arial Black has different metrics');
});

test('the Foxit CFF files report their own font names', () => {
  assert.equal(cffFontName(readFileSync(new URL('FoxitSerif.pfb', FONT_DIR))), 'ChromSerifOTF');
});

test('non-embedded Helvetica gets Liberation Sans with matching widths', async () => {
  const doc = await PDFDocument.load(await docWith([[StandardFonts.Helvetica, 'Hello — “world” café']]));
  const res = await embedStandardFonts(doc, { loadFont });
  assert.deepEqual(res.embedded.map((e) => e.to), ['LiberationSans']);
  const [font] = fontDicts(doc);
  assert.equal(String(font.get(PDFName.of('Subtype'))), '/TrueType');
  const fd = font.lookup(PDFName.of('FontDescriptor'), PDFDict);
  assert.ok(fd.get(PDFName.of('FontFile2')), 'font program embedded');
  // Liberation Sans is metric-compatible with Helvetica: widths agree with the AFM
  const afm = StdFont.load('Helvetica');
  const first = font.get(PDFName.of('FirstChar')).asNumber();
  const widths = font.lookup(PDFName.of('Widths'), PDFArray).asArray().map((n) => n.asNumber());
  for (const [ch, name] of [['H', 'H'], ['e', 'e'], [' ', 'space']]) {
    assert.ok(Math.abs(widths[ch.charCodeAt(0) - first] - afm.getWidthOfGlyph(name)) <= 1, `${name} width`);
  }
});

test('Times, Courier and the symbol fonts are embedded as Type1C', async () => {
  const doc = await PDFDocument.load(await docWith([
    [StandardFonts.TimesRoman, 'Times'], [StandardFonts.CourierBold, 'Courier'],
    [StandardFonts.Symbol, 'αβγ'], [StandardFonts.ZapfDingbats, '✁✂'],
  ]));
  const res = await embedStandardFonts(doc, { loadFont });
  assert.deepEqual(res.embedded.map((e) => e.to).sort(), ['ChromDingbatsOTF', 'ChromFixedOTF-Bold', 'ChromSerifOTF', 'ChromSymbolOTF']);
  for (const font of fontDicts(doc)) {
    const ff = font.lookup(PDFName.of('FontDescriptor'), PDFDict).lookup(PDFName.of('FontFile3'));
    assert.equal(String(ff.dict.get(PDFName.of('Subtype'))), '/Type1C');
  }
});

test('embedding is idempotent and leaves other fonts alone', async () => {
  const doc = await PDFDocument.load(await docWith([[StandardFonts.Helvetica, 'Once']]));
  const ctx = doc.context;
  ctx.register(ctx.obj({ Type: 'Font', Subtype: 'TrueType', BaseFont: 'Calibri' }));
  const first = await embedStandardFonts(doc, { loadFont });
  assert.equal(first.embedded.length, 1);
  assert.deepEqual(first.skipped.map((s) => s.name), ['Calibri']);
  const again = await embedStandardFonts(doc, { loadFont });
  assert.equal(again.embedded.length, 0, 'already embedded fonts are not touched again');
});

test('PDF/A conversion of a standard-font document now has no blockers', async () => {
  const bytes = await docWith([[StandardFonts.Helvetica, 'Archive me'], [StandardFonts.TimesRomanBold, 'Heading']]);
  const withoutFonts = await convertToPdfA(bytes, { part: 2, title: 'x', loadFont: async () => null });
  assert.ok(withoutFonts.blockers.some((b) => /font/i.test(JSON.stringify(b))), 'missing fonts block conversion');
  const withFonts = await convertToPdfA(bytes, { part: 2, title: 'x', loadFont });
  assert.deepEqual(withFonts.blockers, []);
  assert.ok(withFonts.changes.some((c) => /Embedded 2 standard fonts/.test(c)));
});
