// Licence signing/verification round-trip — the app's verifier must accept keys
// the fulfilment tool mints, and reject everything else.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import Module from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// Stub `electron` so the main-process module loads under plain node.
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { ipcMain: { handle() {} }, app: { getVersion: () => '1.0.0', getPath: () => '/tmp/pdfeditor-test' } };
  return origLoad.call(this, request, ...rest);
};
const { verify } = require_(path.join(root, 'electron/ipc/license.cjs'));
function require_(p) { return Module.createRequire(import.meta.url)(p); }

function genkey() {
  const out = execFileSync('node', [path.join(root, 'scripts/license-tool.mjs'), 'genkey'], { encoding: 'utf8' });
  const lines = out.split('\n').map((l) => l.trim()).filter(Boolean);
  return { pub: lines[1], priv: lines[3] };
}
function fulfil(priv, args) {
  return execFileSync('node', [path.join(root, 'scripts/license-tool.mjs'), 'fulfil', ...args], {
    encoding: 'utf8', env: { ...process.env, PDFEDITOR_LICENSE_PRIVATE_KEY: priv },
  }).split('\n')[0].trim();
}

test('a freshly minted key verifies and carries its payload', () => {
  const { pub, priv } = genkey();
  const key = fulfil(priv, ['--email', 'buyer@example.com', '--order', 'LS-1', '--seats', '3', '--major', '2']);
  const r = verify(key, { publicKeyBase64: pub, majorVersion: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.license.email, 'buyer@example.com');
  assert.equal(r.license.orderId, 'LS-1');
  assert.equal(r.license.seats, 3);
  assert.equal(r.license.maxMajorVersion, 2);
});

test('a key signed by a different keypair is rejected', () => {
  const a = genkey(), b = genkey();
  const key = fulfil(a.priv, ['--email', 'x@y.z', '--order', 'O']);
  assert.equal(verify(key, { publicKeyBase64: b.pub }).code, 'badSignature');
});

test('tampering with the payload invalidates the signature', () => {
  const { pub, priv } = genkey();
  const key = fulfil(priv, ['--email', 'real@example.com', '--order', 'O']);
  const [prefix, payload, sig] = key.split('.');
  const json = JSON.parse(Buffer.from(payload, 'base64url').toString());
  json.seats = 999;
  const forged = `${prefix}.${Buffer.from(JSON.stringify(json)).toString('base64url')}.${sig}`;
  assert.equal(verify(forged, { publicKeyBase64: pub }).code, 'badSignature');
});

test('malformed keys are reported as malformed, not as bad signatures', () => {
  const { pub } = genkey();
  for (const bad of ['', 'nonsense', 'PDFED1.only-two-parts', 'PDFED2.a.b', 'a.b.c']) {
    assert.equal(verify(bad, { publicKeyBase64: pub }).code, 'malformed', `for ${JSON.stringify(bad)}`);
  }
});

test('whitespace and line wrapping in a pasted key are tolerated', () => {
  const { pub, priv } = genkey();
  const key = fulfil(priv, ['--email', 'a@b.c', '--order', 'O']);
  const wrapped = key.replace(/(.{40})/g, '$1\n  ');
  assert.equal(verify(wrapped, { publicKeyBase64: pub }).ok, true);
});

test('a 1.x licence does not unlock a 2.x app', () => {
  const { pub, priv } = genkey();
  const key = fulfil(priv, ['--email', 'a@b.c', '--order', 'O', '--major', '1']);
  const r = verify(key, { publicKeyBase64: pub, majorVersion: 2 });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'versionNotCovered');
  assert.match(r.error, /upgrade is required/i);
});

test('the shipped public key is Ed25519-shaped', () => {
  const { PUBLIC_KEY_BASE64 } = require_(path.join(root, 'electron/ipc/license.cjs'));
  assert.equal(Buffer.from(PUBLIC_KEY_BASE64, 'base64').length, 32);
});
