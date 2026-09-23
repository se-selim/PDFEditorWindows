// Certificate handling, CMS signing and signature verification for the main
// process. Bundled to electron/vendor/signing.cjs — see bundle-main-deps.mjs.
//
// The renderer prepares the PDF (signature placeholder + appearance) and hands
// the bytes over; the private key and its passphrase never leave this process.
const forge = require('node-forge');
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
    replaceExisting = false,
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
      appName: 'PDF Editor',
    });

    if (appearance && widgetRect.some((v) => v !== 0)) await drawWidgetAppearance(doc, target, widgetRect, appearance);

    // object streams would hide /ByteRange and /Contents from the byte scan
    const staged = await doc.save({ useObjectStreams: false });
    const signer = new P12Signer(Buffer.from(p12Bytes), { passphrase });
    return new Uint8Array(await signpdf.sign(Buffer.from(staged), signer, signingTime ? new Date(signingTime) : undefined));
  };

  // Long certificate chains overflow the default placeholder; retry with more room.
  try { return await sign(8192); }
  catch (e) {
    if (!/exceed|placeholder|too small/i.test(e.message || '')) throw e;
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

/**
 * Verify every signature in a PDF.
 *
 * Checks document integrity (the signed digest still matches the bytes) and
 * that the signature is cryptographically valid for its certificate. It does
 * NOT establish trust: no chain building against a root store, no revocation
 * (CRL/OCSP) and no timestamp-token validation. The UI says so.
 */
function verify(pdfBytes) {
  const buf = Buffer.from(pdfBytes);
  return findSignatures(buf).map((sig, i) => {
    const res = verifyCms(sig.cms, sig.signedBytes);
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
      subFilter: (/\/SubFilter\s*\/([\w.]+)/.exec(sig.context) || [])[1] || '',
      signingTime: res.signingTime || pdfDate(fieldIn(sig.context, 'M')),
      digestAlgorithm: res.digestAlgorithm,
      certificate: cert,
      certExpiredAtCheck: cert ? new Date(cert.validTo).getTime() < now : null,
      documentUnmodified: res.digestOk,
      signatureValid: res.signatureOk,
      coversWholeDocument: trailing.length === 0,
      bytesSigned: b + d,
      bytesTotal: buf.length,
      error: res.error,
    };
  });
}

module.exports = { certInfo, signPdf, verify };
