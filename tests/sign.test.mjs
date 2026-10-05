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
import { generateKeyPairSync, X509Certificate, createHash } from 'node:crypto';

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
  assert.deepEqual(Object.keys(bundled).sort(), Object.keys(signing).sort());
  assert.ok(['certInfo', 'signPdf', 'verify', 'checkSignatureRevocation'].every((k) => typeof bundled[k] === 'function'));
});

// ── trust chain and revocation ────────────────────────────────────────────────

const rsaPair = () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    privateKey: forge.pki.privateKeyFromPem(privateKey.export({ type: 'pkcs1', format: 'pem' })),
    publicKey: forge.pki.publicKeyFromPem(publicKey.export({ type: 'spki', format: 'pem' })),
  };
};

/** AuthorityInfoAccess pointing at an OCSP URL, as raw extension DER. */
const aiaOcsp = (url) => forge.asn1.toDer(forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SEQUENCE, true, [
  forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SEQUENCE, true, [
    forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.OID, false, forge.asn1.oidToDer('1.3.6.1.5.5.7.48.1').getBytes()),
    forge.asn1.create(forge.asn1.Class.CONTEXT_SPECIFIC, 6, false, url),
  ]),
])).getBytes();

function issue({ cn, keys, issuerCert, issuerKey, ca = false, serial, from, to, ocsp }) {
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = serial;
  const day = 86400000;
  cert.validity.notBefore = from || new Date(Date.now() - day);
  cert.validity.notAfter = to || new Date(Date.now() + 365 * day);
  const subject = [{ name: 'commonName', value: cn }, { name: 'organizationName', value: 'Test PKI' }];
  cert.setSubject(subject);
  cert.setIssuer(issuerCert ? issuerCert.subject.attributes : subject);
  const ext = [
    { name: 'basicConstraints', cA: ca, critical: true },
    { name: 'keyUsage', keyCertSign: ca, cRLSign: ca, digitalSignature: true, critical: true },
    { name: 'subjectKeyIdentifier' },
  ];
  if (issuerCert) ext.push({ name: 'authorityKeyIdentifier', keyIdentifier: issuerCert.generateSubjectKeyIdentifier().getBytes() });
  if (ocsp) ext.push({ id: '1.3.6.1.5.5.7.1.1', value: aiaOcsp(ocsp) });
  cert.setExtensions(ext);
  cert.sign(issuerKey || keys.privateKey, forge.md.sha256.create());
  return cert;
}

let pki = null;
function testPki() {
  if (pki) return pki;
  const rootKeys = rsaPair(), interKeys = rsaPair(), leafKeys = rsaPair();
  const root = issue({ cn: 'Test Root CA', keys: rootKeys, ca: true, serial: '0a' });
  const inter = issue({ cn: 'Test Issuing CA', keys: interKeys, issuerCert: root, issuerKey: rootKeys.privateKey, ca: true, serial: '0b', ocsp: 'http://ocsp.test/root' });
  const leaf = issue({ cn: 'Grace Hopper', keys: leafKeys, issuerCert: inter, issuerKey: interKeys.privateKey, serial: '0c', ocsp: 'http://ocsp.test/inter' });
  const p12 = Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(leafKeys.privateKey, [leaf, inter], PASS, { algorithm: '3des' })).getBytes(), 'binary');
  const x = (c) => new X509Certificate(Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(c)).getBytes(), 'binary'));
  pki = { root, inter, leaf, rootKeys, interKeys, p12, rootX: x(root) };
  return pki;
}

test('a signature from a trusted chain is reported as trusted, with the whole chain', async () => {
  const { p12, rootX } = testPki();
  const signed = await signing.signPdf(await samplePdf(), { p12Bytes: p12, passphrase: PASS });
  const [sig] = signing.verify(signed, { anchors: [rootX] });
  assert.equal(sig.signatureValid, true);
  assert.equal(sig.trust.status, 'trusted', sig.trust.reason);
  assert.deepEqual(sig.trust.chain.map((c) => c.commonName), ['Grace Hopper', 'Test Issuing CA', 'Test Root CA']);
  assert.equal(sig.trust.anchor, 'Test Root CA');
});

test('the same signature is untrusted when its root is not trusted', async () => {
  const { p12 } = testPki();
  const signed = await signing.signPdf(await samplePdf(), { p12Bytes: p12, passphrase: PASS });
  const [sig] = signing.verify(signed, { anchors: [] });
  assert.equal(sig.signatureValid, true, 'still cryptographically valid');
  assert.equal(sig.trust.status, 'untrusted');
  assert.match(sig.trust.reason, /Test Root CA/);
});

test('a self-signed certificate is not trusted by the system roots', async () => {
  const signed = await signing.signPdf(await samplePdf(), { p12Bytes: testP12(), passphrase: PASS });
  const [sig] = signing.verify(signed);
  assert.equal(sig.trust.status, 'untrusted');
  assert.match(sig.trust.reason, /self-signed/);
});

test('a certificate outside its validity at the claimed signing time is untrusted', async () => {
  const { p12, rootX } = testPki();
  const signed = await signing.signPdf(await samplePdf(), { p12Bytes: p12, passphrase: PASS, signingTime: new Date(Date.now() + 2 * 365 * 86400000) });
  const [sig] = signing.verify(signed, { anchors: [rootX] });
  assert.equal(sig.trust.status, 'untrusted');
  assert.match(sig.trust.reason, /not valid at the signing time/);
});

/** An OCSP responder: answers for the serial in the request, signed by `signerKey`. */
function ocspResponder(statusFor, signerKey) {
  const A = forge.asn1, C = A.Class, T = A.Type;
  return async (url, body) => {
    const req = A.fromDer(forge.util.createBuffer(Buffer.from(body).toString('binary')));
    const certId = req.value[0].value[0].value[0].value[0];
    const status = statusFor(url);
    const now = () => A.create(C.UNIVERSAL, T.GENERALIZEDTIME, false, A.dateToGeneralizedTime(new Date()));
    const certStatus = status === 'good'
      ? A.create(C.CONTEXT_SPECIFIC, 0, false, '')
      : A.create(C.CONTEXT_SPECIFIC, 1, true, [A.create(C.UNIVERSAL, T.GENERALIZEDTIME, false, A.dateToGeneralizedTime(new Date(Date.now() - 3600000)))]);
    const tbs = A.create(C.UNIVERSAL, T.SEQUENCE, true, [
      A.create(C.CONTEXT_SPECIFIC, 2, true, [A.create(C.UNIVERSAL, T.OCTETSTRING, false, 'x'.repeat(20))]),
      now(),
      A.create(C.UNIVERSAL, T.SEQUENCE, true, [A.create(C.UNIVERSAL, T.SEQUENCE, true, [certId, certStatus, now()])]),
    ]);
    const md = forge.md.sha256.create();
    md.update(A.toDer(tbs).getBytes());
    const sig = signerKey.sign(md);
    const basic = A.create(C.UNIVERSAL, T.SEQUENCE, true, [
      tbs,
      A.create(C.UNIVERSAL, T.SEQUENCE, true, [
        A.create(C.UNIVERSAL, T.OID, false, A.oidToDer('1.2.840.113549.1.1.11').getBytes()),
        A.create(C.UNIVERSAL, T.NULL, false, ''),
      ]),
      A.create(C.UNIVERSAL, T.BITSTRING, false, String.fromCharCode(0) + sig),
    ]);
    const resp = A.create(C.UNIVERSAL, T.SEQUENCE, true, [
      A.create(C.UNIVERSAL, T.ENUMERATED, false, String.fromCharCode(0)),
      A.create(C.CONTEXT_SPECIFIC, 0, true, [A.create(C.UNIVERSAL, T.SEQUENCE, true, [
        A.create(C.UNIVERSAL, T.OID, false, A.oidToDer('1.3.6.1.5.5.7.48.1.1').getBytes()),
        A.create(C.UNIVERSAL, T.OCTETSTRING, false, A.toDer(basic).getBytes()),
      ])]),
    ]);
    return Buffer.from(A.toDer(resp).getBytes(), 'binary');
  };
}

// each responder signs with the key of the CA that issued the certificate it answers for
const byIssuer = (statusFor) => {
  const { rootKeys, interKeys } = testPki();
  return (url, body) => ocspResponder(statusFor, url.endsWith('/inter') ? interKeys.privateKey : rootKeys.privateKey)(url, body);
};

test('an online revocation check reports good certificates as good', async () => {
  const { p12, rootX } = testPki();
  const signed = await signing.signPdf(await samplePdf(), { p12Bytes: p12, passphrase: PASS });
  const res = await signing.checkSignatureRevocation(signed, 1, { anchors: [rootX], post: byIssuer(() => 'good') });
  assert.equal(res.status, 'good', JSON.stringify(res));
  assert.deepEqual(res.checks.map((c) => [c.name, c.status]), [['Grace Hopper', 'good'], ['Test Issuing CA', 'good']]);
});

test('a certificate revoked before signing is reported as revoked', async () => {
  const { p12, rootX } = testPki();
  const signed = await signing.signPdf(await samplePdf(), { p12Bytes: p12, passphrase: PASS });
  const res = await signing.checkSignatureRevocation(signed, 1, { anchors: [rootX], post: byIssuer((u) => (u.endsWith('/inter') ? 'revoked' : 'good')) });
  assert.equal(res.checks[0].status, 'revoked');
  assert.ok(res.checks[0].revokedAt);
  assert.equal(res.status, 'revoked');
});

test('a revocation answer not signed by the issuing CA is rejected', async () => {
  const { p12, rootX } = testPki();
  const signed = await signing.signPdf(await samplePdf(), { p12Bytes: p12, passphrase: PASS });
  const impostor = rsaPair();
  const res = await signing.checkSignatureRevocation(signed, 1, { anchors: [rootX], post: ocspResponder(() => 'good', impostor.privateKey) });
  assert.equal(res.checks[0].status, 'error');
  assert.match(res.checks[0].detail, /not signed by the certificate authority/);
  assert.notEqual(res.status, 'good');
});

// ── trusted timestamps (RFC 3161) ─────────────────────────────────────────────


const A = forge.asn1, AC = A.Class, AT = A.Type;
const seq = (...v) => A.create(AC.UNIVERSAL, AT.SEQUENCE, true, v);
const set = (...v) => A.create(AC.UNIVERSAL, AT.SET, true, v);
const oid = (o) => A.create(AC.UNIVERSAL, AT.OID, false, A.oidToDer(o).getBytes());
const octets = (bytes) => A.create(AC.UNIVERSAL, AT.OCTETSTRING, false, Buffer.from(bytes).toString('binary'));
const int = (n) => A.create(AC.UNIVERSAL, AT.INTEGER, false, A.integerToDer(n).getBytes());
const nul = () => A.create(AC.UNIVERSAL, AT.NULL, false, '');
const gtime = (d) => A.create(AC.UNIVERSAL, AT.GENERALIZEDTIME, false, A.dateToGeneralizedTime(d));
const derOf = (x) => Buffer.from(A.toDer(x).getBytes(), 'binary');
const SHA256 = '2.16.840.1.101.3.4.2.1';

let tsaCache = null;
function testTsa({ eku = true } = {}) {
  if (eku && tsaCache) return tsaCache;
  const { root, rootKeys } = testPki();
  const keys = rsaPair();
  const cert = issue({ cn: eku ? 'Test Timestamp Authority' : 'Not A TSA', keys, issuerCert: root, issuerKey: rootKeys.privateKey, serial: eku ? '0d' : '0e' });
  if (eku) {
    cert.setExtensions([...cert.extensions.filter((e) => e.name !== 'keyUsage'), { name: 'extKeyUsage', timeStamping: true, critical: true }, { name: 'keyUsage', digitalSignature: true, critical: true }]);
    cert.sign(rootKeys.privateKey, forge.md.sha256.create());
  }
  const t = { cert, keys };
  if (eku) tsaCache = t;
  return t;
}

/** A real RFC 3161 token over `hash`, signed by the test TSA. */
function makeToken(hash, { tsa = testTsa(), time = new Date(Date.now() - 3600000) } = {}) {
  const tstInfo = derOf(seq(int(1), oid('1.2.3.4.5'), seq(seq(oid(SHA256), nul()), octets(hash)), int(42), gtime(time)));
  const signedAttrs = [
    seq(oid('1.2.840.113549.1.9.3'), set(oid('1.2.840.113549.1.9.16.1.4'))),
    seq(oid('1.2.840.113549.1.9.4'), set(octets(createHash('sha256').update(tstInfo).digest()))),
  ];
  const md = forge.md.sha256.create();
  md.update(A.toDer(set(...signedAttrs)).getBytes());
  const sig = tsa.keys.privateKey.sign(md);
  const certAsn1 = forge.pki.certificateToAsn1(tsa.cert);
  const signerInfo = seq(
    int(1),
    seq(forge.pki.distinguishedNameToAsn1(tsa.cert.issuer), A.create(AC.UNIVERSAL, AT.INTEGER, false, forge.util.hexToBytes(tsa.cert.serialNumber))),
    seq(oid(SHA256), nul()),
    A.create(AC.CONTEXT_SPECIFIC, 0, true, signedAttrs),
    seq(oid('1.2.840.113549.1.1.1'), nul()),
    A.create(AC.UNIVERSAL, AT.OCTETSTRING, false, sig),
  );
  const signedData = seq(
    int(3), set(seq(oid(SHA256), nul())),
    seq(oid('1.2.840.113549.1.9.16.1.4'), A.create(AC.CONTEXT_SPECIFIC, 0, true, [octets(tstInfo)])),
    A.create(AC.CONTEXT_SPECIFIC, 0, true, [certAsn1]),
    set(signerInfo),
  );
  return derOf(seq(oid('1.2.840.113549.1.7.2'), A.create(AC.CONTEXT_SPECIFIC, 0, true, [signedData])));
}

/** An HTTP-less TSA: answers a TimeStampReq with a token over the requested hash. */
const fakeTsa = (opts = {}) => async (url, body) => {
  const req = A.fromDer(forge.util.createBuffer(Buffer.from(body).toString('binary')));
  const hash = Buffer.from(req.value[1].value[1].value, 'binary');
  const token = makeToken(opts.wrongHash ? Buffer.alloc(32) : hash, opts);
  return Buffer.concat([Buffer.from([0x30]), lenBytes(derOf(seq(int(0))).length + token.length), derOf(seq(int(0))), token]);
};
const lenBytes = (n) => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]));

test('a signature with a trusted timestamp takes its time from the timestamp', async () => {
  const { p12, rootX } = testPki();
  const tsTime = new Date(Date.now() - 2 * 3600000);
  const signed = await signing.signPdf(await samplePdf(), { p12Bytes: p12, passphrase: PASS, tsaUrl: 'http://tsa.test', tsaPost: fakeTsa({ time: tsTime }) });
  const [sig] = signing.verify(signed, { anchors: [rootX] });
  assert.equal(sig.signatureValid, true);
  assert.equal(sig.documentUnmodified, true, 'adding the token did not touch the signed bytes');
  assert.equal(sig.timestamp.valid, true, sig.timestamp.reason);
  assert.equal(sig.timestamp.trusted, true, sig.timestamp.trustReason);
  assert.equal(sig.timestamp.tsa, 'Test Timestamp Authority');
  assert.equal(sig.timeSource, 'timestamp');
  assert.equal(Math.floor(new Date(sig.signingTime).getTime() / 1000), Math.floor(tsTime.getTime() / 1000), 'recorded to the second');
});

test('a timestamp issued for other data is rejected and the claimed time is used', async () => {
  const { p12, rootX } = testPki();
  const signed = await signing.signPdf(await samplePdf(), { p12Bytes: p12, passphrase: PASS, tsaUrl: 'http://tsa.test', tsaPost: fakeTsa({ wrongHash: true }) });
  const [sig] = signing.verify(signed, { anchors: [rootX] });
  assert.equal(sig.timestamp.valid, false);
  assert.match(sig.timestamp.reason, /different data/);
  assert.equal(sig.timeSource, 'claimed');
});

test('a timestamp from a certificate without timestamping rights is not trusted', async () => {
  const { p12, rootX } = testPki();
  const signed = await signing.signPdf(await samplePdf(), { p12Bytes: p12, passphrase: PASS, tsaUrl: 'http://tsa.test', tsaPost: fakeTsa({ tsa: testTsa({ eku: false }) }) });
  const [sig] = signing.verify(signed, { anchors: [rootX] });
  assert.equal(sig.timestamp.valid, true);
  assert.equal(sig.timestamp.trusted, false);
});

test('a document timestamp covers the signed bytes and detects later changes', async () => {
  const { rootX } = testPki();
  const { Signer } = require('@signpdf/utils');
  const { pdflibAddPlaceholder } = require('@signpdf/placeholder-pdf-lib');
  const signpdf = require('@signpdf/signpdf').default;
  class TsaSigner extends Signer { async sign(data) { return makeToken(createHash('sha256').update(data).digest()); } }
  const doc = await PDFDocument.load(await samplePdf());
  pdflibAddPlaceholder({ pdfPage: doc.getPages()[0], reason: '', contactInfo: '', name: '', location: '', signatureLength: 8192, subFilter: 'ETSI.RFC3161', widgetRect: [0, 0, 0, 0] });
  const staged = Buffer.from(await doc.save({ useObjectStreams: false }));
  const stamped = await signpdf.sign(staged, new TsaSigner());
  const [ts] = signing.verify(stamped, { anchors: [rootX] });
  assert.equal(ts.kind, 'timestamp');
  assert.equal(ts.documentUnmodified, true, ts.error);
  assert.equal(ts.trust.status, 'trusted');
  // flip one signed byte
  const tampered = Buffer.from(stamped);
  const at = tampered.indexOf('Service agreement');
  tampered[at + 1] = 'X'.charCodeAt(0);
  assert.equal(signing.verify(tampered, { anchors: [rootX] })[0].documentUnmodified, false);
});

test('an authority that refuses is reported, and nothing is signed', async () => {
  const { p12 } = testPki();
  const refuse = async () => derOf(seq(seq(int(2))));
  await assert.rejects(signing.signPdf(await samplePdf(), { p12Bytes: p12, passphrase: PASS, tsaUrl: 'http://tsa.test', tsaPost: refuse }), /Timestamp failed: .*refused/);
});
