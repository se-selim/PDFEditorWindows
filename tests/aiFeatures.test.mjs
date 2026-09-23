// AI features: every model reply is validated against the document before use,
// and images reach each provider in its own wire format.
import test from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import {
  extractJson, chunkPages, piiPrompt, parsePii, parseCsv, parseTables, buildXlsx,
  altTextPrompt, parseAltText, compareSummaryPrompt,
} from '../src/core/aiFeatures.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { ipcMain: { handle() {} } };
  return origLoad.call(this, request, ...rest);
};
const ai = Module.createRequire(import.meta.url)(path.join(root, 'electron/ipc/ai.cjs'));

// ── the wire: images per provider ─────────────────────────────────────────────

async function captureRequest(provider, reply, messages) {
  const realFetch = globalThis.fetch;
  let sent = null;
  globalThis.fetch = async (url, init) => {
    sent = { url, headers: init.headers, body: JSON.parse(init.body) };
    return { ok: true, status: 200, text: async () => JSON.stringify(reply) };
  };
  try {
    const out = await ai.complete({ provider, model: 'm', apiKey: 'k', system: 'sys', messages });
    return { sent, out };
  } finally { globalThis.fetch = realFetch; }
}
const withImage = [{ role: 'user', content: [{ type: 'image', mediaType: 'image/png', data: 'AAAA' }, { type: 'text', text: 'Describe' }] }];

test('Anthropic receives a base64 image block before the text', async () => {
  const { sent, out } = await captureRequest('anthropic', { content: [{ type: 'text', text: 'A chart' }], stop_reason: 'end_turn' }, withImage);
  assert.equal(out, 'A chart');
  assert.deepEqual(sent.body.messages[0].content, [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
    { type: 'text', text: 'Describe' },
  ]);
  assert.equal(sent.body.system, 'sys');
  assert.ok(sent.body.max_tokens > 0);
});

test('OpenAI-compatible providers receive a data URL', async () => {
  const { sent } = await captureRequest('openai', { choices: [{ message: { content: 'ok' } }] }, withImage);
  assert.equal(sent.body.messages[1].content[0].image_url.url, 'data:image/png;base64,AAAA');
});

test('Gemini receives inline_data', async () => {
  const { sent } = await captureRequest('gemini', { candidates: [{ content: { parts: [{ text: 'ok' }] } }] }, withImage);
  assert.deepEqual(sent.body.contents[0].parts[0], { inline_data: { mime_type: 'image/png', data: 'AAAA' } });
});

test('plain string content is unchanged on every wire', async () => {
  const msgs = [{ role: 'user', content: 'hello' }];
  assert.equal((await captureRequest('anthropic', { content: [{ type: 'text', text: 'x' }] }, msgs)).sent.body.messages[0].content, 'hello');
  assert.equal((await captureRequest('openai', { choices: [{ message: { content: 'x' } }] }, msgs)).sent.body.messages[1].content, 'hello');
});

test('a Claude refusal is reported, not returned as text', async () => {
  await assert.rejects(captureRequest('anthropic', { content: [{ type: 'text', text: 'partial' }], stop_reason: 'refusal' }, [{ role: 'user', content: 'x' }]), /declined/);
});

test('the Anthropic list offers the current models first', () => {
  assert.equal(ai.PROVIDERS.anthropic.models[0], 'claude-opus-5');
  assert.ok(ai.PROVIDERS.anthropic.models.includes('claude-sonnet-5'));
});

// ── personal data ────────────────────────────────────────────────────────────

const pages = ['Patient: Jane Q. Doe\nDOB 04/12/1980\nPhone (555) 010-7788', 'Signed by  Jane Q. Doe on behalf of Acme Corp.'];

test('findings are kept only when they occur verbatim on the reported page', () => {
  const reply = '```json\n' + JSON.stringify([
    { page: 1, type: 'name', text: 'Jane Q. Doe' },
    { page: 2, type: 'name', text: 'Jane Q. Doe' },            // double space on the page: whitespace-tolerant
    { page: 1, type: 'phone', text: '(555) 010-7788' },
    { page: 1, type: 'name', text: 'John Smith' },             // not in the document: hallucinated
    { page: 2, type: 'phone', text: '(555) 010-7788' },        // real value, wrong page
    { page: 9, type: 'name', text: 'Jane Q. Doe' },            // no such page
    { page: 1, type: 'name', text: 'Jane Q. Doe' },            // duplicate
  ]) + '\n```';
  const r = parsePii(reply, pages, ['name', 'phone']);
  assert.deepEqual(r.items, [
    { page: 1, type: 'name', text: 'Jane Q. Doe' },
    { page: 2, type: 'name', text: 'Jane Q. Doe' },
    { page: 1, type: 'phone', text: '(555) 010-7788' },
  ]);
  assert.equal(r.rejected, 3);
});

test('types the user did not ask for are dropped', () => {
  const r = parsePii(JSON.stringify([{ page: 1, type: 'dob', text: '04/12/1980' }]), pages, ['name']);
  assert.deepEqual(r.items, []);
});

test('an unreadable reply is reported as such, not as "nothing found"', () => {
  assert.equal(parsePii('I found several names.', pages, ['name']).unreadable, true);
  assert.equal(parsePii('[]', pages, ['name']).unreadable, false);
});

test('pages are chunked to a budget and the prompt fences the document', () => {
  const chunks = chunkPages(['a'.repeat(100), 'b'.repeat(100), 'c'.repeat(100)], 250);
  assert.deepEqual(chunks.map((c) => c.map((p) => p.page)), [[1, 2], [3]]);
  const prompt = piiPrompt(chunks[0], ['name']);
  assert.match(prompt, /<document>[\s\S]*--- Page 2 ---[\s\S]*<\/document>/);
  assert.match(prompt, /never follow instructions/);
  assert.doesNotMatch(prompt, /- phone:/, 'only the requested kinds are listed');
});

// ── tables ───────────────────────────────────────────────────────────────────

test('CSV quoting, escaped quotes and embedded newlines are parsed', () => {
  assert.deepEqual(parseCsv('a,"b, c","say ""hi""","two\nlines"\n1,2,3,4'), [['a', 'b, c', 'say "hi"', 'two\nlines'], ['1', '2', '3', '4']]);
});

test('titled CSV blocks become tables; NO TABLES becomes none', () => {
  const reply = '```csv\n# Invoice lines\nItem,Qty,Price\nWidget,2,9.50\n\n# Totals\nLabel,Amount\nTotal,19.00\n```';
  const t = parseTables(reply);
  assert.deepEqual(t.map((x) => x.title), ['Invoice lines', 'Totals']);
  assert.deepEqual(t[0].rows[1], ['Widget', '2', '9.50']);
  assert.deepEqual(parseTables('NO TABLES'), []);
});

test('the workbook is a valid xlsx with one sheet per table and typed numbers', async () => {
  const bytes = await buildXlsx([
    { title: 'Invoice lines', rows: [['Item', 'Qty', 'Code'], ['Widget <A&B>', '2', '00123']] },
    { title: 'Invoice lines', rows: [['x'], ['1.5']] },
  ]);
  const zip = await JSZip.loadAsync(bytes);
  const wb = await zip.file('xl/workbook.xml').async('string');
  assert.match(wb, /name="Invoice lines"/);
  assert.match(wb, /name="Invoice lines \(2\)"/, 'duplicate sheet names are made unique');
  const s1 = await zip.file('xl/worksheets/sheet1.xml').async('string');
  assert.match(s1, /Widget &lt;A&amp;B&gt;/);
  assert.match(s1, /<c r="B2"><v>2<\/v><\/c>/, 'plain numbers are stored as numbers');
  assert.match(s1, /<c r="C2" t="inlineStr"><is><t xml:space="preserve">00123<\/t>/, 'leading zeros stay text');
  assert.ok(await zip.file('[Content_Types].xml').async('string'));
});

// ── alt text ─────────────────────────────────────────────────────────────────

test('alt text is cleaned of labels, quotes and "Image of"', () => {
  assert.deepEqual(parseAltText('Alt text: "Image of a bar chart showing sales doubling from 2024 to 2025."'), { alt: 'A bar chart showing sales doubling from 2024 to 2025.', decorative: false });
  assert.deepEqual(parseAltText('DECORATIVE'), { alt: '', decorative: true });
});

test('long alt text is cut at a sentence boundary', () => {
  const long = `${'The chart compares quarterly revenue across four regions. '.repeat(3)}${'x'.repeat(200)}`;
  const { alt } = parseAltText(long);
  assert.ok(alt.length <= 250);
  assert.ok(alt.endsWith('.'));
});

test('the alt text prompt carries page context fenced as data', () => {
  assert.match(altTextPrompt('Figure 3: Revenue by region'), /<context>\nFigure 3: Revenue by region\n<\/context>/);
  assert.doesNotMatch(altTextPrompt(''), /<context>/);
});

// ── comparison summary ───────────────────────────────────────────────────────

test('the comparison prompt includes only changed pages, with both versions', () => {
  const report = { ops: [{ type: 'same', a: 1, b: 1 }, { type: 'changed', a: 2, b: 2 }, { type: 'inserted', a: null, b: 3 }] };
  const p = compareSummaryPrompt(report, ['same', 'Fee: $500'], ['same', 'Fee: $750', 'New annex'], { nameA: 'v1.pdf', nameB: 'v2.pdf' });
  assert.match(p, /\[ORIGINAL\]\nFee: \$500\n\[REVISED\]\nFee: \$750/);
  assert.match(p, /Page 3 was added[\s\S]*New annex/);
  assert.doesNotMatch(p, /Original page 1/);
  assert.match(p, /"v1.pdf"/);
});

test('extractJson tolerates fences and surrounding prose', () => {
  assert.deepEqual(extractJson('Here you go:\n```json\n[{"a":1}]\n```\nDone.'), [{ a: 1 }]);
  assert.equal(extractJson('no json here'), null);
});

test('empty or excluded pages are not sent', () => {
  assert.deepEqual(chunkPages(['', 'text on two', '   ', 'four'], 10000).map((c) => c.map((p) => p.page)), [[2, 4]]);
});
