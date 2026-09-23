// Visual (pixel) comparison of rendered pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { diffImages, hasVisualChange } from '../src/core/visualDiff.js';

const blank = (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) });
function fill(img, x0, y0, w, h, [r, g, b, a = 255]) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    const i = (y * img.width + x) * 4;
    img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; img.data[i + 3] = a;
  }
  return img;
}

test('identical pages show no change', () => {
  const a = fill(blank(200, 100), 10, 10, 50, 20, [0, 0, 0]);
  const b = fill(blank(200, 100), 10, 10, 50, 20, [0, 0, 0]);
  const d = diffImages(a, b);
  assert.equal(d.changedPixels, 0);
  assert.deepEqual(d.boxes, []);
  assert.equal(hasVisualChange(d), false);
});

test('an added shape is reported as one box around it', () => {
  const a = blank(200, 100);
  const b = fill(blank(200, 100), 40, 30, 60, 20, [200, 0, 0]);
  const d = diffImages(a, b);
  assert.equal(d.boxes.length, 1);
  const [x, y, w, h] = d.boxes[0];
  assert.ok(x <= 40 && y <= 30 && x + w >= 100 && y + h >= 50, JSON.stringify(d.boxes));
  assert.ok(w <= 60 + 16 && h <= 20 + 16, 'box stays close to the change');
});

test('two separate changes are two boxes', () => {
  const a = blank(300, 100);
  const b = fill(fill(blank(300, 100), 10, 10, 20, 20, [0, 0, 0]), 250, 60, 20, 20, [0, 0, 255]);
  assert.equal(diffImages(a, b).boxes.length, 2);
});

test('anti-aliasing noise and faint shifts are ignored', () => {
  const a = fill(blank(200, 100), 20, 20, 100, 1, [120, 120, 120]);
  const b = fill(blank(200, 100), 20, 20, 100, 1, [135, 135, 135]);   // slightly different grey
  fill(b, 150, 70, 1, 1, [0, 0, 0]);                                    // a single stray pixel
  const d = diffImages(a, b);
  assert.deepEqual(d.boxes, []);
});

test('transparent pixels are compared as if on white paper', () => {
  const a = blank(50, 50);
  const b = fill(blank(50, 50), 0, 0, 50, 50, [0, 0, 0, 0]);   // fully transparent black = white page
  assert.equal(diffImages(a, b).changedPixels, 0);
});

test('a page that grew shows the new area as changed', () => {
  const a = fill(blank(100, 100), 0, 0, 100, 100, [0, 0, 0]);
  const b = fill(blank(100, 140), 0, 0, 100, 140, [0, 0, 0]);
  const d = diffImages(a, b);
  assert.equal(d.height, 140);
  assert.equal(d.boxes.length, 1);
  assert.equal(d.boxes[0][1], 96, 'the changed band starts where the shorter page ended (cell-aligned)');
});
