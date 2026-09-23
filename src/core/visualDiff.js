// Visual comparison of two rendered pages.
//
// The text diff misses everything that is not text: a moved logo, a changed
// chart, a signature, a stamp, a table border. This compares the rendered
// pixels instead and reports the changed regions as boxes.
//
// Rendering the same page twice is not pixel-identical at glyph edges, so a
// pixel only counts as changed when its colour moves clearly (threshold), and a
// region only counts when enough changed pixels cluster in it (cell/minPixels).

/**
 * Compare two RGBA images ({ data, width, height }, e.g. ImageData). Pixels
 * outside a smaller image count as white, so a page that grew shows the new
 * area as changed.
 *
 * Returns { width, height, changedPixels, ratio, boxes: [[x, y, w, h]] } with
 * boxes in pixel coordinates of the larger image.
 */
export function diffImages(a, b, { threshold = 60, cell = 8, minPixels = 4 } = {}) {
  const width = Math.max(a.width, b.width), height = Math.max(a.height, b.height);
  const cols = Math.ceil(width / cell), rows = Math.ceil(height / cell);
  const counts = new Uint16Array(cols * rows);
  let changedPixels = 0;

  // colour of a pixel composited over white, as r+g+b
  const px = (img, x, y, out) => {
    if (x >= img.width || y >= img.height) { out[0] = out[1] = out[2] = 255; return; }
    const i = (y * img.width + x) * 4, al = img.data[i + 3] / 255;
    out[0] = img.data[i] * al + 255 * (1 - al);
    out[1] = img.data[i + 1] * al + 255 * (1 - al);
    out[2] = img.data[i + 2] * al + 255 * (1 - al);
  };
  const pa = [0, 0, 0], pb = [0, 0, 0];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      px(a, x, y, pa); px(b, x, y, pb);
      if (Math.abs(pa[0] - pb[0]) + Math.abs(pa[1] - pb[1]) + Math.abs(pa[2] - pb[2]) > threshold) {
        changedPixels++;
        counts[Math.floor(y / cell) * cols + Math.floor(x / cell)]++;
      }
    }
  }

  // group changed cells (8-connected) into boxes
  const hot = (c) => counts[c] >= minPixels;
  const seen = new Uint8Array(cols * rows);
  const boxes = [];
  for (let start = 0; start < counts.length; start++) {
    if (seen[start] || !hot(start)) continue;
    let minC = cols, minR = rows, maxC = -1, maxR = -1;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const c = stack.pop();
      const r = Math.floor(c / cols), col = c % cols;
      minC = Math.min(minC, col); maxC = Math.max(maxC, col);
      minR = Math.min(minR, r); maxR = Math.max(maxR, r);
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const nr = r + dr, nc = col + dc;
          if (nr < 0 || nc < 0 || nr >= rows || nc >= cols) continue;
          const n = nr * cols + nc;
          if (!seen[n] && hot(n)) { seen[n] = 1; stack.push(n); }
        }
      }
    }
    const x = minC * cell, y = minR * cell;
    boxes.push([x, y, Math.min(width, (maxC + 1) * cell) - x, Math.min(height, (maxR + 1) * cell) - y]);
  }
  return { width, height, changedPixels, ratio: changedPixels / Math.max(1, width * height), boxes };
}

/** True when a diff shows a change worth pointing at. */
export const hasVisualChange = (d) => d.boxes.length > 0;
