// Certificate signing and signature verification.
//
// Exercises scripts/signing-entry.cjs — the source that gets bundled into
// electron/vendor/signing.cjs for the main process.
import test from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const require = Module.createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const signing = require(path.join(root, 'scripts', 'signing-entry.cjs'));
const forge = require('node-forge');

const PASS = 'correct horse battery staple';

/** A self-signed PKCS#12, generated once and shared by the tests (RSA keygen is slow). */
let cached = null;
function testP12({ expired = false } = {}) {
  if (!expired && cached) return cached;
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  const day = 86400000;
  cert.validity.notBefore = new Date(Date.now() - (expired ? 400 * day : day));
  cert.validity.notAfter = new Date(Date.now() + (expired ? -10 * day : 365 * day));
  const attrs = [
    { name: 'commonName', value: 'Ada Lovelace' },
    { name: 'organizationName', value: 'SK Systems LLC' },
    { name: 'countryName', value: 'US' },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], PASS, { algorithm: '3des' });
  const bytes = Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary');
  if (!expired) cached = bytes;
  return bytes;
}

async function samplePdf(text = 'Service agreement') {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText(text, { x: 50, y: 700, size: 18, font });
  return Buffer.from(await doc.save());
}

test('a certificate is described without unlocking anything else', () => {
  const info = signing.certInfo(testP12(), PASS);
  assert.equal(info.commonName, 'Ada Lovelace');
  assert.equal(info.organization, 'SK Systems LLC');
  assert.equal(info.selfSigned, true);
  assert.equal(info.expired, false);
  assert.ok(Date.parse(info.validTo) > Date.now());
});

test('a wrong password is reported as a wrong password, not a parse error', () => {
  assert.throws(() => signing.certInfo(testP12(), 'nope'), /Wrong password/i);
});

test('a file that is not a PKCS#12 is rejected clearly', () => {
  assert.throws(() => signing.certInfo(Buffer.from('%PDF-1.7 not a certificate'), PASS), /not a valid PKCS#12/i);
});

test('an expired certificate is flagged rather than silently used', () => {
  const info = signing.certInfo(testP12({ expired: true }), PASS);
  assert.equal(info.expired, true);
});

test('signing then verifying reports a valid, unmodified, fully covered document', async () => {
  const signed = await signing.signPdf(await samplePdf(), {
    p12Bytes: testP12(), passphrase: PASS, reason: 'I approve', location: 'Dhaka',
  });
  const [sig, ...rest] = signing.verify(signed);
  assert.equal(rest.length, 0, 'exactly one signature');
  assert.equal(sig.signatureValid, true);
  assert.equal(sig.documentUnmodified, true);
  assert.equal(sig.coversWholeDocument, true);
  assert.equal(sig.certificate.commonName, 'Ada Lovelace');
  assert.equal(sig.reason, 'I approve');
  assert.equal(sig.location, 'Dhaka');
  assert.equal(sig.digestAlgorithm, 'sha256');
});

test('PAdES is the default subfilter and can be switched to classic PKCS#7', async () => {
  const p12 = testP12();
  const pades = await signing.signPdf(await samplePdf(), { p12Bytes: p12, passphrase: PASS });
  assert.equal(signing.verify(pades)[0].subFilter, 'ETSI.CAdES.detached');
  const adobe = await signing.signPdf(await samplePdf(), { p12Bytes: p12, passphrase: PASS, pades: false });
  assert.equal(signing.verify(adobe)[0].subFilter, 'adbe.pkcs7.detached');
});

test('editing a signed document is detected', async () => {
  const signed = await signing.signPdf(await samplePdf('Pay USD 1,000'), { p12Bytes: testP12(), passphrase: PASS });
  assert.equal(signing.verify(signed)[0].documentUnmodified, true);

  // Page content is flate-compressed, so the visible text is not searchable in
  // the raw bytes; alter the compressed stream itself instead.
  const tampered = Buffer.from(signed);
  const at = tampered.indexOf(Buffer.from('stream', 'latin1'));
  assert.ok(at > 0, 'found a content stream to alter');
  tampered[at + 20] ^= 0xff;

  const [sig] = signing.verify(tampered);
  assert.equal(sig.documentUnmodified, false, 'the digest no longer matches the bytes');
});

test('content appended after signing is detected even though the signed bytes still match', async () => {
  const signed = await signing.signPdf(await samplePdf(), { p12Bytes: testP12(), passphrase: PASS });
  const appended = Buffer.concat([Buffer.from(signed), Buffer.from('\n% added later\n')]);
  const [sig] = signing.verify(appended);
  assert.equal(sig.documentUnmodified, true, 'the original range is untouched');
  assert.equal(sig.coversWholeDocument, false, 'but the signature no longer covers the file');
});

test('an unsigned document reports no signatures', async () => {
  assert.deepEqual(signing.verify(await samplePdf()), []);
});

test('signing an already-signed document is refused unless explicitly confirmed', async () => {
  const p12 = testP12();
  const signed = await signing.signPdf(await samplePdf(), { p12Bytes: p12, passphrase: PASS });

  await assert.rejects(
    () => signing.signPdf(signed, { p12Bytes: p12, passphrase: PASS }),
    (e) => e.code === 'ALREADY_SIGNED' && /already carries 1 signature/.test(e.message),
  );

  const resigned = await signing.signPdf(signed, { p12Bytes: p12, passphrase: PASS, replaceExisting: true });
  assert.equal(signing.verify(resigned).length, 1, 'the rewrite leaves exactly one valid signature');
  assert.equal(signing.verify(resigned)[0].documentUnmodified, true);
});

test('a visible signature adds a widget with a drawn appearance', async () => {
  const signed = await signing.signPdf(await samplePdf(), {
    p12Bytes: testP12(), passphrase: PASS,
    rect: [50, 100, 300, 180],
    appearance: { lines: ['Digitally signed by Ada Lovelace'], fontSize: 8 },
  });
  const raw = Buffer.from(signed).toString('latin1');
  assert.match(raw, /\/Subtype\s*\/Widget/);
  assert.match(raw, /\/FT\s*\/Sig/);
  assert.match(raw, /\/Rect\s*\[\s*50\b/);
  assert.equal(signing.verify(signed)[0].signatureValid, true);
});

test('an invisible signature still verifies', async () => {
  const signed = await signing.signPdf(await samplePdf(), { p12Bytes: testP12(), passphrase: PASS, rect: [0, 0, 0, 0] });
  const [sig] = signing.verify(signed);
  assert.equal(sig.signatureValid, true);
  assert.equal(sig.documentUnmodified, true);
});

test('the main process bundle exposes the same API', { skip: !existsSync(path.join(root, 'electron', 'vendor', 'signing.cjs')) && 'run `npm run assets` first' }, () => {
  const bundled = require(path.join(root, 'electron', 'vendor', 'signing.cjs'));
  assert.deepEqual(Object.keys(bundled).sort(), ['certInfo', 'signPdf', 'verify']);
});
