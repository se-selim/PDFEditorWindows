// Heading/list detection and the text export formats built on it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { toMarkdown, toPlainText, toHtml, toRtf } from '../src/core/textExport.js';

const page = [
  { text: 'Quarterly Report', size: 24, x: 0, y: 700 },
  { text: 'Overview', size: 16, x: 0, y: 660 },
  { text: 'Revenue grew', size: 11, x: 0, y: 640 },
  { text: 'across all regions.', size: 11, x: 0, y: 625 },
  { text: '• First bullet', size: 11, x: 0, y: 600 },
  { text: '2. Second item', size: 11, x: 0, y: 585 },
];

test('markdown gets headings, joined paragraphs and bullets', () => {
  const md = toMarkdown([page]);
  assert.match(md, /^# Quarterly Report/m);
  assert.match(md, /^## Overview/m);
  assert.match(md, /Revenue grew across all regions\./, 'consecutive body lines join into one paragraph');
  assert.match(md, /^- First bullet/m);
  assert.match(md, /^- Second item/m, 'numbered markers are normalised');
});

test('page breaks separate pages in markdown', () => {
  assert.match(toMarkdown([page, page]), /\n---\n/);
  assert.doesNotMatch(toMarkdown([page, page], { pageBreaks: false }), /\n---\n/);
});

test('html escapes markup found in the document text', () => {
  const html = toHtml([[{ text: '<script>alert(1)</script>', size: 11, x: 0, y: 0 }]], 'T');
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
});

test('rtf escapes braces, backslashes and non-ASCII', () => {
  const rtf = toRtf([[{ text: 'a{b}c\\d — é', size: 11, x: 0, y: 0 }]]);
  assert.match(rtf, /^\{\\rtf1/);
  assert.match(rtf, /a\\\{b\\\}c\\\\d/);
  assert.match(rtf, /\\u8212\?/, 'em dash becomes a unicode escape');
  assert.ok(rtf.endsWith('}'));
});

test('plain text keeps every line', () => {
  const txt = toPlainText([page]);
  for (const line of page) assert.ok(txt.includes(line.text));
});
