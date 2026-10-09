// PDF/A conversion: the ICC profile, the structure it writes, and honesty
// about what it could not fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFDict, PDFArray, PDFStream, StandardFonts, rgb, decodePDFRawStream } from 'pdf-lib';
import { srgbIccProfile, buildXmp, convertToPdfA, parseVeraPdfReport, veraFlavour } from '../src/core/pdfa.js';
import { inventory, judge, STATUS } from '../src/core/preflight.js';

const be32 = (b, at) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];
const str = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));

async function vectorPdf({ title } = {}) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  page.drawRectangle({ x: 50, y: 50, width: 200, height: 100, color: rgb(0.2, 0.4, 0.8) });
  if (title) doc.setTitle(title);
  return Buffer.from(await doc.save());
}

async function textPdf() {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]).drawText('Hello', { x: 50, y: 700, font: await doc.embedFont(StandardFonts.Helvetica) });
  return Buffer.from(await doc.save());
}

const byId = (r) => Object.fromEntries(r.checks.map((c) => [c.id, c]));

test('the ICC profile has a well-formed header and tag table', () => {
  const icc = srgbIccProfile();
  assert.equal(be32(icc, 0), icc.length, 'declared size matches actual size');
  assert.equal(str(icc, 36, 4), 'acsp', 'profile signature');
  assert.equal(str(icc, 12, 4), 'mntr');
  assert.equal(str(icc, 16, 4), 'RGB ');
  assert.equal(str(icc, 20, 4), 'XYZ ');
  assert.equal(icc[8], 0x02, 'version 2');

  const count = be32(icc, 128);
  const sigs = [];
  for (let i = 0; i < count; i++) {
    const at = 132 + i * 12;
    const sig = str(icc, at, 4), off = be32(icc, at + 4), size = be32(icc, at + 8);
    sigs.push(sig);
    assert.ok(off + size <= icc.length, `${sig} fits inside the profile`);
    assert.equal(off % 4, 0, `${sig} is 4-byte aligned`);
  }
  for (const needed of ['desc', 'cprt', 'wtpt', 'rXYZ', 'gXYZ', 'bXYZ', 'rTRC', 'gTRC', 'bTRC']) {
    assert.ok(sigs.includes(needed), `has ${needed}`);
  }
});

test('the ICC tone curve is the sRGB curve, not a plain gamma', () => {
  const icc = srgbIccProfile();
  const count = be32(icc, 128);
  let curveAt = null;
  for (let i = 0; i < count; i++) if (str(icc, 132 + i * 12, 4) === 'rTRC') curveAt = be32(icc, 132 + i * 12 + 4);
  assert.equal(str(icc, curveAt, 4), 'curv');
  const n = be32(icc, curveAt + 8);
  const sample = (i) => ((icc[curveAt + 12 + i * 2] << 8) | icc[curveAt + 13 + i * 2]) / 65535;
  assert.equal(sample(0), 0);
  assert.equal(sample(n - 1), 1);
  // at 50% input sRGB gives ~0.214, a pure 2.2 gamma ~0.218; the linear toe is the tell
  const mid = sample(Math.round((n - 1) / 2));
  assert.ok(Math.abs(mid - 0.2140) < 0.002, `mid-point ${mid}`);
  assert.ok(Math.abs(sample(10) - (10 / (n - 1)) / 12.92) < 0.0005, 'linear toe near black');
});

test('XMP carries the PDF/A identification and escapes user text', () => {
  const xmp = buildXmp({ part: 2, conformance: 'B', title: 'Q&A <draft>', producer: 'SKPdfEditor', created: new Date('2026-01-02T03:04:05Z'), modified: new Date('2026-01-02T03:04:05Z') });
  assert.match(xmp, /<pdfaid:part>2<\/pdfaid:part>/);
  assert.match(xmp, /<pdfaid:conformance>B<\/pdfaid:conformance>/);
  assert.match(xmp, /Q&amp;A &lt;draft&gt;/);
  assert.match(xmp, /<xmp:CreateDate>2026-01-02T03:04:05Z<\/xmp:CreateDate>/);
  assert.ok(!/dc:creator/.test(xmp), 'no empty author element');
});

test('a vector document converts to a clean PDF/A-2b', async () => {
  const { bytes, blockers, changes } = await convertToPdfA(await vectorPdf({ title: 'Plan' }), { part: 2 });
  assert.deepEqual(blockers.map((b) => b.id), [], `unexpected blockers: ${blockers.map((b) => b.detail).join(' | ')}`);
  assert.ok(changes.some((c) => /output intent/i.test(c)));

  const doc = await PDFDocument.load(bytes);
  const intents = doc.catalog.lookup(PDFName.of('OutputIntents'), PDFArray);
  const intent = doc.context.lookup(intents.get(0), PDFDict);
  assert.equal(intent.get(PDFName.of('S')).asString(), '/GTS_PDFA1');
  const profile = doc.context.lookup(intent.get(PDFName.of('DestOutputProfile')));
  assert.ok(profile instanceof PDFStream);
  assert.equal(profile.dict.get(PDFName.of('N')).asNumber(), 3);
  const iccBytes = decodePDFRawStream(profile).decode();
  assert.equal(str(iccBytes, 36, 4), 'acsp', 'the embedded profile survives compression');

  assert.ok(doc.context.trailerInfo.ID, 'file identifier present');
  const meta = doc.catalog.lookup(PDFName.of('Metadata'));
  assert.equal(meta.dict.get(PDFName.of('Filter')), undefined, 'XMP stream is unfiltered');
});

test('Info and XMP agree, as PDF/A requires', async () => {
  const { bytes } = await convertToPdfA(await vectorPdf(), { part: 2, title: 'Annual Report', author: 'Ada Lovelace' });
  // updateMetadata:false — the default would rewrite Producer while reading it
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const meta = doc.catalog.lookup(PDFName.of('Metadata'));
  const xmp = new TextDecoder().decode(meta.getContents());
  assert.equal(doc.getTitle(), 'Annual Report');
  assert.match(xmp, /<rdf:li xml:lang="x-default">Annual Report<\/rdf:li>/);
  assert.equal(doc.getAuthor(), 'Ada Lovelace');
  assert.match(xmp, /<rdf:li>Ada Lovelace<\/rdf:li>/);
  assert.equal(doc.getProducer(), 'SKPdfEditor');
  assert.match(xmp, /<pdf:Producer>SKPdfEditor<\/pdf:Producer>/);
  const created = xmp.match(/<xmp:CreateDate>([^<]+)</)[1];
  assert.equal(new Date(created).getTime(), doc.getCreationDate().getTime(), 'creation dates match to the second');
});

test('a document with no title gets one, because PDF/A needs dc:title', async () => {
  const { bytes } = await convertToPdfA(await vectorPdf(), { part: 2 });
  assert.equal((await PDFDocument.load(bytes)).getTitle(), 'Untitled document');
});

test('a font that is not embedded is reported as a blocker, not hidden', async () => {
  const { blockers } = await convertToPdfA(await textPdf(), { part: 2 });
  const fonts = blockers.find((b) => b.id === 'fonts');
  assert.ok(fonts, 'the missing font is a blocker');
  assert.match(fonts.detail, /Helvetica/);
});

test('scripts and hidden annotations are removed or fixed', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 300]);
  const ctx = doc.context;
  doc.catalog.set(PDFName.of('OpenAction'), ctx.obj({ S: 'JavaScript', JS: 'app.alert(1)' }));
  const hidden = ctx.register(ctx.obj({
    Type: 'Annot', Subtype: 'Square', Rect: [10, 10, 50, 50], F: 2,
    AP: { N: ctx.register(ctx.formXObject([], { BBox: [0, 0, 40, 40] })) },
  }));
  page.node.set(PDFName.of('Annots'), ctx.obj([hidden]));

  const { bytes, changes, blockers } = await convertToPdfA(Buffer.from(await doc.save()), { part: 2 });
  assert.ok(changes.some((c) => /on opening/.test(c)));
  assert.ok(changes.some((c) => /print and be visible/.test(c)));
  assert.equal(blockers.find((b) => b.id === 'javascript'), undefined);
  assert.equal(blockers.find((b) => b.id === 'annotations'), undefined);

  const out = await PDFDocument.load(bytes);
  const annot = out.context.lookup(out.getPages()[0].node.lookup(PDFName.of('Annots'), PDFArray).get(0), PDFDict);
  assert.equal(annot.get(PDFName.of('F')).asNumber(), 4, 'print on, hidden off');
});

test('PDF/A-2 drops attachments; PDF/A-3 keeps them', async () => {
  const withFile = async () => {
    const doc = await PDFDocument.create();
    doc.addPage([300, 300]);
    await doc.attach(Buffer.from('data'), 'data.csv', { mimeType: 'text/csv' });
    return Buffer.from(await doc.save());
  };
  const two = await convertToPdfA(await withFile(), { part: 2 });
  assert.equal(two.droppedAttachments, 1);
  assert.equal((await inventory(two.bytes)).attachments, 0);

  const three = await convertToPdfA(await withFile(), { part: 3 });
  assert.equal(three.droppedAttachments, 0);
  assert.equal((await inventory(three.bytes)).attachments, 1);
  assert.match(new TextDecoder().decode((await PDFDocument.load(three.bytes)).catalog.lookup(PDFName.of('Metadata')).getContents()), /<pdfaid:part>3</);
});

test('an encrypted document is refused rather than silently converted', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([100, 100]);
  doc.context.trailerInfo.Encrypt = doc.context.obj({ Filter: 'Standard' });
  const bytes = Buffer.from(await doc.save());
  await assert.rejects(() => convertToPdfA(bytes, { part: 2 }), /forbids encryption/);
});

test('converted output passes the PDF/A checks it is judged by', async () => {
  const { bytes } = await convertToPdfA(await vectorPdf({ title: 'x' }), { part: 2 });
  const r = judge(await inventory(bytes), 'pdfa');
  const byCheck = byId(r);
  for (const id of ['outputIntent', 'pdfaId', 'xmpFilter', 'fileId', 'javascript', 'encryption']) {
    assert.equal(byCheck[id].status, STATUS.pass, `${id}: ${byCheck[id].detail}`);
  }
});

test('veraPDF reports are read in both the object and array shapes', () => {
  const failed = { ruleSummaries: [
    { ruleStatus: 'FAILED', specification: 'ISO 19005-2:2011', clause: '6.2.11.4.1', testNumber: 1, status: 'failed', failedChecks: 3, description: 'The font programs for all fonts used for rendering within a conforming file shall be embedded' },
    { ruleStatus: 'PASSED', clause: '6.1.2', testNumber: 1, status: 'passed' },
  ] };
  const oldShape = JSON.stringify({ report: { jobs: [{ validationResult: { compliant: false, profileName: 'PDF/A-2B validation profile', details: failed } }] } });
  const newShape = JSON.stringify({ report: { jobs: [{ validationResult: [{ compliant: false, profileName: 'PDF/A-2B validation profile', details: failed }] }] } });
  for (const text of [oldShape, newShape]) {
    const r = parseVeraPdfReport(text);
    assert.equal(r.compliant, false);
    assert.equal(r.profile, 'PDF/A-2B validation profile');
    assert.equal(r.failures.length, 1, 'passed rules are not reported as failures');
    assert.equal(r.failures[0].clause, '6.2.11.4.1');
    assert.equal(r.failures[0].count, 3);
  }
  const ok = parseVeraPdfReport(JSON.stringify({ report: { jobs: [{ validationResult: [{ compliant: true, details: { ruleSummaries: [] } }] }] } }));
  assert.equal(ok.compliant, true);
  assert.deepEqual(ok.failures, []);
});

test('veraPDF errors are surfaced, not mistaken for a pass', () => {
  assert.throws(() => parseVeraPdfReport('not json'), /readable report/);
  assert.throws(() => parseVeraPdfReport(JSON.stringify({ report: { jobs: [] } })), /no results/);
  assert.throws(() => parseVeraPdfReport(JSON.stringify({ report: { jobs: [{ taskException: { message: 'Couldn\'t parse stream' } }] } })), /could not check the file/);
  assert.equal(veraFlavour(2), '2b');
  assert.equal(veraFlavour(3), '3b');
});
