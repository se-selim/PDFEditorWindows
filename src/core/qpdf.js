// qpdf-backed operations (compress lossless, linearize, repair, encrypt, decrypt).
// Bytes go through temp files because qpdf is a separate process.
const api = () => window.pdfEditor;
import { checkpoint, runHelper } from './tasks.js';

export async function qpdfAvailable() {
  const r = await api().locateHelper('qpdf');
  return { available: !!r.path, path: r.path, hint: r.hint };
}

async function withTemp(bytes, ext = 'pdf') {
  const inPath = await api().tempFile(bytes, ext);
  const dir = inPath.slice(0, inPath.lastIndexOf(inPath.includes('\\') ? '\\' : '/'));
  const outPath = await api().pathJoin(dir, 'out.pdf');
  return { inPath, outPath, dir, cleanup: () => api().remove(dir).catch(() => {}) };
}

async function runQpdf(bytes, args, { password, signal } = {}) {
  checkpoint(signal);
  const t = await withTemp(bytes);
  try {
    const full = [];
    if (password) full.push(`--password=${password}`);
    full.push(...args, t.inPath, t.outPath);
    await runHelper(api(), 'qpdf', full, {}, signal);
    const out = await api().readFile(t.outPath);
    checkpoint(signal);
    return new Uint8Array(out);
  } finally { await t.cleanup(); }
}

export const compressLossless = (bytes, opts) => runQpdf(bytes, ['--recompress-flate', '--compression-level=9', '--object-streams=generate', '--optimize-images', '--remove-unreferenced-resources=yes'], opts);
export const linearize = (bytes, opts) => runQpdf(bytes, ['--linearize', '--object-streams=generate'], opts);
export const decrypt = (bytes, password) => runQpdf(bytes, ['--decrypt'], { password });

export async function repair(bytes) {
  // qpdf rebuilds the xref on read; --warning-exit-0 keeps exit 0 with warnings.
  return runQpdf(bytes, ['--warning-exit-0', '--object-streams=generate']);
}

export async function encrypt(bytes, { userPassword = '', ownerPassword = '', allowPrint = true, allowCopy = true, allowAnnotate = true, allowModify = false, bits = 256, currentPassword } = {}) {
  const owner = ownerPassword || userPassword;
  const args = ['--encrypt', `--user-password=${userPassword}`, `--owner-password=${owner}`, `--bits=${bits}`,
    `--print=${allowPrint ? 'full' : 'none'}`, `--modify=${allowModify ? 'all' : allowAnnotate ? 'annotate' : 'none'}`,
    `--extract=${allowCopy ? 'y' : 'n'}`, `--annotate=${allowAnnotate ? 'y' : 'n'}`, '--'];
  return runQpdf(bytes, args, { password: currentPassword });
}

export async function check(bytes) {
  const t = await withTemp(bytes);
  try {
    const r = await api().runHelper('qpdf', ['--check', t.inPath]);
    return { ok: true, output: r.stdout + r.stderr };
  } catch (e) { return { ok: false, output: e.message }; }
  finally { t.cleanup(); }
}

export async function isEncrypted(bytes) {
  const t = await withTemp(bytes);
  try { await api().runHelper('qpdf', ['--is-encrypted', t.inPath]); return true; }
  catch { return false; }
  finally { t.cleanup(); }
}

export async function jsonInfo(bytes) {
  const t = await withTemp(bytes);
  try { const r = await api().runHelper('qpdf', ['--json', '--json-key=encrypt', '--json-key=pages', t.inPath]); return JSON.parse(r.stdout); }
  catch { return null; }
  finally { t.cleanup(); }
}
