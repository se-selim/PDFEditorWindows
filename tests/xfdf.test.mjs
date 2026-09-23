// XFDF comment exchange: the XML reader, export from a real PDF, and import
// back into the app's annotation model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { parseXml, decodeEntities, encodeEntities, exportXfdf, parseXfdf, pdfDateToMs } from '../src/core/xfdf.js';
import { writeAnnotations } from '../src/core/annotWriter.js';

async function blankPdf(pages = 2) {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) doc.addPage([612, 792]).drawText(`Page ${i + 1}`, { x: 50, y: 740, size: 12, font: f });
  return Buffer.from(await doc.save());
}

const COMMENTS = [
  { id: 'h1', type: 'highlight', page: 1, rect: [50, 700, 300, 720], quads: [[50, 720, 300, 720, 50, 700, 300, 700]], color: '#ffd400', opacity: 0.6, contents: 'Check this', author: 'Ada' },
  { id: 'r1', type: 'rect', page: 1, rect: [50, 500, 250, 600], color: '#e11d48', width: 3, author: 'Ada' },
  { id: 'i1', type: 'ink', page: 2, rect: [100, 100, 300, 200], color: '#2563eb', width: 2, paths: [[[100, 100], [150, 180], [300, 200]]] },
  { id: 'n1', type: 'note', page: 2, rect: [400, 700, 420, 720], color: '#ffd400', text: 'A sticky note', contents: 'A sticky note' },
  { id: 'a1', type: 'arrow', page: 1, rect: [100, 300, 250, 400], line: [100, 300, 250, 400], color: '#f97316', width: 3 },
  { id: 's1', type: 'strikethrough', page: 1, rect: [50, 650, 200, 665], quads: [[50, 665, 200, 665, 50, 650, 200, 650]], color: '#dc2626' },
];

test('the XML reader handles attributes, nesting, text and self-closing tags', () => {
  const root = parseXml('<?xml version="1.0"?><a x="1" y=\'two\'><b/><c>hi &amp; bye</c><!-- skip --></a>');
  const a = root.children[0];
  assert.equal(a.name, 'a');
  assert.deepEqual(a.attrs, { x: '1', y: 'two' });
  assert.deepEqual(a.children.map((c) => c.name), ['b', 'c']);
  assert.equal(a.children[1].text, 'hi & bye');
});

test('the XML reader keeps CDATA verbatim and rejects mismatched tags', () => {
  const root = parseXml('<a><![CDATA[<not a tag> & raw]]></a>');
  assert.equal(root.children[0].text, '<not a tag> & raw');
  assert.throws(() => parseXml('<a><b></a></b>'), /does not match/);
  assert.throws(() => parseXml('<a><b>'), /never closed/);
});

test('entities round-trip, including numeric ones', () => {
  assert.equal(decodeEntities('&lt;&gt;&amp;&quot;&apos;&#65;&#x42;'), '<>&"\'AB');
  const nasty = 'He said "5 < 6 & 7 > 3"';
  assert.equal(decodeEntities(encodeEntities(nasty)), nasty);
});

test('export writes one element per comment, skipping non-comment annotations', async () => {
  const bytes = await writeAnnotations(await blankPdf(), COMMENTS, { author: 'Ada' });
  const { xml, count } = await exportXfdf(bytes, { fileName: 'case.pdf' });
  assert.equal(count, COMMENTS.length);
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<xfdf xmlns="http:\/\/ns\.adobe\.com\/xfdf\/"/);
  assert.match(xml, /<highlight [^>]*page="0"[^>]*coords="/);
  assert.match(xml, /<ink [^>]*page="1"/, 'pages are 0-based in XFDF');
  assert.match(xml, /<inklist><gesture>100,100;150,180;300,200<\/gesture><\/inklist>/);
  assert.match(xml, /<f href="case\.pdf"\/>/);
  assert.match(xml, /flags="print"/, 'flags are spelled as words, as Acrobat expects');
});

test('a document with no comments exports an empty but valid XFDF', async () => {
  const { xml, count } = await exportXfdf(await blankPdf());
  assert.equal(count, 0);
  const parsed = parseXfdf(xml);
  assert.deepEqual(parsed.annots, []);
});

test('export then import round-trips every comment type the app draws', async () => {
  const bytes = await writeAnnotations(await blankPdf(), COMMENTS, { author: 'Ada' });
  const { xml } = await exportXfdf(bytes);
  const { annots, skipped } = parseXfdf(xml, { pageCount: 2 });

  assert.deepEqual(skipped, []);
  const types = annots.map((a) => a.type).sort();
  assert.deepEqual(types, ['arrow', 'highlight', 'ink', 'note', 'rect', 'strikethrough']);

  const hl = annots.find((a) => a.type === 'highlight');
  assert.equal(hl.page, 1);
  assert.equal(hl.quads.length, 1);
  assert.equal(hl.contents, 'Check this');
  assert.equal(hl.author, 'Ada');
  assert.equal(hl.color, '#FFD400');

  const ink = annots.find((a) => a.type === 'ink');
  assert.equal(ink.page, 2);
  assert.deepEqual(ink.paths[0], [[100, 100], [150, 180], [300, 200]]);

  const arrow = annots.find((a) => a.type === 'arrow');
  assert.deepEqual(arrow.line, [100, 300, 250, 400]);

  const note = annots.find((a) => a.type === 'note');
  assert.equal(note.text, 'A sticky note');
});

test('imported comments can be written back into a PDF', async () => {
  const bytes = await writeAnnotations(await blankPdf(), COMMENTS, { author: 'Ada' });
  const { annots } = parseXfdf((await exportXfdf(bytes)).xml, { pageCount: 2 });
  const fresh = await writeAnnotations(await blankPdf(), annots.map((a, i) => ({ ...a, id: `x${i}` })));
  const again = await exportXfdf(fresh);
  assert.equal(again.count, COMMENTS.length, 'nothing lost on the second trip');
});

test('Acrobat-style XFDF with namespaces and extra elements is read', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8" ?>
<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve">
  <annots>
    <square color="#FF0000" creationdate="D:20260101120000Z" date="D:20260102093000Z" flags="print" name="a1b2" page="0" rect="100,100,200,160" subject="Rectangle" title="Reviewer" width="2">
      <contents>Too wide</contents>
      <popup flags="print,nozoom,norotate" open="no" page="0" rect="300,300,400,400"/>
    </square>
    <text color="#FFFF00" icon="Comment" page="0" rect="50,700,70,720" title="Reviewer"><contents>Clarify</contents></text>
    <freetext page="0" rect="100,400,300,440" title="Reviewer"><contents>Typed note</contents><defaultappearance>/Helv 12 Tf</defaultappearance></freetext>
    <sound page="0" rect="0,0,10,10"/>
  </annots>
  <f href="Review.pdf"/>
  <ids original="ABC" modified="DEF"/>
</xfdf>`;
  const { annots, skipped, fileName } = parseXfdf(xml, { pageCount: 1 });
  assert.equal(fileName, 'Review.pdf');
  assert.deepEqual(annots.map((a) => a.type), ['rect', 'note', 'text']);
  assert.equal(annots[0].contents, 'Too wide');
  assert.equal(annots[0].author, 'Reviewer');
  assert.equal(annots[0].created, pdfDateToMs('D:20260102093000Z'));
  assert.equal(annots[2].text, 'Typed note');
  assert.equal(skipped.length, 1, 'the sound annotation is reported, not silently dropped');
  assert.match(skipped[0].reason, /not a comment type/);
});

test('comments aimed at pages the document lacks are skipped and reported', () => {
  const xml = '<xfdf xmlns="http://ns.adobe.com/xfdf/"><annots><square page="0" rect="1,1,2,2"/><square page="7" rect="1,1,2,2"/></annots></xfdf>';
  const { annots, skipped } = parseXfdf(xml, { pageCount: 3 });
  assert.equal(annots.length, 1);
  assert.match(skipped[0].reason, /page 8 is beyond/);
});

test('measurement intents come back as measurements', () => {
  const xml = `<xfdf xmlns="http://ns.adobe.com/xfdf/"><annots>
    <polygon page="0" intent="PolygonDimension" vertices="0,0,72,0,72,72,0,72"><contents>2500 ft²</contents></polygon>
    <line page="0" intent="LineDimension" start="0,0" end="72,0"><contents>50 ft</contents></line>
  </annots></xfdf>`;
  const { annots } = parseXfdf(xml);
  assert.equal(annots[0].type, 'measureArea');
  assert.equal(annots[0].points.length, 4);
  assert.equal(annots[0].label, '2500 ft²');
  assert.equal(annots[1].type, 'measureDistance');
});

test('something that is not XFDF is rejected with a clear message', () => {
  assert.throws(() => parseXfdf('<html><body/></html>'), /not an XFDF file/);
  assert.throws(() => parseXfdf('<xfdf><annots>'), /never closed/);
});
