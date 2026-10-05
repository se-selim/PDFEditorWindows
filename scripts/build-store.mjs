import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createStoreConfig, readIdentity, testIdentity, root, checkHelpers } from './store-config.mjs';

try {
  const args = process.argv.slice(2);
  if (args.some((arg) => !['--test', '--check'].includes(arg))) throw new Error('Supported options: --test (not for submission), --check (preflight only).');
  const test = args.includes('--test');
  const identity = test ? testIdentity : readIdentity();
  checkHelpers();
  if (!test) execFileSync(process.execPath, ['scripts/check-release.mjs'], { cwd: root, stdio: 'inherit' });
  const config = createStoreConfig(identity, { test });
  if (args.includes('--check')) {
    console.log('Store preflight passed' + (test ? ' (TEST identity/development key; not a submission build).' : '.'));
  } else {
    if (process.platform !== 'win32') throw new Error('Build the Store package on Windows.');
    execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/generate-store-assets.ps1'], { cwd: root, stdio: 'inherit', windowsHide: true });
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], { cwd: root, stdio: 'inherit', env });
    // Store uploads are unsigned; Microsoft signs after certification. Do not
    // accidentally use a website certificate with a different publisher DN.
    for (const key of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD', 'CSC_NAME']) delete process.env[key];
    process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
    const { build, Platform, Arch } = await import('electron-builder');
    // Passing a config object makes electron-builder merge package.json arrays,
    // duplicating helper copies. A complete config file replaces that baseline.
    const configPath = path.join(root, 'release', test ? 'store-config-test.json' : 'store-config.json');
    mkdirSync(path.dirname(configPath), { recursive: true });
    writeFileSync(configPath, JSON.stringify(config, null, 2));
    await build({ projectDir: root, config: configPath, targets: Platform.WINDOWS.createTarget(['appx'], Arch.x64), publish: 'never' });
    const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
    const artifact = `PDF-Editor-Store-${test ? 'TEST-' : ''}${version}-x64.appx`;
    if (!existsSync(path.join(root, config.directories.output, artifact))) throw new Error('Packaging finished without producing the expected AppX artifact.');
    mkdirSync(path.join(root, config.directories.output), { recursive: true });
    writeFileSync(path.join(root, config.directories.output, 'store-build.json'), JSON.stringify({ testBuild: test, identity, version, artifact }, null, 2));
    console.log(test ? 'TEST package built. Do not submit it to Partner Center.' : 'Store package built. Run clean-machine checks before submitting it.');
  }
} catch (error) {
  console.error(`Store build: ${error.message}`);
  process.exit(1);
}
