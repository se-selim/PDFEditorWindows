#!/usr/bin/env node
// Licence key tool — byte-for-byte compatible with the macOS scripts/license-tool.swift.
//   node scripts/license-tool.mjs genkey
//   PDFEDITOR_LICENSE_PRIVATE_KEY=… node scripts/license-tool.mjs fulfil --email a@b.c --order LS-1 [--seats 2] [--major 1]
//   node scripts/license-tool.mjs verify --pub <base64 raw public key> --key PDFED1.…
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4), 'base64');
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

function privateKeyFromRaw(raw32) { return crypto.createPrivateKey({ key: Buffer.concat([PKCS8_PREFIX, raw32]), format: 'der', type: 'pkcs8' }); }
function publicKeyFromRaw(raw32) { return crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw32]), format: 'der', type: 'spki' }); }

if (cmd === 'genkey') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const priv = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32);
  const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  console.log('Public key  (paste into electron/ipc/license.cjs PUBLIC_KEY_BASE64 and the macOS License.swift):');
  console.log('  ' + pub.toString('base64'));
  console.log('\nPrivate key (store in your password manager; never commit):');
  console.log('  ' + priv.toString('base64'));
} else if (cmd === 'fulfil' || cmd === 'fulfill') {
  if (args.includes('--priv')) { console.error('Refusing --priv: pass the key via PDFEDITOR_LICENSE_PRIVATE_KEY so it does not land in shell history.'); process.exit(2); }
  const privB64 = process.env.PDFEDITOR_LICENSE_PRIVATE_KEY;
  const email = opt('email'), order = opt('order');
  if (!privB64 || !email || !order) { console.error('usage: PDFEDITOR_LICENSE_PRIVATE_KEY=… license-tool fulfil --email <email> --order <id> [--seats 2] [--major 1]'); process.exit(2); }
  const payload = JSON.stringify({ email, order_id: order, tier: 'pro', issued_at: Math.floor(Date.now() / 1000), max_major_version: parseInt(opt('major', '1'), 10), seats: parseInt(opt('seats', '2'), 10) });
  const sig = crypto.sign(null, Buffer.from(payload, 'utf8'), privateKeyFromRaw(Buffer.from(privB64, 'base64')));
  const key = `PDFED1.${b64url(Buffer.from(payload, 'utf8'))}.${b64url(sig)}`;
  console.log(key);
  console.log(`\n--- reply template ---\nThanks for buying SKPdfEditor Pro! Your licence key:\n\n${key}\n\nOpen SKPdfEditor → Help → Licence… and paste the whole key. It works on Windows and macOS, on up to ${opt('seats', '2')} machines, with no account and no internet connection required.`);
} else if (cmd === 'verify') {
  const pub = opt('pub'), key = opt('key');
  if (!pub || !key) { console.error('usage: license-tool verify --pub <base64> --key PDFED1.…'); process.exit(2); }
  const parts = key.replace(/\s+/g, '').split('.');
  if (parts.length !== 3 || parts[0] !== 'PDFED1') { console.error('malformed: expected PDFED1.<payload>.<signature>'); process.exit(1); }
  const payload = fromB64url(parts[1]), sig = fromB64url(parts[2]);
  const ok = crypto.verify(null, payload, publicKeyFromRaw(Buffer.from(pub, 'base64')), sig);
  if (!ok) { console.error('BAD SIGNATURE'); process.exit(1); }
  const json = JSON.parse(payload.toString('utf8'));
  console.log('valid signature\n', { ...json, issued_at: new Date(json.issued_at * 1000).toISOString() });
} else {
  console.log('commands: genkey | fulfil --email --order [--seats] [--major] | verify --pub --key');
}
