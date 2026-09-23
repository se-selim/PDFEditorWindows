// Bundles the main process' third-party dependencies into electron/vendor/.
//
// The packaged app ships `dist/**`, `electron/**` and package.json only —
// node_modules is explicitly excluded (see package.json > build.files), and the
// main process has no production `dependencies`. Anything electron/ needs at
// runtime therefore has to be pre-bundled into a self-contained CommonJS file
// that lives under electron/.
import { build } from 'esbuild';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

await build({
  entryPoints: [join(root, 'scripts', 'signing-entry.cjs')],
  outfile: join(root, 'electron', 'vendor', 'signing.cjs'),
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  // Electron supplies these; everything else is inlined.
  external: ['electron'],
  legalComments: 'none',
  minify: false,
});

console.log('[bundle-main-deps] electron/vendor/signing.cjs');
