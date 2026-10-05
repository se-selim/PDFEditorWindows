// Recipes: saved multi-step actions run on one file or a batch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { STEPS, newStep, validateRecipe, runRecipe, outputName, fillTokens, BUILT_IN_RECIPES } from '../src/core/recipes.js';
import { countBates } from '../src/core/bates.js';

const FONT_DIR = new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url);
const services = { loadFont: async (f) => readFileSync(new URL(f, FONT_DIR)) };

async function doc(pages = 2, title = 'Contract') {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) d.addPage([612, 792]).drawText(`${title} page ${i + 1}`, { x: 72, y: 700, size: 14, font });
  return d.save();
}
const recipe = (name, ...types) => ({ name, steps: types.map((t) => (typeof t === 'string' ? newStep(t) : t)) });

test('every step declares defaults for all its parameters', () => {
  for (const [type, def] of Object.entries(STEPS)) {
    const s = newStep(type);
    for (const p of def.params) assert.ok(p.key in s.params, `${type}.${p.key}`);
    assert.ok(def.label && def.icon, type);
  }
});

test('the built-in recipes are all valid', () => {
  for (const r of BUILT_IN_RECIPES) assert.deepEqual(validateRecipe(r).errors, [], r.name);
});

test('order rules: PDF/A after page changes, web optimization last', () => {
  assert.match(validateRecipe(recipe('x', 'pdfa', 'watermark')).errors.join(), /must come after every step that changes the pages/);
  assert.match(validateRecipe(recipe('x', 'linearize', 'compress')).errors.join(), /must be the last step/);
  assert.deepEqual(validateRecipe(recipe('x', 'watermark', 'pdfa', 'compress', 'linearize')).errors, []);
  assert.match(validateRecipe(recipe('', 'watermark')).errors.join(), /name/);
  assert.match(validateRecipe(recipe('x')).errors.join(), /at least one step/);
  assert.match(validateRecipe(recipe('x', 'bates', 'pageNumbers')).warnings.join(), /overlap/);
});

test('an invalid recipe refuses to run', async () => {
  await assert.rejects(runRecipe(await doc(), recipe('x', 'linearize', 'watermark')), /last step/);
});

test('Bates numbering continues from one file to the next in a batch', async () => {
  const r = recipe('Production', { type: 'bates', params: { prefix: 'ACME', start: 100, digits: 4, position: 'bottom-right' } });
  const state = {};
  const a = await runRecipe(await doc(3), r, { fileName: 'a.pdf', state });
  const b = await runRecipe(await doc(2), r, { fileName: 'b.pdf', state });
  assert.equal(state.batesNext, 105);
  assert.match(a.notes.join(), /ACME0100/);
  assert.match(b.notes.join(), /ACME0103/);
  assert.equal(await countBates(b.bytes), 2);
});

test('a multi-step recipe runs every step in order and reports what it did', async () => {
  const r = recipe('Archive', { type: 'metadata', params: { title: '{filename} (archived)', author: 'Records' } }, 'watermark', 'pdfa');
  const steps = [];
  const out = await runRecipe(await doc(1), r, { fileName: 'Lease 2026.pdf', services, onStep: (i, label) => steps.push(label) });
  assert.deepEqual(steps, ['Set document properties', 'Add watermark', 'Convert to PDF/A']);
  const d = await PDFDocument.load(out.bytes, { updateMetadata: false });
  assert.equal(d.getTitle(), 'Lease 2026 (archived)');
  assert.equal(d.getAuthor(), 'Records');
  assert.match(out.notes.join(), /Converted to PDF\/A-2b/);
  assert.deepEqual(out.warnings, []);
});

test('a failing step names itself; missing services are explained', async () => {
  await assert.rejects(runRecipe(await doc(), recipe('x', 'compress')), /Compress \(lossless\): qpdf is not available/);
  await assert.rejects(runRecipe(await doc(), recipe('x', 'ocr')), /OCR is not available/);
});

test('services are used when present', async () => {
  const calls = [];
  const fake = {
    ocr: async (bytes, opts) => { calls.push(['ocr', opts.lang, opts.skipText]); return { bytes, pages: 2 }; },
    compress: async (bytes) => { calls.push(['compress']); return bytes.slice(0, bytes.length - 1); },
    linearize: async (bytes) => { calls.push(['linearize']); return bytes; },
  };
  const out = await runRecipe(await doc(), recipe('x', 'ocr', 'compress', 'linearize'), { services: fake });
  assert.deepEqual(calls, [['ocr', 'eng', true], ['compress'], ['linearize']]);
  assert.match(out.notes.join(), /OCR: added searchable text to 2 pages/);
});

test('output names and tokens', () => {
  assert.equal(outputName('Report.PDF', { name: 'Publish to web' }), 'Report-publish-to-web.pdf');
  assert.equal(outputName('Report.pdf', { name: 'x', suffix: '-web' }), 'Report-web.pdf');
  assert.equal(fillTokens('{filename}', { fileName: 'A b.pdf' }), 'A b');
  assert.match(fillTokens('{date}', {}), /^\d{4}-\d{2}-\d{2}$/);
});
