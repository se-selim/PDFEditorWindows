// Bates numbering: labels, sequencing across a set, and removal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFName, PDFArray, PDFStream, StandardFonts } from 'pdf-lib';
import { addBates, removeBates, countBates, batesLabel, planRun } from '../src/core/bates.js';
import { pageCount } from '../src/core/pdfOps.js';

async function blankPdf(pages = 3, text = 'Discovery document') {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([612, 792]);
    p.drawText(`${text} page ${i + 1}`, { x: 60, y: 700, size: 12, font });
  }
  return Buffer.from(await doc.save());
}

test('labels are zero-padded and carry prefix and suffix', () => {
  assert.equal(batesLabel({ number: 1, digits: 6 }), '000001');
  assert.equal(batesLabel({ prefix: 'ABC', number: 42, digits: 6 }), 'ABC000042');
  assert.equal(batesLabel({ prefix: 'ABC-', suffix: '-CONF', number: 7, digits: 4 }), 'ABC-0007-CONF');
  assert.equal(batesLabel({ number: 123, digits: 2 }), '123', 'a number wider than the padding is not truncated');
});

test('every page gets the next number in sequence', async () => {
  const { bytes, count, nextNumber, firstLabel } = await addBates(await blankPdf(4), { prefix: 'SMITH', start: 1, digits: 5 });
  assert.equal(count, 4);
  assert.equal(nextNumber, 5, 'the next document starts where this one stopped');
  assert.equal(firstLabel, 'SMITH00001');

  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(), 4, 'stamping does not add or drop pages');
});

/**
 * Decompressed text of every content stream on every page.
 *
 * pdf-lib writes show-text operands as hex strings (`<45582D30303130> Tj`),
 * so decode those back to readable text before searching.
 */
const decodeHexStrings = (s) => s.replace(/<([0-9A-Fa-f\s]+)>/g, (m, h) => {
  const clean = h.replace(/\s/g, '');
  return clean.length % 2 ? m : `(${Buffer.from(clean, 'hex').toString('latin1')})`;
});

async function contentText(bytes) {
  const doc = await PDFDocument.load(bytes);
  let out = '';
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    const refs = contents instanceof PDFArray ? contents.asArray() : [contents];
    for (const ref of refs) {
      const stream = doc.context.lookup(ref);
      if (!(stream instanceof PDFStream)) continue;
      let raw = stream.getContents();
      const filter = stream.dict.get(PDFName.of('Filter'));
      if (filter && String(filter).includes('FlateDecode')) {
        try { raw = inflateSync(Buffer.from(raw)); } catch { /* already plain */ }
      }
      out += `${Buffer.from(raw).toString('latin1')}\n`;
    }
  }
  return decodeHexStrings(out);
}

test('the stamps are written as real page text operators', async () => {
  const { bytes } = await addBates(await blankPdf(3), { prefix: 'EX-', start: 10, digits: 4 });
  const text = await contentText(bytes);
  for (const label of ['EX-0010', 'EX-0011', 'EX-0012']) {
    assert.ok(text.includes(label), `${label} is not in the page content`);
  }
});

test('numbering continues across a set of documents', async () => {
  const a = await blankPdf(3);
  const b = await blankPdf(2);
  const c = await blankPdf(4);

  let next = 1;
  const labels = [];
  for (const file of [a, b, c]) {
    const r = await addBates(file, { prefix: 'CASE', start: next, digits: 5 });
    labels.push(r.firstLabel);
    next = r.nextNumber;
  }
  assert.deepEqual(labels, ['CASE00001', 'CASE00004', 'CASE00006']);
  assert.equal(next, 10, '3 + 2 + 4 pages numbered from 1');
});

test('a run can be planned before anything is written', async () => {
  const plan = planRun(
    [{ name: 'a.pdf', pageCount: 3 }, { name: 'b.pdf', pageCount: 2 }, { name: 'c.pdf', pageCount: 4 }],
    { prefix: 'CASE', start: 1, digits: 5 },
  );
  assert.deepEqual(plan.map((p) => [p.name, p.firstLabel, p.lastLabel]), [
    ['a.pdf', 'CASE00001', 'CASE00003'],
    ['b.pdf', 'CASE00004', 'CASE00005'],
    ['c.pdf', 'CASE00006', 'CASE00009'],
  ]);
});

test('the plan matches what stamping actually does', async () => {
  const files = [await blankPdf(3), await blankPdf(2)];
  const plan = planRun(
    await Promise.all(files.map(async (f, i) => ({ name: `f${i}.pdf`, pageCount: await pageCount(f) }))),
    { prefix: 'M', start: 100, digits: 4 },
  );
  let next = 100;
  for (let i = 0; i < files.length; i++) {
    const r = await addBates(files[i], { prefix: 'M', start: next, digits: 4 });
    assert.equal(r.firstLabel, plan[i].firstLabel, `file ${i} starts where the plan said`);
    next = r.nextNumber;
  }
});

test('only the pages asked for are stamped', async () => {
  const { bytes, count } = await addBates(await blankPdf(5), { start: 1, pages: [2, 4] });
  assert.equal(count, 2);
  assert.equal(await countBates(bytes), 2);
});

test('stamps can be removed again, unlike Acrobat', async () => {
  const original = await blankPdf(3);
  const { bytes: stamped } = await addBates(original, { prefix: 'ZZZ', start: 1, digits: 4 });
  assert.equal(await countBates(stamped), 3);

  const { bytes: cleaned, removed } = await removeBates(stamped);
  assert.equal(removed, 3);
  assert.equal(await countBates(cleaned), 0);

  const text = await contentText(cleaned);
  assert.ok(!text.includes('ZZZ0001'), 'the stamp text is gone');
  assert.ok(text.includes('Discovery document'), 'the original page content survives');
});

test('removing from a document that was never stamped changes nothing', async () => {
  const original = await blankPdf(2);
  const { bytes, removed } = await removeBates(original);
  assert.equal(removed, 0);
  assert.equal(bytes, original, 'the same buffer is handed back untouched');
});

test('re-stamping after removal produces a clean single set', async () => {
  const first = await addBates(await blankPdf(3), { prefix: 'A', start: 1, digits: 3 });
  const cleaned = await removeBates(first.bytes);
  const second = await addBates(cleaned.bytes, { prefix: 'B', start: 50, digits: 3 });

  assert.equal(await countBates(second.bytes), 3);
  const text = await contentText(second.bytes);
  assert.ok(text.includes('B050'), 'the new numbering is present');
  assert.ok(!text.includes('A001'), 'the old numbering is not');
});
