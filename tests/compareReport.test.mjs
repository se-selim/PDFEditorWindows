// Whole-document comparison: page alignment, per-page diffs and the report.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pageSimilarity, alignPages, compareDocuments, reportHtml } from '../src/core/compareReport.js';

const P = (n) => `This is page number ${['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'][n - 1]} of the agreement between the parties covering scope terms payment and termination clause ${n}`;
const doc = (n) => Array.from({ length: n }, (_, i) => P(i + 1));
const types = (ops) => ops.map((o) => o.type);

test('similarity is 1 for equal text, 0 for disjoint text, and ignores case and punctuation', () => {
  assert.equal(pageSimilarity('Hello, World!', 'hello world'), 1);
  assert.equal(pageSimilarity('alpha beta', 'gamma delta'), 0);
  assert.equal(pageSimilarity('', ''), 1, 'two blank pages are alike');
  assert.equal(pageSimilarity('text', ''), 0);
  const s = pageSimilarity('the quick brown fox', 'the quick brown dog');
  assert.ok(s > 0.7 && s < 1);
});

test('identical documents align page for page', () => {
  const r = compareDocuments(doc(4), doc(4));
  assert.deepEqual(types(r.ops), ['same', 'same', 'same', 'same']);
  assert.equal(r.summary.identical, true);
});

test('a page inserted near the front is one insertion, not every page changed', () => {
  const b = doc(5);
  b.splice(1, 0, 'A completely new cover letter from counsel explaining the amendments in detail');
  const r = compareDocuments(doc(5), b);
  assert.deepEqual(types(r.ops), ['same', 'inserted', 'same', 'same', 'same', 'same']);
  assert.equal(r.ops[1].b, 2);
  assert.equal(r.summary.inserted, 1);
  assert.equal(r.summary.changed, 0);
});

test('a deleted page is one deletion, and later pages still pair up', () => {
  const b = doc(5);
  b.splice(2, 1);
  const r = compareDocuments(doc(5), b);
  assert.deepEqual(types(r.ops), ['same', 'same', 'deleted', 'same', 'same']);
  assert.deepEqual(r.ops.map((o) => [o.a, o.b]), [[1, 1], [2, 2], [3, null], [4, 3], [5, 4]]);
});

test('an edited page is changed, with its word counts', () => {
  const b = doc(3);
  b[1] = b[1].replace('payment and termination', 'payment within thirty days and termination');
  const r = compareDocuments(doc(3), b);
  assert.deepEqual(types(r.ops), ['same', 'changed', 'same']);
  assert.equal(r.ops[1].added, 3);
  assert.equal(r.ops[1].removed, 0);
  assert.equal(r.summary.wordsAdded, 3);
});

test('a replaced page is a deletion plus an insertion, not a bogus pairing', () => {
  const b = doc(3);
  b[1] = 'Entirely unrelated schedule of equipment serial numbers and asset tags for the warehouse';
  const r = compareDocuments(doc(3), b);
  assert.equal(r.summary.changed, 0);
  assert.equal(r.summary.deleted, 1);
  assert.equal(r.summary.inserted, 1);
});

test('whitespace-only differences count as unchanged', () => {
  const b = doc(2);
  b[0] = b[0].replace(/ /g, '   ');
  assert.deepEqual(types(compareDocuments(doc(2), b).ops), ['same', 'same']);
});

test('empty documents on either side are handled', () => {
  assert.deepEqual(types(alignPages([], doc(2))), ['inserted', 'inserted']);
  assert.deepEqual(types(alignPages(doc(2), [])), ['deleted', 'deleted']);
  assert.deepEqual(alignPages([], []), []);
});

test('the HTML report escapes content and summarises changes', () => {
  const b = doc(3);
  b[1] = b[1].replace('scope', 'scope <script>alert(1)</script>');
  const html = reportHtml(compareDocuments(doc(3), b), { nameA: 'v1 & draft.pdf', nameB: 'v2.pdf' });
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /v1 &amp; draft\.pdf/);
  assert.ok(!html.includes('<script>alert'), 'document text cannot inject markup');
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<b>1<\/b>pages changed/);
  assert.match(html, /not detected/, 'the text-only limitation is stated in the report');
});

test('an identical comparison says so in the report', () => {
  assert.match(reportHtml(compareDocuments(doc(2), doc(2))), /text of the two documents is identical/);
});
