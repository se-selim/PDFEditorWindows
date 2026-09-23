// The accessibility checker, its fixes, and auto-tagging.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFDict, PDFArray, StandardFonts, rgb } from 'pdf-lib';
import {
  auditDocument, setLanguage, setTitle, setDisplayDocTitle,
  autoTag, listFigures, setFigureAlts, SEVERITY,
} from '../src/core/accessibility.js';
import { createFormFields, setTabOrder } from '../src/core/formOps.js';

async function samplePdf({ pages = 1, heading = true } = {}) {
  const doc = await PDFDocument.create();
  const body = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([612, 792]);
    if (heading) p.drawText('Annual Report', { x: 60, y: 720, size: 24, font: bold, color: rgb(0, 0, 0) });
    p.drawText('This is ordinary body text on the page.', { x: 60, y: 680, size: 11, font: body });
    p.drawText('A second body paragraph follows it.', { x: 60, y: 660, size: 11, font: body });
  }
  return Buffer.from(await doc.save());
}

const byId = (report) => Object.fromEntries(report.checks.map((c) => [c.id, c]));

test('an untagged document fails the checks that matter', async () => {
  const report = await auditDocument(await samplePdf());
  const c = byId(report);
  assert.equal(c.tagged.status, SEVERITY.fail);
  assert.equal(c.lang.status, SEVERITY.fail);
  assert.equal(c.title.status, SEVERITY.fail);
  assert.equal(c.displayDocTitle.status, SEVERITY.fail);
  assert.equal(c.figureAlt.status, SEVERITY.skip, 'alt text cannot be judged before tagging');
  assert.ok(report.failed >= 4);
  assert.equal(report.tagged, false);
});

test('each failing check names the fix that resolves it', async () => {
  const c = byId(await auditDocument(await samplePdf()));
  assert.equal(c.tagged.fix, 'autoTag');
  assert.equal(c.lang.fix, 'setLanguage');
  assert.equal(c.title.fix, 'setTitle');
  assert.equal(c.displayDocTitle.fix, 'setDisplayDocTitle');
  for (const check of Object.values(c)) {
    if (check.status === SEVERITY.fail) assert.ok(check.detail, `${check.id} explains itself`);
  }
});

test('setting the language satisfies its check', async () => {
  const fixed = await setLanguage(await samplePdf(), 'en-GB');
  const c = byId(await auditDocument(fixed));
  assert.equal(c.lang.status, SEVERITY.pass);
  assert.match(c.lang.detail, /en-GB/);
  await assert.rejects(() => setLanguage(fixed, '  '), /Choose a language/i);
});

test('setting a title also turns on showing it', async () => {
  const fixed = await setTitle(await samplePdf(), 'Annual Report 2026');
  const c = byId(await auditDocument(fixed));
  assert.equal(c.title.status, SEVERITY.pass);
  assert.equal(c.displayDocTitle.status, SEVERITY.pass, 'a title nobody displays is no help');
  const doc = await PDFDocument.load(fixed);
  assert.equal(doc.getTitle(), 'Annual Report 2026');
});

test('display-doc-title can be toggled on its own', async () => {
  const on = await setDisplayDocTitle(await samplePdf(), true);
  assert.equal(byId(await auditDocument(on)).displayDocTitle.status, SEVERITY.pass);
  const off = await setDisplayDocTitle(on, false);
  assert.equal(byId(await auditDocument(off)).displayDocTitle.status, SEVERITY.fail);
});

test('auto-tagging produces a structure tree the checker accepts', async () => {
  const { bytes, elements, pagesTagged } = await autoTag(await samplePdf({ pages: 2 }));
  assert.equal(pagesTagged, 2);
  assert.ok(elements >= 6, `expected at least 6 tagged elements, got ${elements}`);

  const report = await auditDocument(bytes);
  assert.equal(byId(report).tagged.status, SEVERITY.pass);
  assert.equal(report.tagged, true);
});

test('the tagged file carries the catalog entries a reader looks for', async () => {
  const { bytes } = await autoTag(await samplePdf());
  const doc = await PDFDocument.load(bytes);
  const cat = doc.catalog;

  const root = cat.lookupMaybe(PDFName.of('StructTreeRoot'), PDFDict);
  assert.ok(root, 'StructTreeRoot');
  assert.ok(cat.lookupMaybe(PDFName.of('MarkInfo'), PDFDict), 'MarkInfo');

  const parentTree = root.lookupMaybe(PDFName.of('ParentTree'), PDFDict);
  assert.ok(parentTree, 'ParentTree');
  const nums = parentTree.lookupMaybe(PDFName.of('Nums'), PDFArray);
  assert.ok(nums.size() >= 2, 'the number tree maps at least one page');

  const page = doc.getPages()[0];
  assert.ok(page.node.get(PDFName.of('StructParents')) != null, 'the page points back into the tree');
});

test('headings are distinguished from body text by size', async () => {
  const { bytes } = await autoTag(await samplePdf());
  const doc = await PDFDocument.load(bytes);
  const root = doc.catalog.lookupMaybe(PDFName.of('StructTreeRoot'), PDFDict);
  const docElem = doc.context.lookup(root.lookup(PDFName.of('K'), PDFArray).get(0), PDFDict);
  const kids = docElem.lookup(PDFName.of('K'), PDFArray).asArray()
    .map((r) => doc.context.lookup(r, PDFDict).get(PDFName.of('S')).asString());

  assert.ok(kids.some((k) => k === '/H1' || k === '/H2'), `expected a heading tag, got ${kids.join(' ')}`);
  assert.ok(kids.some((k) => k === '/P'), 'and body paragraphs');
});

test('a document with no heading is all paragraphs, not spurious headings', async () => {
  const { bytes } = await autoTag(await samplePdf({ heading: false }));
  const doc = await PDFDocument.load(bytes);
  const root = doc.catalog.lookupMaybe(PDFName.of('StructTreeRoot'), PDFDict);
  const docElem = doc.context.lookup(root.lookup(PDFName.of('K'), PDFArray).get(0), PDFDict);
  const kids = docElem.lookup(PDFName.of('K'), PDFArray).asArray()
    .map((r) => doc.context.lookup(r, PDFDict).get(PDFName.of('S')).asString());
  assert.ok(kids.length >= 2, `expected tagged paragraphs, got ${kids.length}`);
  assert.ok(kids.every((k) => k === '/P'), `all body text should be /P, got ${kids.join(' ')}`);
});

test('tagging does not change how many pages the document has', async () => {
  const original = await samplePdf({ pages: 3 });
  const { bytes } = await autoTag(original);
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 3);
});

test('form fields without a tooltip are reported, with one fixed by contrast', async () => {
  const base = await samplePdf();
  const { bytes } = await createFormFields(base, [
    { fieldType: 'text', name: 'Described', page: 1, rect: [60, 500, 300, 524], tooltip: 'Your full name' },
    { fieldType: 'text', name: 'Bare', page: 1, rect: [60, 460, 300, 484] },
  ]);
  const c = byId(await auditDocument(bytes));
  assert.equal(c.fieldLabels.status, SEVERITY.fail);
  assert.match(c.fieldLabels.detail, /1 of 2/);
});

test('a document with no form fields passes the field checks', async () => {
  const c = byId(await auditDocument(await samplePdf()));
  assert.equal(c.fieldLabels.status, SEVERITY.pass);
  assert.equal(c.tabOrder.status, SEVERITY.pass);
});

test('a page with fields but no declared tab order is caught', async () => {
  const { bytes } = await createFormFields(await samplePdf(), [
    { fieldType: 'text', name: 'A', page: 1, rect: [60, 500, 300, 524] },
    { fieldType: 'text', name: 'B', page: 1, rect: [60, 460, 300, 484] },
  ]);
  const c = byId(await auditDocument(bytes));
  assert.equal(c.tabOrder.status, SEVERITY.fail, 'widgets were found and the missing /Tabs noticed');
  assert.match(c.tabOrder.detail, /1 page/);

  const ordered = await setTabOrder(bytes, 0, ['A', 'B']);
  assert.equal(byId(await auditDocument(ordered)).tabOrder.status, SEVERITY.pass);
});

test('long documents without bookmarks are a warning, not a failure', async () => {
  const short = byId(await auditDocument(await samplePdf({ pages: 3 })));
  assert.equal(short.bookmarks.status, SEVERITY.pass);
  const long = byId(await auditDocument(await samplePdf({ pages: 12 })));
  assert.equal(long.bookmarks.status, SEVERITY.warn);
});

test('the scanned-page check is skipped rather than guessed without a rendered document', async () => {
  const c = byId(await auditDocument(await samplePdf()));
  assert.equal(c.textLayer.status, SEVERITY.skip);
  assert.match(c.textLayer.detail, /Open the document/i);
});

test('fixing everything gets the report to a clean pass', async () => {
  let bytes = await samplePdf({ pages: 2 });
  const tagResult = await autoTag(bytes);
  assert.ok(tagResult.elements > 0 && tagResult.pagesTagged === 2, 'tagging actually did something');
  bytes = tagResult.bytes;
  bytes = await setLanguage(bytes, 'en-US');
  bytes = await setTitle(bytes, 'Annual Report 2026');

  const figures = await listFigures(bytes);
  if (figures.length) bytes = (await setFigureAlts(bytes, Object.fromEntries(figures.map((f) => [f.index, 'Chart'])))).bytes;

  const report = await auditDocument(bytes);
  const remaining = report.checks.filter((c) => c.status === SEVERITY.fail).map((c) => c.id);
  assert.deepEqual(remaining, [], `still failing: ${remaining.join(', ')}`);
});

test('alternative text round-trips through the structure tree', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 300]);
  // a 1x1 PNG so the page has a real image XObject to tag as a figure
  const png = await doc.embedPng(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ));
  page.drawImage(png, { x: 10, y: 10, width: 100, height: 100 });
  const { bytes } = await autoTag(Buffer.from(await doc.save()));

  const figures = await listFigures(bytes);
  assert.equal(figures.length, 1, 'the drawn image became a tagged figure');
  assert.equal(figures[0].hasAlt, false);

  const { bytes: withAlt, changed } = await setFigureAlts(bytes, { 0: 'A red pixel' });
  assert.equal(changed, 1);
  const after = await listFigures(withAlt);
  assert.equal(after[0].alt, 'A red pixel');
  assert.equal(after[0].hasAlt, true);
  assert.equal(byId(await auditDocument(withAlt)).figureAlt.status, SEVERITY.pass);
});

test('a figure left without alt text fails the check', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 300]);
  const png = await doc.embedPng(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ));
  page.drawImage(png, { x: 10, y: 10, width: 50, height: 50 });
  const { bytes } = await autoTag(Buffer.from(await doc.save()));
  const c = byId(await auditDocument(bytes));
  assert.equal(c.figureAlt.status, SEVERITY.fail);
  assert.match(c.figureAlt.detail, /1 of 1/);
});

test('an empty structure tree is not accepted as a tagged document', async () => {
  // a catalog can claim to be tagged while carrying nothing: the check must
  // count elements, not trust the entry
  const doc = await PDFDocument.load(await samplePdf());
  const ctx = doc.context;
  const root = ctx.obj({ Type: 'StructTreeRoot', K: [], ParentTree: ctx.obj({ Nums: [] }) });
  doc.catalog.set(PDFName.of('StructTreeRoot'), ctx.register(root));
  doc.catalog.set(PDFName.of('MarkInfo'), ctx.obj({ Marked: true }));
  const bytes = Buffer.from(await doc.save());

  const c = byId(await auditDocument(bytes));
  assert.equal(c.tagged.status, SEVERITY.fail);
  assert.match(c.tagged.detail, /no elements|not actually tagged/i);
  assert.equal((await auditDocument(bytes)).tagged, false);
});

test('tagging a document with nothing taggable fails loudly', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 200]);                       // a page with no content at all
  const bytes = Buffer.from(await doc.save());
  await assert.rejects(
    () => autoTag(bytes),
    (e) => e.code === 'NOTHING_TO_TAG' && /no readable text|no content/i.test(e.message),
  );
});

test('the tagged check reports how many elements it found', async () => {
  const { bytes } = await autoTag(await samplePdf());
  const c = byId(await auditDocument(bytes));
  assert.equal(c.tagged.status, SEVERITY.pass);
  assert.match(c.tagged.detail, /\d+ elements?/);
});

test('figures are located on their page by following their marked content', async () => {
  const { locateFigures } = await import('../src/core/accessibility.js');
  const doc = await PDFDocument.create();
  const png = await doc.embedPng(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  doc.addPage([300, 300]).drawImage(png, { x: 10, y: 20, width: 100, height: 50 });
  const p2 = doc.addPage([300, 300]);
  p2.drawText('Caption', { x: 20, y: 250, size: 12, font: await doc.embedFont(StandardFonts.Helvetica) });
  p2.drawImage(png, { x: 150, y: 100, width: 80, height: 120 });
  const { bytes } = await autoTag(Buffer.from(await doc.save()));
  const located = await locateFigures(bytes);
  assert.equal(located.length, 2);
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 0.01);
  assert.equal(located[0].page, 1);
  assert.ok(near(located[0].rect, [10, 20, 110, 70]), JSON.stringify(located[0]));
  assert.equal(located[1].page, 2);
  assert.ok(near(located[1].rect, [150, 100, 230, 220]), JSON.stringify(located[1]));
});
