import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { createStoreConfig, validateIdentity, testIdentity, checkHelpers, root } from '../scripts/store-config.mjs';

const require = createRequire(import.meta.url);
function loadCjs(relative, overrides = {}, processValue = process) {
  const filename = path.join(root, relative);
  const module = { exports: {} };
  const localRequire = createRequire(filename);
  vm.runInNewContext(readFileSync(filename, 'utf8'), {
    module, exports: module.exports, require: (id) => id in overrides ? overrides[id] : localRequire(id),
    process: processValue, Buffer, console, setTimeout, clearTimeout,
  }, { filename });
  return module.exports;
}

test('Store builds reject placeholders, malformed identity and XML injection', () => {
  assert.throws(() => validateIdentity(JSON.parse(readFileSync(path.join(root, 'build/store-identity.example.json')))), /exact value/);
  for (const identity of [null, { ...testIdentity, identityName: 'with spaces' },
    { ...testIdentity, publisher: 'publisher' }, { ...testIdentity, publisherDisplayName: 'A&B' },
    { ...testIdentity, displayName: ' PDF Editor' }]) assert.throws(() => validateIdentity(identity));
  assert.equal(validateIdentity(testIdentity), testIdentity);
});

test('Store build retains helpers and PDF association, declares camera, and avoids startup', () => {
  const config = createStoreConfig(testIdentity);
  assert.equal(config.appx.applicationId, 'PDFEditor');
  assert.deepEqual(config.win.target, [{ target: 'appx', arch: ['x64'] }]);
  assert.equal(config.win.fileAssociations[0].ext, 'pdf');
  assert.ok(config.appx.capabilities.includes('webcam'));
  assert.ok(config.appx.capabilities.includes('runFullTrust'));
  assert.equal(config.appx.addAutoLaunchExtension, false);
  assert.equal(config.extraMetadata.distributionChannel, 'microsoft-store');
  assert.equal(config.appx.setBuildNumber, false, 'Store revision component remains zero');
  assert.equal(config.win.signExecutable, false, 'Store signs the package; executable branding is still edited');
  assert.ok(config.extraResources.find((r) => r.from === 'helpers').filter.includes('!**/*.msi'));
  assert.ok(!config.extraResources.find((r) => r.from === 'helpers').filter.includes('!**/*.zip'), 'LibreOffice ZIP resources are runtime assets, not installer archives');
  assert.ok(config.extraResources.some((r) => r.to === 'PRIVACY.txt'));
  const preview = createStoreConfig(testIdentity, { test: true });
  assert.notEqual(preview.directories.output, config.directories.output);
  assert.match(preview.appx.artifactName, /TEST/);
  assert.equal(preview.extraMetadata.storeTestBuild, true);
});

test('complete Store config file avoids merging duplicate helper copy operations', async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'pdfeditor-config-'));
  try {
    const filename = path.join(folder, 'store.json');
    writeFileSync(filename, JSON.stringify(createStoreConfig(testIdentity)));
    const { getConfig } = require('app-builder-lib/out/util/config/config.js');
    const config = await getConfig(root, filename, null);
    assert.equal(config.extraResources.filter((item) => item.from === 'helpers').length, 1);
    assert.deepEqual(config.win.target, [{ target: 'appx', arch: ['x64'] }]);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('Store preflight requires bundled engines rather than silently depending on installed software', () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'pdfeditor-store-'));
  try { assert.throws(() => checkHelpers(folder), /Missing bundled engine/); }
  finally { rmSync(folder, { recursive: true, force: true }); }
});

test('Store marker covers sideloaded packages and Windows Store runtime', () => {
  for (const [channel, windowsStore, expected] of [
    ['microsoft-store', false, true], [undefined, true, true], [undefined, false, false],
  ]) {
    const distribution = loadCjs('electron/distribution.cjs', { '../package.json': { distributionChannel: channel } }, { windowsStore });
    assert.equal(distribution.isStorePackage(), expected);
  }
});

test('Store shell handlers neither query nor mutate registry, including direct IPC calls', async () => {
  const handlers = new Map();
  let registryCalls = 0;
  const shell = loadCjs('electron/ipc/shellIntegration.cjs', {
    electron: { ipcMain: { handle: (name, handler) => handlers.set(name, handler) }, app: {} },
    '../distribution.cjs': { isStorePackage: () => true },
    'node:child_process': { execFile: () => { registryCalls++; } },
  }, { platform: 'win32' });
  shell.registerIpc();
  const status = await handlers.get('shell:status')();
  assert.equal(status.supported, false);
  assert.equal(status.managedByStore, true);
  await assert.rejects(handlers.get('shell:register')(), /Store edition/);
  await assert.rejects(handlers.get('shell:unregister')(), /Store edition/);
  assert.equal(registryCalls, 0);
});

test('packaged app ignores environment overrides that would bypass paid licensing', () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'pdfeditor-entitlement-'));
  try {
    writeFileSync(path.join(folder, 'entitlement.json'), '{}');
    for (const [isPackaged, expected] of [[true, false], [false, true]]) {
      const license = loadCjs('electron/ipc/license.cjs', {
        electron: { ipcMain: { handle() {} }, app: { isPackaged, getPath: () => folder, getVersion: () => '1.0.0' } },
      }, { env: { PDFEDITOR_DEBUG_ENTITLEMENT: 'pro' } });
      assert.equal(license.status().isPro, expected);
    }
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('Windows Office conversion uses the bundled console launcher instead of the GUI launcher', async () => {
  const executable = path.join(root, 'helpers/LibreOffice/program/soffice.exe');
  const consoleLauncher = executable.replace(/\.exe$/, '.com');
  for (const hasConsole of [true, false]) {
    const files = new Set([executable, ...(hasConsole ? [consoleLauncher] : [])]);
    const helpers = loadCjs('electron/ipc/helpers.cjs', {
      electron: { ipcMain: {}, app: { isPackaged: false, getAppPath: () => root } },
      'node:fs': { constants: { X_OK: 1 }, accessSync: (filename) => { if (!files.has(filename)) throw new Error('not found'); }, statSync: () => ({ isFile: () => true }) },
    }, { platform: 'win32', env: {} });
    assert.equal(await helpers.locate('soffice'), hasConsole ? consoleLauncher : executable);
  }
});

test('real electron-builder manifest declares PDF activation and required capabilities', async () => {
  const AppXTarget = require('app-builder-lib/out/targets/AppxTarget.js').default;
  const folder = mkdtempSync(path.join(os.tmpdir(), 'pdfeditor-manifest-'));
  const config = createStoreConfig(testIdentity);
  const target = new AppXTarget({
    platformSpecificBuildOptions: config.win, config,
    appInfo: { productFilename: 'PDF Editor', productName: 'PDF Editor', name: 'pdf-editor-windows',
      description: 'Local PDF editor', getVersionInWeirdWindowsForm: () => '1.0.0.0' },
    getResource: async () => undefined,
    info: { metadata: {}, appDir: root },
  }, folder);
  try {
    const manifestPath = path.join(folder, 'AppxManifest.xml');
    await target.writeManifest(manifestPath, require('builder-util').Arch.x64, testIdentity.publisher, []);
    const xml = readFileSync(manifestPath, 'utf8');
    assert.match(xml, /Publisher='CN=PDF Editor Store Test'/);
    assert.match(xml, /Version="1\.0\.0\.0"/);
    assert.match(xml, /Executable="app\\PDF Editor\.exe"/);
    assert.match(xml, /windows\.fileTypeAssociation/);
    assert.match(xml, /<uap:FileType>\.pdf<\/uap:FileType>/);
    assert.match(xml, /<DeviceCapability Name="webcam"/);
    assert.match(xml, /runFullTrust/);
    assert.doesNotMatch(xml, /startupTask|\$\{/);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
