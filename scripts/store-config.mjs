import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const testIdentity = {
  identityName: 'SKSystems.PDFEditor.StoreTest', publisher: 'CN=PDF Editor Store Test',
  publisherDisplayName: 'SK Systems LLC', displayName: 'PDF Editor Store Test',
  supportUrl: 'https://example.invalid/support', privacyPolicyUrl: 'https://example.invalid/privacy',
};

export function validateIdentity(identity) {
  if (!identity || typeof identity !== 'object') throw new Error('Store identity must be a JSON object.');
  for (const field of ['identityName', 'publisher', 'publisherDisplayName', 'displayName']) {
    const value = identity[field];
    if (typeof value !== 'string' || !value.trim() || value !== value.trim() || /COPY-|PARTNER-CENTER|[<>"'&\r\n]/i.test(value)) {
      throw new Error(`Set ${field} to its exact value in build/store-identity.json; placeholders and XML markup are not accepted.`);
    }
  }
  if (!/^[A-Za-z0-9.-]{3,50}$/.test(identity.identityName)) throw new Error('identityName must contain 3–50 letters, digits, periods or hyphens.');
  if (!identity.publisher.startsWith('CN=')) throw new Error('publisher must be the full CN=… identity from Partner Center.');
  for (const field of ['supportUrl', 'privacyPolicyUrl']) {
    let url;
    try { url = new URL(identity[field]); } catch { throw new Error(`Set ${field} to a public HTTPS URL.`); }
    if (url.protocol !== 'https:' || url.username || url.password || /COPY-/i.test(url.href)) throw new Error(`Set ${field} to a public HTTPS URL.`);
  }
  return identity;
}

export function readIdentity() {
  const filename = path.join(root, 'build/store-identity.json');
  if (!existsSync(filename)) throw new Error('Copy build/store-identity.example.json to build/store-identity.json and fill in the Product identity values from Partner Center.');
  const identity = validateIdentity(JSON.parse(readFileSync(filename, 'utf8')));
  for (const field of ['supportUrl', 'privacyPolicyUrl']) {
    if (new URL(identity[field]).hostname.endsWith('.invalid')) throw new Error(`${field} still uses a test domain. Set your published URL.`);
  }
  return identity;
}

export function createStoreConfig(identity, { test = false } = {}) {
  validateIdentity(identity);
  const base = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).build;
  return {
    ...base,
    // Reuse the exact Electron runtime installed by npm rather than downloading
    // another copy during packaging (also supports restricted build networks).
    electronDist: path.join(root, 'node_modules/electron/dist'),
    toolsets: { ...base.toolsets, winCodeSign: '1.1.0' },
    directories: { ...base.directories, output: test ? 'release/store-test' : 'release/store' },
    files: [...base.files, 'resources/PRIVACY.txt', 'build/icon.png', '!**/store-identity*.json'],
    extraResources: base.extraResources.map((resource) => resource.from === 'helpers'
      ? { ...resource, filter: ['**/*', '!**/*.msi', '!qpdf/lib/**/*', '!qpdf/include/**/*'] } : resource),
    extraMetadata: { distributionChannel: 'microsoft-store', storeTestBuild: test, storeSupportUrl: identity.supportUrl, storePrivacyPolicyUrl: identity.privacyPolicyUrl },
    win: { ...base.win, signExecutable: false, target: [{ target: 'appx', arch: ['x64'] }] },
    // The installed stable electron-builder supports AppX. Microsoft accepts
    // AppX and MSIX for this full-trust desktop app; no beta upgrade is needed.
    appx: {
      identityName: identity.identityName, publisher: identity.publisher,
      publisherDisplayName: identity.publisherDisplayName, displayName: identity.displayName,
      applicationId: 'PDFEditor', languages: ['en-US'],
      minVersion: '10.0.19041.0', maxVersionTested: '10.0.19041.0',
      backgroundColor: 'transparent', addAutoLaunchExtension: false,
      capabilities: ['runFullTrust', 'internetClient', 'privateNetworkClientServer', 'webcam'],
      setBuildNumber: false,
      artifactName: test ? 'PDF-Editor-Store-TEST-${version}-${arch}.${ext}' : 'PDF-Editor-Store-${version}-${arch}.${ext}',
    },
  };
}

export function checkHelpers(base = root) {
  for (const relative of ['helpers/qpdf/bin/qpdf.exe', 'helpers/LibreOffice/program/soffice.exe']) {
    if (!existsSync(path.join(base, relative))) throw new Error(`Missing bundled engine ${relative}. Run scripts/fetch-helpers.ps1 before building the Store edition.`);
  }
}
