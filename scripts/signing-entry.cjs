// Certificate handling, CMS signing and signature verification for the main
// process. Bundled to electron/vendor/signing.cjs — see bundle-main-deps.mjs.
//
// The renderer prepares the PDF (signature placeholder + appearance) and hands
// the bytes over; the private key and its passphrase never leave this process.
const forge = require('node-forge');
const { X509Certificate } = require('node:crypto');
const signpdf = require('@signpdf/signpdf').default;
const { P12Signer } = require('@signpdf/signer-p12');
const { pdflibAddPlaceholder } = require('@signpdf/placeholder-pdf-lib');
const { SUBFILTER_ETSI_CADES_DETACHED, SUBFILTER_ADOBE_PKCS7_DETACHED } = require('@signpdf/utils');
const { PDFDocument, PDFName, PDFArray, PDFDict, StandardFonts } = require('pdf-lib');

const OID_DIGEST = {
  '1.3.14.3.2.26': 'sha1',
  '2.16.840.1.101.3.4.2.1': 'sha256',
  '2.16.840.1.101.3.4.2.2': 'sha384',
  '2.16.840.1.101.3.4.2.3': 'sha512',
};

const toForgeBuffer = (bytes) => forge.util.createBuffer(Buffer.from(bytes).toString('binary'));
const attr = (cert, name) => cert.subject.getField(name)?.value ?? '';
const dn = (subj) => subj.attributes.map((a) => `${a.shortName || a.name}=${a.value}`).join(', ');

/** Open a PKCS#12 bundle, mapping forge's errors onto something a user can act on. */
function openP12(p12Bytes, passphrase) {
  let asn1;
  try { asn1 = forge.asn1.fromDer(toForgeBuffer(p12Bytes)); }
  catch { throw new Error('This file is not a valid PKCS#12 (.pfx/.p12) certificate.'); }
  try { return forge.pkcs12.pkcs12FromAsn1(asn1, false, passphrase ?? ''); }
  catch (e) {
    if (/mac could not be verified|Invalid password/i.test(e.message || '')) throw new Error('Wrong password for this certificate.');
    throw new Error(`Could not read the certificate: ${e.message}`);
  }
}

function bagsOf(p12) {
  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
  const shrouded = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || [];
  const plain = p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || [];
  return { certBags, shrouded, plain };
}

/**
 * The certificate that will actually sign: the one whose public key matches the
 * private key. Mirrors the selection @signpdf/signer-p12 makes, so what we show
 * before signing is what ends up in the signature.
 */
function signingCertOf(p12) {
  const { certBags, shrouded, plain } = bagsOf(p12);
  if (!certBags.length) throw new Error('This certificate file contains no certificates.');
  if (!shrouded.length && !plain.length) throw new Error('This file has no private key, so it cannot be used to sign. Export it again including the private key.');
  // @signpdf/signer-p12 only reads password-protected (shrouded) key bags.
  if (!shrouded.length) throw new Error('The private key in this file is not password-protected, which the signer cannot read. Re-export it with a password.');
  const key = shrouded[0].key;
  if (!key) throw new Error('The private key could not be decrypted. Check the password.');
  const match = certBags.find(({ cert }) => cert.publicKey
    && key.n.compareTo(cert.publicKey.n) === 0 && key.e.compareTo(cert.publicKey.e) === 0);
  if (!match) throw new Error('No certificate in this file matches its private key.');
  return match.cert;
}

const describeCert = (cert) => ({
  commonName: attr(cert, 'CN') || dn(cert.subject),
  organization: attr(cert, 'O'),
  email: attr(cert, 'emailAddress'),
  subject: dn(cert.subject),
  issuer: dn(cert.issuer),
  serial: cert.serialNumber,
  validFrom: cert.validity.notBefore.toISOString(),
  validTo: cert.validity.notAfter.toISOString(),
  selfSigned: dn(cert.subject) === dn(cert.issuer),
});

/** Read a .p12/.pfx and describe the certificate that would sign with it. */
function certInfo(p12Bytes, passphrase) {
  const cert = signingCertOf(openP12(p12Bytes, passphrase));
  const now = Date.now();
  const info = describeCert(cert);
  return {
    ...info,
    expired: new Date(info.validTo).getTime() < now,
    notYetValid: new Date(info.validFrom).getTime() > now,
  };
}

// ── signing ─────────────────────────────────────────────────────────────────

const escapePdfText = (s) => String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const f2 = (n) => (Math.round(n * 100) / 100).toString();

/**
 * Replace the placeholder's empty appearance with a drawn one, so the signature
 * is visible in the page rather than an empty box. The widget we just added is
 * the last entry in the page's /Annots.
 */
async function drawWidgetAppearance(doc, page, rect, appearance) {
  const [x1, y1, x2, y2] = rect;
  const w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
  if (!w || !h) return;

  const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (!annots || annots.size() === 0) return;
  const widget = doc.context.lookup(annots.get(annots.size() - 1), PDFDict);
  if (!widget) return;

  const resources = {};
  const ops = ['q'];

  if (appearance.imageBytes && appearance.imageBytes.length) {
    const img = appearance.imageType === 'jpg'
      ? await doc.embedJpg(appearance.imageBytes)
      : await doc.embedPng(appearance.imageBytes);
    // contain the image in the upper portion, preserving aspect ratio
    const boxH = appearance.lines?.length ? h * 0.62 : h;
    const scale = Math.min(w / img.width, boxH / img.height);
    const iw = img.width * scale, ih = img.height * scale;
    const ix = (w - iw) / 2, iy = h - ih;
    resources.XObject = { SigImg: img.ref };
    ops.push(`q ${f2(iw)} 0 0 ${f2(ih)} ${f2(ix)} ${f2(iy)} cm /SigImg Do Q`);
  }

  const lines = appearance.lines || [];
  if (lines.length) {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    resources.Font = { SigF: font.ref };
    const size = Math.max(5, Math.min(appearance.fontSize || 8, (h * (appearance.imageBytes ? 0.34 : 0.9)) / lines.length));
    const top = appearance.imageBytes ? h * 0.36 : h;
    ops.push('BT', `/SigF ${f2(size)} Tf`, '0.1 0.1 0.1 rg');
    lines.forEach((line, i) => {
      const ty = top - size * (i + 1) * 1.15;
      ops.push(`1 0 0 1 ${f2(2)} ${f2(Math.max(1, ty))} Tm (${escapePdfText(line)}) Tj`);
    });
    ops.push('ET');
  }
  ops.push('Q');

  const stream = doc.context.flateStream(ops.join('\n'), {
    Type: 'XObject', Subtype: 'Form', FormType: 1,
    BBox: [0, 0, w, h],
    Resources: doc.context.obj(resources),
  });
  widget.set(PDFName.of('AP'), doc.context.obj({ N: doc.context.register(stream) }));
}

/**
 * Add a signature field to a PDF and sign it with a PKCS#12 certificate.
 *
 * pdf-lib rewrites the whole file, which invalidates any signature already in
 * it — callers must pass replaceExisting to accept that.
 */
async function signPdf(pdfBytes, options = {}) {
  const {
    p12Bytes, passphrase = '', page = 1, rect = null, reason = '', location = '',
    contactInfo = '', name = '', signingTime, pades = true, appearance = null,
    replaceExisting = false, tsaUrl = null, tsaPost = null,
  } = options;

  if (!p12Bytes || !p12Bytes.length) throw new Error('No certificate was provided.');
  const cert = signingCertOf(openP12(p12Bytes, passphrase));

  const existing = verify(pdfBytes);
  if (existing.length && !replaceExisting) {
    const err = new Error(`This document already carries ${existing.length} signature${existing.length === 1 ? '' : 's'}. Signing again rewrites the file and invalidates ${existing.length === 1 ? 'it' : 'them'}.`);
    err.code = 'ALREADY_SIGNED';
    err.signatures = existing.length;
    throw err;
  }

  const sign = async (signatureLength) => {
    const doc = await PDFDocument.load(Buffer.from(pdfBytes), { ignoreEncryption: true, updateMetadata: false });
    const pages = doc.getPages();
    const target = pages[Math.min(Math.max(1, page), pages.length) - 1];
    const widgetRect = rect && rect.length === 4 ? rect.map(Number) : [0, 0, 0, 0];

    pdflibAddPlaceholder({
      pdfPage: target,
      reason: reason || '',
      contactInfo: contactInfo || '',
      name: name || cert.subject.getField('CN')?.value || '',
      location: location || '',
      signingTime: signingTime ? new Date(signingTime) : undefined,
      signatureLength,
      subFilter: pades ? SUBFILTER_ETSI_CADES_DETACHED : SUBFILTER_ADOBE_PKCS7_DETACHED,
      widgetRect,
      appName: 'SKPdfEditor',
    });

    if (appearance && widgetRect.some((v) => v !== 0)) await drawWidgetAppearance(doc, target, widgetRect, appearance);

    // object streams would hide /ByteRange and /Contents from the byte scan
    const staged = await doc.save({ useObjectStreams: false });
    const signer = new P12Signer(Buffer.from(p12Bytes), { passphrase });
    const signed = Buffer.from(await signpdf.sign(Buffer.from(staged), signer, signingTime ? new Date(signingTime) : undefined));
    if (!tsaUrl) return new Uint8Array(signed);
    // a trusted timestamp over the signature value, from the chosen authority
    const sigs = findSignatures(signed);
    const cms = sigs.at(-1).cms;
    let token;
    try { token = await requestTimestamp(tsaUrl, Buffer.from(body(cms, cmsParts(cms).signatureEl)), { post: tsaPost }); }
    catch (e) { throw new Error(`Timestamp failed: ${e.message}`); }
    return new Uint8Array(replaceSignatureContents(signed, sigs.length, addTimestampToCms(cms, token)));
  };

  // Long certificate chains overflow the default placeholder; retry with more room.
  try { return await sign(8192); }
  catch (e) {
    if (!/exceed|placeholder|too small|does not fit/i.test(e.message || '')) throw e;
    return sign(32768);
  }
}

// ── verification ────────────────────────────────────────────────────────────

/** Decode a PDF string literal `(...)` or hex string `<...>`, honouring UTF-16BE. */
function pdfString(raw) {
  if (raw == null) return '';
  let s;
  if (raw.startsWith('<')) {
    const hex = raw.slice(1, -1).replace(/[^0-9a-fA-F]/g, '');
    s = Buffer.from(hex, 'hex').toString('latin1');
  } else {
    s = raw.slice(1, -1).replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (m, g) => {
      const simple = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' };
      return simple[g] ?? String.fromCharCode(parseInt(g, 8));
    });
  }
  if (s.charCodeAt(0) === 0xfe && s.charCodeAt(1) === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < s.length; i += 2) out += String.fromCharCode((s.charCodeAt(i) << 8) | s.charCodeAt(i + 1));
    return out;
  }
  return s;
}

/** `D:YYYYMMDDHHmmSS±HH'mm'` → ISO string. */
function pdfDate(raw) {
  const m = /D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(?:([+-Z])(\d{2})'?(\d{2})?)?/.exec(raw || '');
  if (!m) return null;
  const [, y, mo = '01', d = '01', h = '00', mi = '00', s = '00', tz, tzh = '00', tzm = '00'] = m;
  const offset = !tz || tz === 'Z' ? 'Z' : `${tz}${tzh}:${tzm}`;
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}${offset}`;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

function fieldIn(text, key) {
  const m = new RegExp(`/${key}\\s*(\\((?:[^\\\\()]|\\\\.)*\\)|<[0-9a-fA-F\\s]*>)`).exec(text);
  return m ? pdfString(m[1]) : '';
}

/** Locate every signature in the file by its /ByteRange and extract the CMS blob. */
function findSignatures(buf) {
  const text = buf.toString('latin1');
  const re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  const out = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    const [a, b, c, d] = m.slice(1, 5).map(Number);
    if (!(b > a && c >= b && d >= 0) || c + d > buf.length) continue;
    const gap = text.slice(b, c);
    const lt = gap.indexOf('<'), gt = gap.lastIndexOf('>');
    if (lt < 0 || gt <= lt) continue;
    const hex = gap.slice(lt + 1, gt).replace(/[^0-9a-fA-F]/g, '');
    // context for the sig dict: it brackets the Contents gap on both sides
    const context = text.slice(Math.max(0, m.index - 600), m.index) + text.slice(c, Math.min(text.length, c + 3000));
    out.push({ byteRange: [a, b, c, d], cms: Buffer.from(hex, 'hex'), context, signedBytes: Buffer.concat([buf.subarray(a, a + b), buf.subarray(c, c + d)]) });
  }
  return out;
}

function verifyCms(cms, signedBytes) {
  const result = { digestOk: false, signatureOk: false, cert: null, signingTime: null, digestAlgorithm: null, error: null };
  let p7;
  try {
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(cms.toString('binary')), { parseAllBytes: false });
    p7 = forge.pkcs7.messageFromAsn1(asn1);
  } catch (e) { result.error = `Signature could not be parsed: ${e.message}`; return result; }

  const raw = p7.rawCapture || {};
  const algo = OID_DIGEST[forge.asn1.derToOid(raw.digestAlgorithm)] || 'sha256';
  result.digestAlgorithm = algo;

  const attrs = raw.authenticatedAttributes || [];
  const findAttr = (oid) => attrs.find((a) => forge.asn1.derToOid(a.value[0].value) === oid);

  // 1. does the embedded message digest match the bytes the ByteRange covers?
  try {
    const md = forge.md[algo].create();
    md.update(signedBytes.toString('binary'));
    const computed = md.digest().getBytes();
    const mdAttr = findAttr(forge.pki.oids.messageDigest);
    const embedded = mdAttr ? mdAttr.value[1].value[0].value : null;
    result.digestOk = embedded != null && embedded === computed;
  } catch (e) { result.error = `Digest check failed: ${e.message}`; }

  // 2. is the signature over those attributes valid for one of the bundled certs?
  try {
    const set = forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SET, true, attrs);
    const md = forge.md[algo].create();
    md.update(forge.asn1.toDer(set).getBytes());
    const digest = md.digest().getBytes();
    for (const cert of p7.certificates || []) {
      try {
        if (cert.publicKey.verify(digest, raw.signature)) { result.signatureOk = true; result.cert = describeCert(cert); break; }
      } catch { /* try the next certificate */ }
    }
    if (!result.cert && p7.certificates?.length) result.cert = describeCert(p7.certificates[0]);
  } catch (e) { result.error = result.error || `Signature check failed: ${e.message}`; }

  const t = findAttr(forge.pki.oids.signingTime);
  if (t) { try { result.signingTime = new Date(t.value[1].value[0].value).toISOString(); } catch { /* keep null */ } }
  return result;
}

// ── trust: chain building ───────────────────────────────────────────────────
//
// Uses Node's X509Certificate rather than forge, so EC as well as RSA issuers
// verify. Certificates are taken from the CMS as the exact bytes the signer
// embedded — re-encoding them could break the issuer's signature over them.

/** Minimal DER walker: { tag, start, headerLength, length, end } per element. */
function derChildren(buf, start = 0, end = buf.length) {
  const out = [];
  let i = start;
  while (i < end) {
    const tag = buf[i];
    let len = buf[i + 1];
    let hl = 2;
    if (len & 0x80) {
      const n = len & 0x7f;
      len = 0;
      for (let k = 0; k < n; k++) len = len * 256 + buf[i + 2 + k];
      hl = 2 + n;
    }
    out.push({ tag, start: i, headerLength: hl, length: len, end: i + hl + len });
    i += hl + len;
  }
  return out;
}
const inner = (buf, el) => derChildren(buf, el.start + el.headerLength, el.end);
const slice = (buf, el) => buf.subarray(el.start, el.end);
const body = (buf, el) => buf.subarray(el.start + el.headerLength, el.end);

/** The certificates embedded in a CMS SignedData, as raw DER. */
function cmsCertificates(cms) {
  try {
    const [contentInfo] = derChildren(cms);
    const [, explicit] = inner(cms, contentInfo);
    const [signedData] = inner(cms, explicit);
    const certSet = inner(cms, signedData).find((el) => el.tag === 0xa0);
    return certSet ? inner(cms, certSet).filter((el) => el.tag === 0x30).map((el) => Buffer.from(slice(cms, el))) : [];
  } catch { return []; }
}

/** The pieces of a certificate an OCSP request needs, straight from its DER. */
function certParts(der) {
  const [cert] = derChildren(der);
  const [tbs] = inner(der, cert);
  const fields = inner(der, tbs);
  const off = fields[0].tag === 0xa0 ? 1 : 0;           // optional [0] version
  const serial = fields[off];
  const subject = fields[off + 4];
  const spki = fields[off + 5];
  const [, keyBits] = inner(der, spki);
  return {
    serialContent: Buffer.from(body(der, serial)),
    subjectDer: Buffer.from(slice(der, subject)),
    publicKeyBits: Buffer.from(body(der, keyBits).subarray(1)),   // drop the unused-bits byte
  };
}

let anchorCache = null;
/** Trust anchors: the Windows certificate store plus Mozilla's bundled roots. */
function defaultAnchors() {
  if (anchorCache) return anchorCache;
  const tls = require('node:tls');
  const pems = new Set();
  for (const kind of ['system', 'bundled']) {
    try { for (const pem of tls.getCACertificates(kind)) pems.add(pem); } catch { /* older runtimes */ }
  }
  if (!pems.size) for (const pem of tls.rootCertificates || []) pems.add(pem);
  anchorCache = [...pems].map((pem) => { try { return new X509Certificate(pem); } catch { return null; } }).filter(Boolean);
  return anchorCache;
}

const describeX509 = (c) => ({
  subject: c.subject.replace(/\n/g, ', '),
  issuer: c.issuer.replace(/\n/g, ', '),
  commonName: (/(?:^|\n)CN=([^\n]+)/.exec(c.subject) || [])[1] || c.subject.split('\n')[0],
  validFrom: new Date(c.validFrom).toISOString(),
  validTo: new Date(c.validTo).toISOString(),
  serial: c.serialNumber,
  ca: c.ca,
});

const issuedBy = (child, parent) => {
  try { return child.checkIssued(parent) && child.verify(parent.publicKey); } catch { return false; }
};
const normSerial = (s) => String(s || '').replace(/^0+/, '').toLowerCase();

/**
 * Build the chain from the signing certificate to a trust anchor.
 *
 * Returns { status, reason, chain, anchor, links } where status is:
 *   'trusted'   — chains to a trusted root and every certificate was valid when signed
 *   'untrusted' — self-signed, unknown issuer, untrusted root, or not valid at signing time
 *   'unknown'   — the signing certificate could not be read
 */
function assessTrust(cms, signerSerial, { anchors = defaultAnchors(), at = new Date() } = {}) {
  const pool = cmsCertificates(cms).map((der) => { try { return { der, x: new X509Certificate(der) }; } catch { return null; } }).filter(Boolean);
  const leaf = pool.find((p) => normSerial(p.x.serialNumber) === normSerial(signerSerial)) || pool[0];
  if (!leaf) return { status: 'unknown', reason: 'The signing certificate could not be read.', chain: [], links: [] };

  const chain = [leaf];
  const when = at instanceof Date ? at : new Date(at);
  let anchor = null;
  let reason = '';
  for (let depth = 0; depth < 10; depth++) {
    const cur = chain.at(-1).x;
    const self = anchors.find((a) => a.fingerprint256 === cur.fingerprint256);
    if (self) { anchor = self; break; }
    const trustedIssuer = anchors.find((a) => issuedBy(cur, a));
    if (trustedIssuer) { chain.push({ der: trustedIssuer.raw, x: trustedIssuer }); anchor = trustedIssuer; break; }
    if (issuedBy(cur, cur)) {
      reason = chain.length === 1
        ? 'The certificate is self-signed, so nothing vouches for who holds it.'
        : `The chain ends at “${describeX509(cur).commonName}”, which is not a trusted root on this computer.`;
      break;
    }
    const next = pool.find((p) => !chain.includes(p) && issuedBy(cur, p.x));
    if (!next) { reason = `The issuer “${(/(?:^|\n)CN=([^\n]+)/.exec(cur.issuer) || [])[1] || cur.issuer}” is not included in the signature and is not trusted on this computer.`; break; }
    chain.push(next);
  }

  const links = chain.map((p) => describeX509(p.x));
  if (anchor) {
    const notCa = chain.slice(1).find((p) => !p.x.ca);
    const invalid = chain.find((p) => when < new Date(p.x.validFrom) || when > new Date(p.x.validTo));
    if (notCa) reason = `“${describeX509(notCa.x).commonName}” is not a certificate authority, so it cannot vouch for others.`;
    else if (invalid) reason = `“${describeX509(invalid.x).commonName}” was not valid at the signing time.`;
  }
  return {
    status: anchor && !reason ? 'trusted' : 'untrusted',
    reason: anchor && !reason ? `Issued through ${links.at(-1).commonName}, which this computer trusts.` : reason || 'The certificate could not be traced to a trusted root.',
    anchor: anchor ? describeX509(anchor).commonName : null,
    chain: links,
    ders: chain.map((p) => Buffer.from(p.der)),
  };
}

// ── revocation: OCSP ────────────────────────────────────────────────────────
//
// Only ever run when the user asks: it contacts the certificate authority's
// server, which learns that this certificate is being checked.

const der = {
  len: (n) => (n < 0x80 ? Buffer.from([n]) : (() => { const b = []; while (n) { b.unshift(n & 0xff); n = Math.floor(n / 256); } return Buffer.from([0x80 | b.length, ...b]); })()),
  tlv: (tag, content) => Buffer.concat([Buffer.from([tag]), der.len(content.length), content]),
  seq: (...parts) => der.tlv(0x30, Buffer.concat(parts)),
  oid: (dotted) => {
    const [a, b, ...rest] = dotted.split('.').map(Number);
    const bytes = [a * 40 + b];
    for (const n of rest) { const v = []; let x = n; do { v.unshift(x & 0x7f); x = Math.floor(x / 128); } while (x); bytes.push(...v.map((q, i) => (i < v.length - 1 ? q | 0x80 : q))); }
    return der.tlv(0x06, Buffer.from(bytes));
  },
  octets: (b) => der.tlv(0x04, b),
  int: (content) => der.tlv(0x02, content),
  null: () => Buffer.from([0x05, 0x00]),
};
const sha1 = (b) => require('node:crypto').createHash('sha1').update(b).digest();

function ocspRequest(leafDer, issuerDer) {
  const leaf = certParts(leafDer), issuer = certParts(issuerDer);
  const certId = der.seq(der.seq(der.oid('1.3.14.3.2.26'), der.null()), der.octets(sha1(issuer.subjectDer)), der.octets(sha1(issuer.publicKeyBits)), der.int(leaf.serialContent));
  return { body: der.seq(der.seq(der.seq(der.seq(certId)))), serial: leaf.serialContent };
}

const SIG_HASH = {
  '1.2.840.113549.1.1.5': 'sha1', '1.2.840.113549.1.1.11': 'sha256', '1.2.840.113549.1.1.12': 'sha384', '1.2.840.113549.1.1.13': 'sha512',
  '1.2.840.10045.4.1': 'sha1', '1.2.840.10045.4.3.2': 'sha256', '1.2.840.10045.4.3.3': 'sha384', '1.2.840.10045.4.3.4': 'sha512',
};
function oidOf(buf, el) {
  const b = body(buf, el);
  const parts = [Math.floor(b[0] / 40), b[0] % 40];
  let v = 0;
  for (let i = 1; i < b.length; i++) { v = v * 128 + (b[i] & 0x7f); if (!(b[i] & 0x80)) { parts.push(v); v = 0; } }
  return parts.join('.');
}
const genTime = (buf, el) => {
  const s = body(buf, el).toString('latin1');
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(s);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])).toISOString() : null;
};

/**
 * Parse and authenticate an OCSP response for one certificate. The response
 * must be signed by the issuer, or by a responder the issuer authorised for
 * OCSP signing — otherwise anyone on the network could answer "good".
 */
function parseOcspResponse(resp, serial, issuerX) {
  const [top] = derChildren(resp);
  const [status, bytesEl] = inner(resp, top);
  const code = body(resp, status)[0];
  if (code !== 0) return { status: 'error', detail: `The responder refused the request (status ${code}).` };
  const [responseBytes] = inner(resp, bytesEl);
  const [, octets] = inner(resp, responseBytes);
  const basic = Buffer.from(body(resp, octets));
  const [basicSeq] = derChildren(basic);
  const [tbs, sigAlg, sigBits, certsEl] = inner(basic, basicSeq);
  const hash = SIG_HASH[oidOf(basic, inner(basic, sigAlg)[0])];
  if (!hash) return { status: 'error', detail: 'The response uses a signature algorithm this app does not check.' };
  const signature = body(basic, sigBits).subarray(1);
  const crypto = require('node:crypto');

  const candidates = [issuerX];
  if (certsEl) {
    for (const el of inner(basic, inner(basic, certsEl)[0])) {
      try {
        const x = new X509Certificate(Buffer.from(slice(basic, el)));
        // a delegated responder must be issued by the CA and carry id-kp-OCSPSigning
        if (issuedBy(x, issuerX) && (x.keyUsage || []).includes('1.3.6.1.5.5.7.3.9')) candidates.push(x);
      } catch { /* skip */ }
    }
  }
  const signed = slice(basic, tbs);
  const authentic = candidates.some((x) => { try { return crypto.verify(hash, signed, x.publicKey, signature); } catch { return false; } });
  if (!authentic) return { status: 'error', detail: 'The revocation response was not signed by the certificate authority.' };

  const tbsFields = inner(basic, tbs);
  const off = tbsFields[0].tag === 0xa0 ? 1 : 0;
  const producedAt = genTime(basic, tbsFields[off + 1]);
  for (const single of inner(basic, tbsFields[off + 2])) {
    const [certId, certStatus] = inner(basic, single);
    const serialEl = inner(basic, certId)[3];
    if (!body(basic, serialEl).equals(serial)) continue;
    if (certStatus.tag === 0x80) return { status: 'good', producedAt };
    if (certStatus.tag === 0xa1) {
      const revokedAt = genTime(basic, inner(basic, certStatus)[0]);
      return { status: 'revoked', revokedAt, producedAt };
    }
    return { status: 'unknown', producedAt, detail: 'The responder does not know this certificate.' };
  }
  return { status: 'error', detail: 'The response did not mention this certificate.' };
}

const ocspUrl = (x) => (/OCSP - URI:(\S+)/.exec(x.infoAccess || '') || [])[1] || null;

/**
 * Ask each certificate's OCSP responder whether it has been revoked.
 * `post(url, body)` → response bytes; injectable for tests.
 */
async function checkRevocation(chainDers, { signingTime, post } = {}) {
  const send = post || (async (url, bodyBytes) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/ocsp-request' }, body: bodyBytes, signal: ctrl.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    } finally { clearTimeout(timer); }
  });
  const results = [];
  // the root vouches for itself; check each certificate below it
  for (let i = 0; i < chainDers.length - 1; i++) {
    const x = new X509Certificate(chainDers[i]);
    const issuer = new X509Certificate(chainDers[i + 1]);
    const name = describeX509(x).commonName;
    const url = ocspUrl(x);
    if (!url) { results.push({ name, status: 'unavailable', detail: 'This certificate names no revocation service.' }); continue; }
    try {
      const { body: reqBody, serial } = ocspRequest(chainDers[i], chainDers[i + 1]);
      const r = parseOcspResponse(await send(url, reqBody), serial, issuer);
      if (r.status === 'revoked' && signingTime && new Date(r.revokedAt) > new Date(signingTime)) {
        r.detail = 'Revoked after the document was signed.';
        r.revokedAfterSigning = true;
      }
      results.push({ name, url, ...r });
    } catch (e) {
      results.push({ name, url, status: 'error', detail: `Could not reach the revocation service: ${e.message}` });
    }
  }
  const worst = results.find((r) => r.status === 'revoked' && !r.revokedAfterSigning) ? 'revoked'
    : results.some((r) => r.status === 'error' || r.status === 'unknown' || r.status === 'unavailable') ? 'incomplete'
    : results.some((r) => r.status === 'revoked') ? 'revokedLater' : 'good';
  return { status: results.length ? worst : 'incomplete', checks: results };
}

/** Online revocation check for signature `index` (1-based) of a PDF. */
async function checkSignatureRevocation(pdfBytes, index, opts = {}) {
  const buf = Buffer.from(pdfBytes);
  const sig = findSignatures(buf)[index - 1];
  if (!sig) throw new Error('No such signature.');
  const res = verifyCms(sig.cms, sig.signedBytes);
  const trust = assessTrust(sig.cms, res.cert?.serial, opts);
  if (trust.ders.length < 2) return { status: 'incomplete', checks: [{ name: res.cert?.commonName || 'Signer', status: 'unavailable', detail: 'Without an issuing authority there is no revocation service to ask.' }] };
  return checkRevocation(trust.ders, { signingTime: res.signingTime, post: opts.post });
}

// ── trusted timestamps (RFC 3161) ────────────────────────────────────────────
//
// A timestamp token is a CMS signed by a timestamp authority (TSA) over a
// TSTInfo that holds a hash of what was timestamped and the time. Inside a
// signature it sits in the SignerInfo's unsigned attributes and covers the
// signature value — proof the signature existed at that time. A whole
// "document timestamp" (/SubFilter /ETSI.RFC3161) covers the signed bytes.

const OID = {
  timestampToken: '1.2.840.113549.1.9.16.2.14',
  tstInfo: '1.2.840.113549.1.9.16.1.4',
  messageDigest: '1.2.840.113549.1.9.4',
  timeStamping: '1.3.6.1.5.5.7.3.8',
};
const HASH_OID = { '1.3.14.3.2.26': 'sha1', '2.16.840.1.101.3.4.2.1': 'sha256', '2.16.840.1.101.3.4.2.2': 'sha384', '2.16.840.1.101.3.4.2.3': 'sha512' };
const HASH_TO_OID = Object.fromEntries(Object.entries(HASH_OID).map(([o, h]) => [h, o]));
const digest = (alg, data) => require('node:crypto').createHash(alg).update(data).digest();

/** The parts of a CMS SignedData we need, with element positions for rewriting. */
function cmsParts(cms) {
  const [contentInfo] = derChildren(cms);
  const [, explicit] = inner(cms, contentInfo);
  const [signedData] = inner(cms, explicit);
  const sdKids = inner(cms, signedData);
  const encap = sdKids.find((el, i) => i > 1 && el.tag === 0x30);
  const signerInfos = sdKids.at(-1);
  const [signerInfo] = inner(cms, signerInfos);
  const siKids = inner(cms, signerInfo);
  const sidIndex = 1;
  const digestAlgEl = siKids[2];
  const signedAttrs = siKids.find((el) => el.tag === 0xa0) || null;
  const sigIndex = siKids.findIndex((el, i) => i > 2 && el.tag === 0x04);
  const unsignedAttrs = siKids.find((el) => el.tag === 0xa1) || null;
  return { contentInfo, explicit, signedData, sdKids, encap, signerInfos, signerInfo, siKids, sidIndex, digestAlgEl, signedAttrs, signatureEl: siKids[sigIndex], unsignedAttrs };
}

/** Attributes of an [0]/[1] attribute set as { oid, values: [elements] }. */
function attributesOf(buf, setEl) {
  if (!setEl) return [];
  return inner(buf, setEl).map((attr) => {
    const [oidEl, valuesEl] = inner(buf, attr);
    return { oid: oidOf(buf, oidEl), values: inner(buf, valuesEl) };
  });
}

/** The RFC 3161 token embedded in a signature, as DER, or null. */
function timestampTokenOf(cms) {
  try {
    const p = cmsParts(cms);
    const a = attributesOf(cms, p.unsignedAttrs).find((x) => x.oid === OID.timestampToken);
    return a ? Buffer.from(slice(cms, a.values[0])) : null;
  } catch { return null; }
}

/**
 * Check a timestamp token against the data it should cover.
 * Returns { valid, time, tsa, trusted, trustReason, reason }.
 */
function verifyTimestampToken(token, coveredData, opts = {}) {
  const out = { valid: false, time: null, tsa: null, trusted: false, trustReason: '', reason: '' };
  try {
    const p = cmsParts(token);
    const [typeEl, eContent] = inner(token, p.encap);
    if (oidOf(token, typeEl) !== OID.tstInfo) { out.reason = 'The token does not contain timestamp information.'; return out; }
    const [octets] = inner(token, eContent);
    const tst = Buffer.from(body(token, octets));
    const tstKids = inner(tst, derChildren(tst)[0]);
    const [algId, hashed] = inner(tst, tstKids[2]);
    const imprintAlg = HASH_OID[oidOf(tst, inner(tst, algId)[0])];
    const time = genTime(tst, tstKids[4]);
    out.time = time;
    if (!imprintAlg) { out.reason = 'The timestamp uses an unsupported hash.'; return out; }
    if (!digest(imprintAlg, coveredData).equals(Buffer.from(body(tst, hashed)))) { out.reason = 'The timestamp was issued for different data.'; return out; }

    // the TSA's own signature over its signed attributes
    const alg = HASH_OID[oidOf(token, inner(token, p.digestAlgEl)[0])] || 'sha256';
    const md = attributesOf(token, p.signedAttrs).find((a) => a.oid === OID.messageDigest);
    if (!md || !digest(alg, tst).equals(Buffer.from(body(token, md.values[0])))) { out.reason = 'The timestamp information does not match the authority’s signature.'; return out; }
    const signedAttrsDer = Buffer.from(slice(token, p.signedAttrs));
    signedAttrsDer[0] = 0x31;               // signed as a SET, stored as [0]
    const sid = inner(token, p.siKids[p.sidIndex]);
    const serial = sid.length === 2 ? Buffer.from(body(token, sid[1])).toString('hex') : null;
    const certs = cmsCertificates(token).map((d) => { try { return new X509Certificate(d); } catch { return null; } }).filter(Boolean);
    const tsaCert = certs.find((c) => serial && normSerial(c.serialNumber) === normSerial(serial))
      || certs.find((c) => (c.keyUsage || []).includes(OID.timeStamping)) || certs[0];
    if (!tsaCert) { out.reason = 'The timestamp does not include the authority’s certificate.'; return out; }
    const crypto = require('node:crypto');
    if (!crypto.verify(alg, signedAttrsDer, tsaCert.publicKey, Buffer.from(body(token, p.signatureEl)))) { out.reason = 'The timestamp authority’s signature is not valid.'; return out; }
    out.tsa = describeX509(tsaCert).commonName;
    out.valid = true;
    const trust = assessTrust(token, tsaCert.serialNumber, { ...opts, at: time ? new Date(time) : new Date() });
    out.trusted = trust.status === 'trusted' && (tsaCert.keyUsage || []).includes(OID.timeStamping);
    out.trustReason = trust.status === 'trusted' && !out.trusted ? 'The certificate is not authorised for timestamping.' : trust.reason;
  } catch (e) {
    out.reason = `The timestamp could not be read: ${e.message}`;
  }
  return out;
}

/** An RFC 3161 request for `data`, hashed with sha256. */
function timestampRequest(data) {
  const nonce = require('node:crypto').randomBytes(8);
  nonce[0] &= 0x7f;                        // keep the INTEGER positive
  return der.seq(
    der.int(Buffer.from([1])),
    der.seq(der.seq(der.oid(HASH_TO_OID.sha256), der.null()), der.octets(digest('sha256', data))),
    der.int(nonce),
    Buffer.from([0x01, 0x01, 0xff]),       // certReq TRUE: include the TSA certificate
  );
}

/** Ask a TSA for a token over `data`. `post(url, body)` → response bytes; injectable for tests. */
async function requestTimestamp(url, data, { post } = {}) {
  const send = post || (async (u, reqBody) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const r = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/timestamp-query' }, body: reqBody, signal: ctrl.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    } finally { clearTimeout(timer); }
  });
  const resp = Buffer.from(await send(url, timestampRequest(data)));
  const [top] = derChildren(resp);
  const [statusInfo, token] = inner(resp, top);
  const status = body(resp, inner(resp, statusInfo)[0])[0];
  if (status > 1 || !token) throw new Error(`the timestamp authority refused the request (status ${status})`);
  return Buffer.from(slice(resp, token));
}

/**
 * Put a timestamp token into a signature's unsigned attributes. Every
 * enclosing length is rebuilt; the signed bytes are untouched.
 */
function addTimestampToCms(cms, token) {
  const p = cmsParts(cms);
  const attr = der.seq(der.oid(OID.timestampToken), der.tlv(0x31, token));
  const unsigned = p.unsignedAttrs
    ? der.tlv(0xa1, Buffer.concat([Buffer.from(body(cms, p.unsignedAttrs)), attr]))
    : der.tlv(0xa1, attr);
  const siBody = Buffer.concat([...p.siKids.filter((el) => el.tag !== 0xa1).map((el) => Buffer.from(slice(cms, el))), unsigned]);
  const signerInfo = der.seq(siBody);
  const others = inner(cms, p.signerInfos).slice(1).map((el) => Buffer.from(slice(cms, el)));
  const signerInfos = der.tlv(0x31, Buffer.concat([signerInfo, ...others]));
  const signedData = der.seq(Buffer.concat([...p.sdKids.slice(0, -1).map((el) => Buffer.from(slice(cms, el))), signerInfos]));
  const [typeEl] = inner(cms, p.contentInfo);
  return der.seq(Buffer.from(slice(cms, typeEl)), der.tlv(0xa0, signedData));
}

/** Rewrite the /Contents of signature `index` (1-based) with new CMS bytes, in place. */
function replaceSignatureContents(pdf, index, cms) {
  const buf = Buffer.from(pdf);
  const sig = findSignatures(buf)[index - 1];
  const [, b, c] = sig.byteRange;
  const room = c - b - 2;                   // hex digits between < and >
  const hex = cms.toString('hex');
  if (hex.length > room) throw new Error('the timestamp does not fit in the space reserved for the signature');
  buf.write(hex.padEnd(room, '0'), b + 1, 'latin1');
  return buf;
}

/**
 * Verify every signature in a PDF.
 *
 * Checks document integrity (the signed digest still matches the bytes), that
 * the signature is cryptographically valid for its certificate, and whether the
 * certificate chains to a root this computer trusts. Revocation needs the
 * network and is a separate, user-initiated call (checkSignatureRevocation).
 * The signing time comes from a trusted timestamp when the signature carries a
 * valid one, otherwise it is the time the signer claims.
 */
function verify(pdfBytes, opts = {}) {
  const buf = Buffer.from(pdfBytes);
  return findSignatures(buf).map((sig, i) => {
    const subFilter = (/\/SubFilter\s*\/([\w.]+)/.exec(sig.context) || [])[1] || '';
    if (subFilter === 'ETSI.RFC3161') return documentTimestamp(sig, buf, i, opts);
    const res = verifyCms(sig.cms, sig.signedBytes);
    const token = timestampTokenOf(sig.cms);
    const timestamp = token ? verifyTimestampToken(token, Buffer.from(body(sig.cms, cmsParts(sig.cms).signatureEl)), opts) : null;
    const claimed = res.signingTime || pdfDate(fieldIn(sig.context, 'M'));
    const signingTime = timestamp?.valid ? timestamp.time : claimed;
    const { ders, ...trust } = assessTrust(sig.cms, res.cert?.serial, { ...opts, at: signingTime ? new Date(signingTime) : new Date() });
    void ders;
    const [, b, c, d] = sig.byteRange;
    // trailing whitespace after the last signed byte is normal; real content is not
    const trailing = buf.subarray(c + d).toString('latin1').trim();
    const cert = res.cert;
    const now = Date.now();
    return {
      index: i + 1,
      name: fieldIn(sig.context, 'Name') || cert?.commonName || 'Unknown',
      reason: fieldIn(sig.context, 'Reason'),
      location: fieldIn(sig.context, 'Location'),
      contactInfo: fieldIn(sig.context, 'ContactInfo'),
      subFilter,
      kind: 'signature',
      signingTime,
      claimedTime: claimed,
      timeSource: timestamp?.valid ? 'timestamp' : 'claimed',
      timestamp,
      digestAlgorithm: res.digestAlgorithm,
      certificate: cert,
      certExpiredAtCheck: cert ? new Date(cert.validTo).getTime() < now : null,
      trust,
      documentUnmodified: res.digestOk,
      signatureValid: res.signatureOk,
      coversWholeDocument: trailing.length === 0,
      bytesSigned: b + d,
      bytesTotal: buf.length,
      error: res.error,
    };
  });
}

/** A document timestamp: the whole CMS is a TSA token over the signed bytes. */
function documentTimestamp(sig, buf, i, opts) {
  const ts = verifyTimestampToken(sig.cms, sig.signedBytes, opts);
  const [, b, c, d] = sig.byteRange;
  const trailing = buf.subarray(c + d).toString('latin1').trim();
  return {
    index: i + 1, kind: 'timestamp', name: ts.tsa || 'Timestamp authority', subFilter: 'ETSI.RFC3161',
    reason: '', location: '', contactInfo: '',
    signingTime: ts.time, claimedTime: null, timeSource: ts.valid ? 'timestamp' : 'claimed', timestamp: ts,
    digestAlgorithm: null, certificate: null, certExpiredAtCheck: null,
    trust: { status: ts.trusted ? 'trusted' : 'untrusted', reason: ts.trustReason || ts.reason, chain: [], anchor: null },
    documentUnmodified: ts.valid, signatureValid: ts.valid, coversWholeDocument: trailing.length === 0,
    bytesSigned: b + d, bytesTotal: buf.length, error: ts.valid ? null : ts.reason,
  };
}

module.exports = {
  certInfo, signPdf, verify, checkSignatureRevocation, assessTrust, checkRevocation, cmsCertificates,
  timestampTokenOf, verifyTimestampToken, requestTimestamp, addTimestampToCms,
};
