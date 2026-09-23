// The content-stream lexer: it must never mistake data for an operator.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, taggableRegions, wrapRegions } from '../src/core/contentStream.js';

const ops = (s) => tokenize(s).filter((t) => t.type === 'operator').map((t) => t.value);

test('plain operators and operands are separated', () => {
  const t = tokenize('1 0 0 1 60 700 cm /F1 12 Tf');
  assert.deepEqual(t.map((x) => x.type), ['number', 'number', 'number', 'number', 'number', 'number', 'operator', 'name', 'number', 'operator']);
  assert.deepEqual(ops('1 0 0 1 60 700 cm /F1 12 Tf'), ['cm', 'Tf']);
});

test('an operator name inside a literal string is not an operator', () => {
  assert.deepEqual(ops('BT (ET is not the end) Tj ET'), ['BT', 'Tj', 'ET']);
  assert.deepEqual(ops('BT (Do BI ID EI Q) Tj ET'), ['BT', 'Tj', 'ET']);
});

test('escaped and nested parentheses inside a string are handled', () => {
  assert.deepEqual(ops(String.raw`BT (a \) not the end ET) Tj ET`), ['BT', 'Tj', 'ET']);
  assert.deepEqual(ops('BT (outer (inner ET) still) Tj ET'), ['BT', 'Tj', 'ET']);
  assert.deepEqual(ops(String.raw`BT (trailing backslash \\) Tj ET`), ['BT', 'Tj', 'ET']);
});

test('hex strings and dictionaries are not mined for operators', () => {
  assert.deepEqual(ops('BT <455420> Tj ET'), ['BT', 'Tj', 'ET']);
  assert.deepEqual(ops('/P <</MCID 0 /Alt (ET Q)>> BDC ET'), ['BDC', 'ET']);
  const t = tokenize('<</A 1 /B <</C 2>>>> BDC');
  assert.equal(t[0].type, 'dict');
  assert.equal(t[1].value, 'BDC', 'the nested dict closes correctly');
});

test('comments are skipped', () => {
  assert.deepEqual(ops('BT % ET Q Do\n Tj ET'), ['BT', 'Tj', 'ET']);
});

test('arrays are single tokens, including strings inside them', () => {
  const t = tokenize('[(a) -200 (ET)] TJ');
  assert.equal(t[0].type, 'array');
  assert.equal(t[1].value, 'TJ');
  assert.deepEqual(ops('[(a) -200 (ET)] TJ'), ['TJ']);
});

test('inline image data cannot be tokenized as operators', () => {
  const stream = 'q BI /W 2 /H 2 /BPC 8 /CS /G ID \x00BT ET Q Do\xff EI Q';
  assert.deepEqual(ops(stream), ['q', 'Q'], 'only the operators outside the image payload');
  const t = tokenize(stream);
  assert.ok(t.some((x) => x.type === 'inlineImage'));
});

test('negative and decimal numbers are numbers, not operators', () => {
  assert.deepEqual(ops('-1.5 .5 +2 0.0 re'), ['re']);
});

test('text objects are found as taggable regions', () => {
  const s = 'q 1 0 0 1 0 0 cm BT /F1 12 Tf (Hello) Tj ET Q BT (Second) Tj ET';
  const r = taggableRegions(s);
  assert.equal(r.length, 2);
  assert.ok(r.every((x) => x.kind === 'text'));
  assert.equal(s.slice(r[0].start, r[0].end), 'BT /F1 12 Tf (Hello) Tj ET');
  assert.equal(s.slice(r[1].start, r[1].end), 'BT (Second) Tj ET');
});

test('images drawn with Do are found, and forms are not', () => {
  const s = 'q /Img1 Do Q q /Frm1 Do Q';
  const r = taggableRegions(s, { isImage: (n) => n.startsWith('Img') });
  assert.equal(r.length, 1);
  assert.equal(r[0].kind, 'image');
  assert.equal(r[0].name, 'Img1');
  assert.equal(s.slice(r[0].start, r[0].end), '/Img1 Do');
});

test('a Do inside a text object is not treated as a page-level image', () => {
  const s = 'BT /F1 12 Tf (x) Tj /Img1 Do ET';
  const r = taggableRegions(s, { isImage: () => true });
  assert.equal(r.length, 1);
  assert.equal(r[0].kind, 'text', 'the text object wins; nested content is not separately tagged');
});

test('wrapping inserts balanced BDC/EMC without disturbing other offsets', () => {
  const s = 'BT (one) Tj ET BT (two) Tj ET';
  const regions = taggableRegions(s);
  const out = wrapRegions(s, regions, (r, i) => ({ tag: 'P', mcid: i }));

  assert.equal((out.match(/BDC/g) || []).length, 2);
  assert.equal((out.match(/EMC/g) || []).length, 2);
  assert.match(out, /\/P <<\/MCID 0>> BDC[\s\S]*\(one\)[\s\S]*EMC/);
  assert.match(out, /\/P <<\/MCID 1>> BDC[\s\S]*\(two\)[\s\S]*EMC/);
  assert.ok(out.indexOf('(one)') < out.indexOf('(two)'), 'order is preserved');
});

test('wrapping keeps the original operators intact', () => {
  const s = 'q 1 0 0 1 5 5 cm BT /F1 12 Tf (Hi) Tj ET Q';
  const out = wrapRegions(s, taggableRegions(s), (r, i) => ({ tag: 'P', mcid: i }));
  for (const op of ['q', 'cm', 'BT', 'Tf', 'Tj', 'ET', 'Q']) {
    assert.ok(ops(out).includes(op), `${op} survived`);
  }
  assert.equal(ops(out).filter((o) => o === 'BT').length, 1, 'no duplication');
});

test('an empty or operator-free stream produces nothing to tag', () => {
  assert.deepEqual(taggableRegions(''), []);
  assert.deepEqual(taggableRegions('   \n  % just a comment\n'), []);
  assert.equal(wrapRegions('', [], () => ({ tag: 'P', mcid: 0 })), '');
});

test('unbalanced BT without ET does not produce a region or hang', () => {
  assert.deepEqual(taggableRegions('BT (never closed) Tj'), []);
});
