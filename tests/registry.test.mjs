// The tool registry drives the All Tools launcher, the ribbon and the menu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS, CATEGORIES } from '../src/tools/registry.js';
import { PRO_FEATURES } from '../src/core/license.js';

test('tool ids are unique', () => {
  const ids = TOOLS.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('every tool belongs to a declared category', () => {
  const cats = new Set(CATEGORIES.map((c) => c[0]));
  for (const t of TOOLS) assert.ok(cats.has(t.category), `${t.id} has category ${t.category}`);
});

test('every Pro gate names a real feature with a pitch', () => {
  for (const t of TOOLS.filter((x) => x.pro)) {
    assert.ok(PRO_FEATURES[t.pro], `${t.id} gates on unknown feature ${t.pro}`);
    assert.ok(PRO_FEATURES[t.pro].pitch.length > 20);
  }
});

test('opening, saving and page management stay free', () => {
  const free = ['merge', 'split', 'crop', 'signature', 'stamp', 'formFill', 'unlock', 'imagesToPdf', 'webpage', 'markdown', 'exportImages', 'qr', 'passwordGen', 'blankPage', 'metadata', 'bookmarks'];
  for (const id of free) {
    const t = TOOLS.find((x) => x.id === id);
    assert.ok(t, `${id} is missing from the registry`);
    assert.equal(t.pro, undefined, `${id} must stay free`);
  }
});

test('the paid tools match the macOS edition', () => {
  const pro = new Set(TOOLS.filter((t) => t.pro).map((t) => t.id));
  for (const id of ['compress', 'pageLayout', 'overlay', 'convert', 'wordExport', 'headerFooter', 'encrypt', 'webOptimize', 'repair', 'ocr', 'invoice', 'aiAssistant', 'aiTools', 'compare', 'batch']) {
    assert.ok(pro.has(id), `${id} should require Pro`);
  }
});

test('each tool has an action and display text', () => {
  for (const t of TOOLS) {
    assert.equal(typeof t.run, 'function', `${t.id} needs a run()`);
    assert.ok(t.name && t.subtitle && t.icon, `${t.id} needs display text`);
  }
});
