// Pure helpers used across the renderer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePageRange, formatBytes, hexToRgb, rgbToHex, stripExt, baseName, PAGE_SIZES } from '../src/core/util.js';

test('page ranges expand, clamp and de-duplicate', () => {
  assert.deepEqual(parsePageRange('1-3', 10), [1, 2, 3]);
  assert.deepEqual(parsePageRange('1, 3, 2', 10), [1, 2, 3]);
  assert.deepEqual(parsePageRange('2-4, 3-5', 10), [2, 3, 4, 5]);
  assert.deepEqual(parsePageRange('8-', 10), [8, 9, 10]);
  assert.deepEqual(parsePageRange('-3', 10), [1, 2, 3]);
  assert.deepEqual(parsePageRange('5-100', 6), [5, 6], 'clamps past the last page');
  assert.deepEqual(parsePageRange('0', 6), [], 'page 0 does not exist');
  assert.deepEqual(parsePageRange('', 6), []);
  assert.deepEqual(parsePageRange('abc', 6), []);
});

test('byte sizes are human readable', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.00 MB');
  assert.equal(formatBytes(null), '—');
});

test('colours round-trip through hex', () => {
  const c = hexToRgb('#ff8000');
  assert.equal(Math.round(c.r * 255), 255);
  assert.equal(Math.round(c.g * 255), 128);
  assert.equal(Math.round(c.b * 255), 0);
  assert.equal(rgbToHex(c.r, c.g, c.b), '#ff8000');
  assert.deepEqual(hexToRgb('#fff'), hexToRgb('#ffffff'), 'three-digit hex expands');
});

test('file name helpers cope with both path separators', () => {
  assert.equal(baseName('C:\\Users\\me\\Report.pdf'), 'Report.pdf');
  assert.equal(baseName('/home/me/Report.pdf'), 'Report.pdf');
  assert.equal(stripExt('Report.final.pdf'), 'Report.final');
});

test('standard page sizes are in PDF points', () => {
  assert.deepEqual(PAGE_SIZES.Letter, [612, 792]);
  assert.equal(Math.round(PAGE_SIZES.A4[0]), 595);
});
