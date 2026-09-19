// Refuses to build a distributable installer while the development licence
// public key is still embedded (mirrors the macOS build-dmg.sh guard).
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../electron/ipc/license.cjs', import.meta.url), 'utf8');
const pub = src.match(/const PUBLIC_KEY_BASE64 = '([^']+)'/)?.[1];
const dev = src.match(/const DEV_PUBLIC_KEY = '([^']+)'/)?.[1];
if (!pub || pub === dev) {
  console.error('\n✖ Release build refused: electron/ipc/license.cjs still contains the DEVELOPMENT public key.');
  console.error('  Run `npm run license:genkey`, paste the public key into PUBLIC_KEY_BASE64, and retry.');
  console.error('  (Use `npm run dist:win:unsigned` for a test installer.)\n');
  process.exit(1);
}
console.log('✓ production licence key embedded');
