// Certificate-based (PAdES / PKCS#7) digital signatures.
//
// All key material stays in the main process: the renderer sends the document
// bytes plus the path of a .pfx/.p12 and its passphrase, and gets signed bytes
// back. The passphrase is never persisted and the key is never exposed to the
// web context. The crypto itself lives in the pre-bundled vendor module because
// the packaged app ships no node_modules (see package.json > build.files).
const { ipcMain } = require('electron');
const fs = require('node:fs');

const signing = require('../vendor/signing.cjs');

const readP12 = (p12Path) => {
  try { return fs.readFileSync(p12Path); }
  catch { throw new Error('The certificate file could not be read. Check that it still exists.'); }
};

function register() {
  // Describe the certificate that would sign, so the UI can show it first.
  ipcMain.handle('sign:certInfo', async (_e, p12Path, passphrase) => signing.certInfo(readP12(p12Path), passphrase || ''));

  ipcMain.handle('sign:apply', async (_e, pdfBytes, options = {}) => {
    const { p12Path, passphrase, ...rest } = options;
    try {
      const out = await signing.signPdf(Buffer.from(pdfBytes), { ...rest, p12Bytes: readP12(p12Path), passphrase: passphrase || '' });
      return { ok: true, bytes: out };
    } catch (e) {
      // ALREADY_SIGNED is a decision for the user, not a failure — keep it distinguishable.
      return { ok: false, code: e.code || null, message: e.message, signatures: e.signatures ?? null };
    }
  });

  ipcMain.handle('sign:verify', async (_e, pdfBytes) => signing.verify(Buffer.from(pdfBytes)));

  // Contacts the certificate authority, so it only ever runs when the user asks.
  ipcMain.handle('sign:revocation', async (_e, pdfBytes, index) => signing.checkSignatureRevocation(Buffer.from(pdfBytes), index));
}

module.exports = { register };
