// Copies runtime assets that must be served unhashed next to the app bundle:
//   - pdf.js cmaps + standard fonts (needed for CJK / non-embedded fonts)
//   - tesseract.js worker + core (OCR) — the core loads its .wasm by sibling name
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const pub = join(root, 'public');

function copy(from, to) {
  if (!existsSync(from)) { console.warn(`[copy-assets] missing ${from}`); return; }
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true, force: true });
}

copy(join(nm, 'pdfjs-dist', 'cmaps'), join(pub, 'pdfjs', 'cmaps'));
copy(join(nm, 'pdfjs-dist', 'standard_fonts'), join(pub, 'pdfjs', 'standard_fonts'));
copy(join(nm, 'pdfjs-dist', 'wasm'), join(pub, 'pdfjs', 'wasm'));
copy(join(nm, 'tesseract.js', 'dist', 'worker.min.js'), join(pub, 'tess', 'worker.min.js'));
for (const f of ['tesseract-core-lstm.js', 'tesseract-core-lstm.wasm', 'tesseract-core-lstm.wasm.js',
                 'tesseract-core-relaxedsimd-lstm.js', 'tesseract-core-relaxedsimd-lstm.wasm', 'tesseract-core-relaxedsimd-lstm.wasm.js']) {
  copy(join(nm, 'tesseract.js-core', f), join(pub, 'tess', f));
}
console.log('[copy-assets] done');
