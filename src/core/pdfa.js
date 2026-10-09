// PDF/A: making a document fit for long-term archiving, and saying honestly
// what could not be made to fit.
//
// Conversion here fixes everything that is a matter of document structure —
// output intent, XMP identification, file ID, scripts, attachments, annotation
// flags, forbidden form features — and embeds metric-compatible replacements
// for the 14 standard fonts when the file uses them without embedding. Any
// other missing font, and anything else repair cannot reach, comes back as a
// blocker from a PDF/A preflight of the result rather than being papered over.
import { PDFName, PDFDict, PDFArray, PDFNumber, PDFHexString, PDFString } from 'pdf-lib';
import { load, save } from './pdfOps.js';
import { inventory, judge, STATUS } from './preflight.js';
import { embedStandardFonts } from './fontEmbed.js';

// ── an sRGB ICC profile, built rather than shipped ──────────────────────────

const ascii = (s) => Array.from(s, (ch) => ch.charCodeAt(0));
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n) => [(n >>> 8) & 255, n & 255];
const s15 = (v) => u32(Math.round(v * 65536) >>> 0);
const pad4 = (arr) => { while (arr.length % 4) arr.push(0); return arr; };

/**
 * A version 2 display profile for sRGB (IEC 61966-2.1): D50-adapted
 * primaries and the sRGB tone curve. About 3 KB; valid as a PDF/A output
 * intent destination profile.
 */
export function srgbIccProfile() {
  const xyz = (x, y, z) => [...ascii('XYZ '), 0, 0, 0, 0, ...s15(x), ...s15(y), ...s15(z)];
  const desc = (text) => pad4([
    ...ascii('desc'), 0, 0, 0, 0, ...u32(text.length + 1), ...ascii(text), 0,
    ...u32(0), ...u32(0), ...u16(0), 0, ...new Array(67).fill(0),
  ]);
  const cprt = (text) => pad4([...ascii('text'), 0, 0, 0, 0, ...ascii(text), 0]);
  const curve = (() => {
    const n = 1024;
    const out = [...ascii('curv'), 0, 0, 0, 0, ...u32(n)];
    for (let i = 0; i < n; i++) {
      const x = i / (n - 1);
      const y = x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      out.push(...u16(Math.round(y * 65535)));
    }
    return pad4(out);
  })();

  const tags = [
    ['desc', desc('sRGB IEC61966-2.1')],
    ['cprt', cprt('No copyright, use freely')],
    ['wtpt', xyz(0.9642, 1.0, 0.8249)],
    ['rXYZ', xyz(0.4360747, 0.2225045, 0.0139322)],
    ['gXYZ', xyz(0.3850649, 0.7168786, 0.0971045)],
    ['bXYZ', xyz(0.1430804, 0.0606169, 0.7141733)],
    ['rTRC', curve], ['gTRC', curve], ['bTRC', curve],
  ];

  const tableSize = 4 + tags.length * 12;
  let offset = 128 + tableSize;
  const table = [...u32(tags.length)];
  const body = [];
  const placed = new Map();           // the three curves share one copy of the data
  for (const [sig, data] of tags) {
    let at = placed.get(data);
    if (at == null) { at = offset; placed.set(data, at); body.push(...data); offset += data.length; }
    table.push(...ascii(sig), ...u32(at), ...u32(data.length));
  }

  const size = 128 + table.length + body.length;
  const now = new Date();
  const header = [
    ...u32(size), 0, 0, 0, 0, 0x02, 0x10, 0, 0,
    ...ascii('mntr'), ...ascii('RGB '), ...ascii('XYZ '),
    ...u16(now.getUTCFullYear()), ...u16(now.getUTCMonth() + 1), ...u16(now.getUTCDate()),
    ...u16(now.getUTCHours()), ...u16(now.getUTCMinutes()), ...u16(now.getUTCSeconds()),
    ...ascii('acsp'), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0,                 // device attributes
    0, 0, 0, 0,                             // rendering intent: perceptual
    ...s15(0.9642), ...s15(1.0), ...s15(0.8249),
    0, 0, 0, 0,                             // creator
    ...new Array(44).fill(0),               // profile ID + reserved
  ];
  return new Uint8Array([...header, ...table, ...body]);
}

// ── XMP ─────────────────────────────────────────────────────────────────────

const xmlEscape = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const xmpDate = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

/**
 * An XMP packet whose values match the Info dictionary exactly, as PDF/A requires.
 * `extra` is additional rdf:Description markup (e.g. Factur-X properties and
 * their extension schema), inserted as-is.
 */
export function buildXmp({ part, conformance, title, author, subject, keywords, creator, producer, created, modified, extra = '' }) {
  const optional = (tag, value) => (value ? tag(value) : '');
  return `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">
   <pdfaid:part>${part}</pdfaid:part>
   <pdfaid:conformance>${conformance}</pdfaid:conformance>
  </rdf:Description>
  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">
   <dc:format>application/pdf</dc:format>
   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xmlEscape(title)}</rdf:li></rdf:Alt></dc:title>${optional((v) => `
   <dc:creator><rdf:Seq><rdf:li>${xmlEscape(v)}</rdf:li></rdf:Seq></dc:creator>`, author)}${optional((v) => `
   <dc:description><rdf:Alt><rdf:li xml:lang="x-default">${xmlEscape(v)}</rdf:li></rdf:Alt></dc:description>`, subject)}
  </rdf:Description>
  <rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/">
   <xmp:CreateDate>${xmpDate(created)}</xmp:CreateDate>
   <xmp:ModifyDate>${xmpDate(modified)}</xmp:ModifyDate>
   <xmp:MetadataDate>${xmpDate(modified)}</xmp:MetadataDate>${optional((v) => `
   <xmp:CreatorTool>${xmlEscape(v)}</xmp:CreatorTool>`, creator)}
  </rdf:Description>
  <rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
   <pdf:Producer>${xmlEscape(producer)}</pdf:Producer>${optional((v) => `
   <pdf:Keywords>${xmlEscape(v)}</pdf:Keywords>`, keywords)}
  </rdf:Description>${extra ? `\n${extra}` : ''}
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
}

// ── conversion ──────────────────────────────────────────────────────────────

const nameOf = (v) => (v instanceof PDFName ? v.asString().slice(1) : null);

function randomId() {
  const bytes = new Uint8Array(16);
  (globalThis.crypto?.getRandomValues ? globalThis.crypto.getRandomValues(bytes) : bytes.forEach((_, i) => { bytes[i] = Math.floor(Math.random() * 256); }));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Put the sRGB PDF/A output intent first, keeping any non-PDF/A intents. */
export function addOutputIntent(doc) {
  const ctx = doc.context;
  const cat = doc.catalog;
  const profile = ctx.register(ctx.flateStream(srgbIccProfile(), { N: 3 }));
  const intent = ctx.obj({
    Type: 'OutputIntent', S: 'GTS_PDFA1',
    OutputConditionIdentifier: PDFString.of('sRGB IEC61966-2.1'),
    Info: PDFString.of('sRGB IEC61966-2.1'),
    RegistryName: PDFString.of('http://www.color.org'),
    DestOutputProfile: profile,
  });
  const existing = cat.lookupMaybe(PDFName.of('OutputIntents'), PDFArray);
  const others = (existing?.asArray() || []).filter((r) => nameOf(ctx.lookup(r, PDFDict)?.get(PDFName.of('S'))) !== 'GTS_PDFA1');
  cat.set(PDFName.of('OutputIntents'), ctx.obj([ctx.register(intent), ...others]));
}

/** PDF/A needs a trailer /ID, which pdf-lib never writes by itself. Returns true if one was added. */
export function ensureFileId(doc) {
  if (doc.context.trailerInfo.ID) return false;
  const id = PDFHexString.of(randomId());
  doc.context.trailerInfo.ID = doc.context.obj([id, id]);
  return true;
}

/** Write XMP as an unfiltered metadata stream (PDF/A forbids compressing it). */
export function setXmp(doc, xmp) {
  doc.catalog.set(PDFName.of('Metadata'), doc.context.register(doc.context.stream(new TextEncoder().encode(xmp), { Type: 'Metadata', Subtype: 'XML' })));
}

/**
 * Convert to PDF/A-2b or PDF/A-3b.
 *
 * Returns { bytes, changes, blockers, report } — `changes` is what was done,
 * `blockers` are the PDF/A checks that still fail on the result. A non-empty
 * blocker list means the output is NOT conforming, whatever it declares; the
 * UI must say so.
 */
export async function convertToPdfA(bytes, { part = 2, title, author, loadFont, fallbackTitle } = {}) {
  if (![2, 3].includes(part)) throw new Error('Choose PDF/A-2 or PDF/A-3.');
  const doc = await load(bytes);
  const ctx = doc.context;
  const cat = doc.catalog;
  if (ctx.trailerInfo?.Encrypt) throw new Error('PDF/A forbids encryption. Unlock the document first, then convert.');

  const changes = [];
  const note = (msg) => changes.push(msg);

  // scripts and automatic actions
  const names = cat.lookupMaybe(PDFName.of('Names'), PDFDict);
  if (names?.get(PDFName.of('JavaScript'))) { names.delete(PDFName.of('JavaScript')); note('Removed document-level JavaScript.'); }
  const open = cat.lookup(PDFName.of('OpenAction'));
  if (open instanceof PDFDict && nameOf(open.get(PDFName.of('S'))) === 'JavaScript') { cat.delete(PDFName.of('OpenAction')); note('Removed the script that ran on opening.'); }
  if (cat.get(PDFName.of('AA'))) { cat.delete(PDFName.of('AA')); note('Removed document actions.'); }

  // forms: XFA and NeedAppearances are forbidden
  const acro = cat.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  if (acro?.get(PDFName.of('XFA'))) { acro.delete(PDFName.of('XFA')); note('Removed the XFA form layer (the AcroForm fields remain).'); }
  if (acro?.get(PDFName.of('NeedAppearances'))) { acro.delete(PDFName.of('NeedAppearances')); note('Cleared NeedAppearances.'); }

  // attachments
  const ef = names?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict);
  let droppedAttachments = 0;
  if (ef && part === 2) {
    const arr = ef.lookupMaybe(PDFName.of('Names'), PDFArray);
    droppedAttachments = arr ? Math.floor(arr.size() / 2) : 0;
    names.delete(PDFName.of('EmbeddedFiles'));
    cat.delete(PDFName.of('AF'));
    if (droppedAttachments) note(`Removed ${droppedAttachments} attachment${droppedAttachments === 1 ? '' : 's'} — PDF/A-2 only allows PDF/A attachments. Choose PDF/A-3 to keep them.`);
  }

  // per page: actions, annotation flags, forbidden annotation types
  let flagFixes = 0, droppedAnnots = 0, pageActions = 0;
  const FORBIDDEN = new Set(['Sound', 'Movie', 'Screen', '3D', 'RichMedia']);
  for (const page of doc.getPages()) {
    if (page.node.get(PDFName.of('AA'))) { page.node.delete(PDFName.of('AA')); pageActions++; }
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (!annots) continue;
    const keep = [];
    for (const ref of annots.asArray()) {
      const a = ctx.lookup(ref, PDFDict);
      if (!a) continue;
      const sub = nameOf(a.get(PDFName.of('Subtype')));
      if (FORBIDDEN.has(sub) || (part === 2 && sub === 'FileAttachment')) { droppedAnnots++; continue; }
      const act = a.lookup(PDFName.of('A'));
      if (act instanceof PDFDict && nameOf(act.get(PDFName.of('S'))) === 'JavaScript') { a.delete(PDFName.of('A')); pageActions++; }
      if (a.get(PDFName.of('AA'))) { a.delete(PDFName.of('AA')); pageActions++; }
      if (sub !== 'Popup') {
        const f = a.get(PDFName.of('F'));
        const flags = f instanceof PDFNumber ? f.asNumber() : 0;
        const fixed = (flags | 4) & ~(1 | 2 | 32);        // print on; invisible, hidden, noview off
        if (fixed !== flags) { a.set(PDFName.of('F'), PDFNumber.of(fixed)); flagFixes++; }
      }
      keep.push(ref);
    }
    if (keep.length !== annots.size()) page.node.set(PDFName.of('Annots'), ctx.obj(keep));
  }
  if (pageActions) note(`Removed ${pageActions} script or automatic action${pageActions === 1 ? '' : 's'} on pages, links or fields.`);
  if (flagFixes) note(`Set ${flagFixes} annotation${flagFixes === 1 ? '' : 's'} to print and be visible.`);
  if (droppedAnnots) note(`Removed ${droppedAnnots} multimedia or attachment annotation${droppedAnnots === 1 ? '' : 's'} PDF/A does not allow.`);

  // fonts the file names but does not carry
  const fonts = await embedStandardFonts(doc, loadFont ? { loadFont } : {});
  if (fonts.embedded.length) {
    const names = [...new Set(fonts.embedded.map((f) => `${f.from} → ${f.to}`))];
    note(`Embedded ${fonts.embedded.length} standard font${fonts.embedded.length === 1 ? '' : 's'} with metric-compatible replacements (${names.join(', ')}).`);
  }

  addOutputIntent(doc);
  note('Added an sRGB output intent so device colours have a defined meaning.');

  // metadata — Info and XMP must say the same thing
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  const docTitle = (title ?? doc.getTitle() ?? '').trim() || (fallbackTitle || '').trim() || 'Untitled document';
  const created = doc.getCreationDate() ? new Date(Math.floor(doc.getCreationDate().getTime() / 1000) * 1000) : now;
  const producer = 'SKPdfEditor';
  doc.setTitle(docTitle);
  if (author != null) doc.setAuthor(author);
  doc.setProducer(producer);
  doc.setCreationDate(created);
  doc.setModificationDate(now);
  const xmp = buildXmp({
    part, conformance: 'B',
    title: docTitle, author: author ?? doc.getAuthor() ?? '', subject: doc.getSubject() ?? '',
    keywords: doc.getKeywords() ?? '', creator: doc.getCreator() ?? '', producer, created, modified: now,
  });
  setXmp(doc, xmp);
  note(`Wrote PDF/A-${part}b identification and matching metadata.`);

  if (ensureFileId(doc)) note('Added a file identifier.');

  const out = await save(doc);
  const report = judge(await inventory(out), 'pdfa');
  const blockers = report.checks.filter((c) => c.status === STATUS.fail);
  return { bytes: out, changes, blockers, report, droppedAttachments };
}

// ── veraPDF ─────────────────────────────────────────────────────────────────

/** veraPDF's --flavour value for a part. */
export const veraFlavour = (part) => `${part}b`;

/**
 * Read veraPDF's JSON report. Handles both the older shape (validationResult
 * is an object) and the newer one (an array). Returns
 * { compliant, profile, failures: [{ clause, test, description, count }] }.
 */
export function parseVeraPdfReport(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('veraPDF did not return a readable report.'); }
  const jobs = data?.report?.jobs || data?.jobs || [];
  const job = jobs[0];
  if (!job) throw new Error('veraPDF returned no results for this file.');
  if (job.taskException || job.taskResult?.exception) {
    throw new Error(`veraPDF could not check the file: ${job.taskException?.message || job.taskResult?.exception?.message || 'unknown error'}`);
  }
  const results = Array.isArray(job.validationResult) ? job.validationResult : job.validationResult ? [job.validationResult] : [];
  const result = results[0];
  if (!result) throw new Error('veraPDF returned no validation result.');
  const summaries = result.details?.ruleSummaries || [];
  const failures = summaries
    .filter((r) => String(r.status || r.ruleStatus || '').toLowerCase() === 'failed')
    .map((r) => ({
      clause: r.clause || '',
      test: r.testNumber ?? '',
      description: r.description || '',
      count: r.failedChecks ?? 0,
      specification: r.specification || '',
    }));
  return { compliant: !!result.compliant, profile: result.profileName || '', failures };
}
