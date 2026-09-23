// Page labels, splitting at bookmarks, space audit, and portfolios.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { PDFDocument, PDFName, PDFDict, StandardFonts } from 'pdf-lib';
import {
  formatPageLabel, labelsFor, getPageLabels, setPageLabels,
  planOutlineSplit, partFileName, auditSpace,
} from '../src/core/structure.js';
import { createPortfolio, readPortfolio, mimeFor } from '../src/core/portfolio.js';

async function pdf(pages = 3) {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) doc.addPage([612, 792]).drawText(`Page ${i + 1}`, { x: 50, y: 700, font: f });
  return Buffer.from(await doc.save());
}

// ── page labels ─────────────────────────────────────────────────────────────

test('page labels format in every PDF style', () => {
  assert.equal(formatPageLabel(4, 'D'), '4');
  assert.equal(formatPageLabel(4, 'r'), 'iv');
  assert.equal(formatPageLabel(1994, 'R'), 'MCMXCIV');
  assert.equal(formatPageLabel(3, 'a'), 'c');
  assert.equal(formatPageLabel(27, 'a'), 'aa', 'PDF letters repeat rather than count in base 26');
  assert.equal(formatPageLabel(28, 'A'), 'BB');
  assert.equal(formatPageLabel(2, 'D', 'A-'), 'A-2');
  assert.equal(formatPageLabel(5, '', 'Cover'), 'Cover', 'prefix-only labels have no number');
});

test('a book-style scheme labels front matter, body and appendix', () => {
  const ranges = [
    { start: 1, style: 'r', prefix: '', first: 1 },
    { start: 4, style: 'D', prefix: '', first: 1 },
    { start: 7, style: 'D', prefix: 'A-', first: 1 },
  ];
  assert.deepEqual(labelsFor(ranges, 8), ['i', 'ii', 'iii', '1', '2', '3', 'A-1', 'A-2']);
});

test('page labels round-trip through the file', async () => {
  const ranges = [{ start: 1, style: 'r', prefix: '', first: 1 }, { start: 3, style: 'D', prefix: '', first: 5 }];
  const bytes = await setPageLabels(await pdf(4), ranges);
  assert.deepEqual(await getPageLabels(bytes), ranges);
  assert.deepEqual(labelsFor(await getPageLabels(bytes), 4), ['i', 'ii', '5', '6']);
});

test('labels not starting on page 1 get an explicit first range', async () => {
  const bytes = await setPageLabels(await pdf(4), [{ start: 3, style: 'r', prefix: '', first: 1 }]);
  const back = await getPageLabels(bytes);
  assert.equal(back[0].start, 1, 'the spec requires page 1 to be covered');
  assert.deepEqual(labelsFor(back, 4), ['1', '2', 'i', 'ii']);
});

test('an empty scheme removes labels, and out-of-range starts are dropped', async () => {
  const labelled = await setPageLabels(await pdf(3), [{ start: 1, style: 'R' }]);
  assert.equal((await getPageLabels(labelled)).length, 1);
  assert.deepEqual(await getPageLabels(await setPageLabels(labelled, [])), []);
  const clipped = await setPageLabels(await pdf(3), [{ start: 1, style: 'D' }, { start: 9, style: 'r' }]);
  assert.equal((await getPageLabels(clipped)).length, 1);
});

// ── split at bookmarks ──────────────────────────────────────────────────────

const OUTLINE = [
  { title: 'Introduction', page: 3, items: [{ title: 'Scope', page: 4, items: [] }] },
  { title: 'Method', page: 6, items: [{ title: 'Data', page: 7, items: [] }, { title: 'Analysis', page: 9, items: [] }] },
  { title: 'Results', page: 11, items: [] },
];

test('top-level bookmarks split the document, with front matter kept', () => {
  assert.deepEqual(planOutlineSplit(OUTLINE, 12), [
    { title: 'Front matter', from: 1, to: 2 },
    { title: 'Introduction', from: 3, to: 5 },
    { title: 'Method', from: 6, to: 10 },
    { title: 'Results', from: 11, to: 12 },
  ]);
});

test('a deeper level splits at sub-sections too', () => {
  const parts = planOutlineSplit(OUTLINE, 12, { level: 1 });
  assert.deepEqual(parts.map((p) => [p.title, p.from, p.to]), [
    ['Front matter', 1, 2], ['Introduction', 3, 3], ['Scope', 4, 5], ['Method', 6, 6],
    ['Data', 7, 8], ['Analysis', 9, 10], ['Results', 11, 12],
  ]);
});

test('every page lands in exactly one part', () => {
  for (const level of [0, 1]) {
    const parts = planOutlineSplit(OUTLINE, 12, { level });
    const covered = parts.flatMap((p) => Array.from({ length: p.to - p.from + 1 }, (_, i) => p.from + i));
    assert.deepEqual(covered, Array.from({ length: 12 }, (_, i) => i + 1), `level ${level}`);
  }
});

test('bookmarks sharing a page, and bookmarks with no page, do not make empty parts', () => {
  const parts = planOutlineSplit([
    { title: 'A', page: 1, items: [] }, { title: 'A again', page: 1, items: [] },
    { title: 'Link only', page: null, items: [] }, { title: 'B', page: 3, items: [] },
  ], 4);
  assert.deepEqual(parts, [{ title: 'A', from: 1, to: 2 }, { title: 'B', from: 3, to: 4 }]);
  assert.deepEqual(planOutlineSplit([], 5), []);
});

test('part file names are numbered, safe and sortable', () => {
  assert.equal(partFileName({ title: 'Method: data / analysis?' }, 2, 12), '03 - Method data analysis.pdf');
  assert.equal(partFileName({ title: '   ' }, 0, 3), '1 - Part.pdf');
});

// ── space audit ─────────────────────────────────────────────────────────────

function png(w, h) {
  const tbl = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = tbl[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const ch = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const b = Buffer.concat([Buffer.from(t), d]); const s = Buffer.alloc(4); s.writeUInt32BE(crc(b)); return Buffer.concat([l, b, s]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const raw = randomBytes((w * 3 + 1) * h);   // noise, so it does not compress away
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ch('IHDR', ih), ch('IDAT', deflateSync(raw)), ch('IEND', Buffer.alloc(0))]);
}

test('an image-heavy file is attributed to images', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]).drawImage(await doc.embedPng(png(300, 300)), { x: 0, y: 0, width: 300, height: 300 });
  const r = await auditSpace(Buffer.from(await doc.save()));
  assert.equal(r.categories[0].id, 'images', `largest was ${r.categories[0].id}`);
  assert.ok(r.categories[0].share > 0.8, `images are ${Math.round(r.categories[0].share * 100)}%`);
  assert.ok(Math.abs(r.counted - r.fileSize) / r.fileSize < 0.25, 'the objects account for most of the file');
});

test('attachments and page content are told apart', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]).drawText('hi', { x: 50, y: 50, font: await doc.embedFont(StandardFonts.Helvetica) });
  await doc.attach(png(200, 200), 'photo.png', { mimeType: 'image/png' });
  const r = await auditSpace(Buffer.from(await doc.save()));
  const byId = Object.fromEntries(r.categories.map((c) => [c.id, c]));
  assert.ok(byId.attachments.bytes > 100000, 'the attachment is counted as an attachment');
  assert.ok(byId.content.count >= 1, 'page content is its own category');
  assert.equal(byId.images, undefined, 'an attached PNG is not an image drawn on a page');
});

test('shares add up to one', async () => {
  const r = await auditSpace(await pdf(2));
  const total = r.categories.reduce((n, c) => n + c.share, 0);
  assert.ok(Math.abs(total - 1) < 1e-9);
});

// ── portfolios ──────────────────────────────────────────────────────────────

test('a portfolio carries every file and declares a collection', async () => {
  const files = [
    { name: 'Contract.pdf', bytes: await pdf(2), description: 'Signed copy' },
    { name: 'Budget.xlsx', bytes: Buffer.from('fake spreadsheet') },
    { name: 'photo.png', bytes: png(4, 4) },
  ];
  const bytes = await createPortfolio(files, { title: 'Case 42', view: 'D' });
  const info = await readPortfolio(bytes);
  assert.equal(info.isPortfolio, true);
  assert.equal(info.view, 'D');
  assert.equal(info.initial, 'Contract.pdf', 'the first PDF opens by default');
  assert.deepEqual(info.files.map((f) => f.name).sort(), ['Budget.xlsx', 'Contract.pdf', 'photo.png']);
  assert.equal(info.files.find((f) => f.name === 'Contract.pdf').description, 'Signed copy');

  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getTitle(), 'Case 42');
  assert.ok(doc.getPageCount() >= 1, 'a cover sheet exists for readers without portfolio support');
  assert.equal(doc.catalog.get(PDFName.of('PageMode')).asString(), '/UseAttachments');
  const schema = doc.catalog.lookup(PDFName.of('Collection'), PDFDict).lookup(PDFName.of('Schema'), PDFDict);
  assert.ok(schema.get(PDFName.of('FileName')));
});

test('a plain PDF is not a portfolio, even with attachments', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([100, 100]);
  await doc.attach(Buffer.from('x'), 'a.txt', { mimeType: 'text/plain' });
  const info = await readPortfolio(Buffer.from(await doc.save()));
  assert.equal(info.isPortfolio, false);
  assert.equal(info.files.length, 1);
});

test('duplicate names and empty portfolios are refused', async () => {
  await assert.rejects(() => createPortfolio([]), /at least one file/);
  await assert.rejects(() => createPortfolio([{ name: 'a.pdf', bytes: Buffer.from('1') }, { name: 'A.PDF', bytes: Buffer.from('2') }]), /Two files are called/);
});

test('a long file list continues onto more cover pages', async () => {
  const files = Array.from({ length: 40 }, (_, i) => ({ name: `file-${i}.txt`, bytes: Buffer.from(String(i)) }));
  const doc = await PDFDocument.load(await createPortfolio(files));
  assert.ok(doc.getPageCount() >= 2);
});

test('mime types come from the extension', () => {
  assert.equal(mimeFor('a.PDF'), 'application/pdf');
  assert.equal(mimeFor('report.docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(mimeFor('noext'), 'application/octet-stream');
});
