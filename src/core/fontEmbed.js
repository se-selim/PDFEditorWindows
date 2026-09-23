// Embedding the fonts a PDF names but does not carry.
//
// The 14 standard fonts (Helvetica, Times, Courier, Symbol, ZapfDingbats and
// their styles, plus their Windows aliases Arial, Times New Roman and Courier
// New) are often used without being embedded — readers are expected to supply
// them. PDF/A forbids that. pdf.js ships free, metric-compatible replacements
// for all of them, so the text keeps its exact layout:
//   Helvetica / Arial        → Liberation Sans (TrueType)
//   Times / Times New Roman  → Foxit Serif     (CFF, embedded as Type1C)
//   Courier / Courier New    → Foxit Fixed     (CFF)
//   Symbol, ZapfDingbats     → Foxit Symbol, Foxit Dingbats (CFF)
//
// Widths are recomputed from the embedded program, because PDF/A requires the
// declared widths to match the font actually in the file.
import { PDFName, PDFDict, PDFArray, PDFNumber, PDFStream, PDFRef } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { Font as StdFont, Encodings } from '@pdf-lib/standard-fonts';
import { glyphNameToUnicode } from './textEdit.js';
import { STANDARD_ENCODING } from './encodings.js';

const nameOf = (v) => (v instanceof PDFName ? v.asString().slice(1) : null);

/** Which standard font a BaseFont stands for, or null if it is not one of them. */
export function classifyStandardFont(baseFont) {
  const raw = String(baseFont || '').replace(/^[A-Z]{6}\+/, '');
  const compact = raw.replace(/[\s,_-]/g, '').toLowerCase();
  const bold = /bold|black|heavy/.test(compact);
  const italic = /italic|oblique/.test(compact);
  const style = (b, i) => (bold && italic ? b + i : bold ? b : italic ? i : '');
  if (/^(helvetica|arial)/.test(compact) && !/narrow|black/.test(compact)) {
    return { family: 'sans', std: `Helvetica${bold || italic ? '-' : ''}${style('Bold', 'Oblique')}`, file: `LiberationSans-${bold && italic ? 'BoldItalic' : bold ? 'Bold' : italic ? 'Italic' : 'Regular'}.ttf`, bold, italic };
  }
  if (/^times/.test(compact)) {
    return { family: 'serif', std: bold || italic ? `Times-${style('Bold', 'Italic')}` : 'Times-Roman', file: `FoxitSerif${style('Bold', 'Italic')}.pfb`, bold, italic };
  }
  if (/^courier/.test(compact)) {
    return { family: 'mono', std: `Courier${bold || italic ? '-' : ''}${style('Bold', 'Oblique')}`, file: `FoxitFixed${style('Bold', 'Italic')}.pfb`, bold, italic };
  }
  if (compact === 'symbol') return { family: 'symbol', std: 'Symbol', file: 'FoxitSymbol.pfb', symbolic: true };
  if (compact === 'zapfdingbats') return { family: 'dingbats', std: 'ZapfDingbats', file: 'FoxitDingbats.pfb', symbolic: true };
  return null;
}

const embedded = (dict, ctx) => {
  const fd = dict.lookupMaybe(PDFName.of('FontDescriptor'), PDFDict);
  return !!fd && ['FontFile', 'FontFile2', 'FontFile3'].some((k) => fd.get(PDFName.of(k)));
};

/** code → glyph name for a simple font dictionary. */
function codeToNames(dict, std, ctx) {
  const map = new Map();
  const table = (enc) => { for (const [, [code, name]] of Object.entries(enc.unicodeMappings)) map.set(code, name); };
  // with no /Encoding, text fonts use StandardEncoding and the symbol fonts their own
  const builtin = () => {
    if (std === 'Symbol') table(Encodings.Symbol);
    else if (std === 'ZapfDingbats') table(Encodings.ZapfDingbats);
    else for (const [code, name] of STANDARD_ENCODING) map.set(code, name);
  };
  const winAnsi = () => table(Encodings.WinAnsi);
  const enc = dict.lookup(PDFName.of('Encoding'));
  let base = null, diffs = null;
  if (enc instanceof PDFName) base = nameOf(enc);
  else if (enc instanceof PDFDict) { base = nameOf(enc.get(PDFName.of('BaseEncoding'))); diffs = enc.lookupMaybe(PDFName.of('Differences'), PDFArray); }
  if (base === 'WinAnsiEncoding') winAnsi();
  else builtin();          // StandardEncoding (the AFM codes of text fonts) or the symbol fonts' own encoding
  if (diffs) {
    let code = 0;
    for (const item of diffs.asArray()) {
      const v = ctx.lookup(item);
      if (v instanceof PDFNumber) code = v.asNumber();
      else if (v instanceof PDFName) map.set(code++, nameOf(v));
    }
  }
  return { map, base: base || null, diffs: !!diffs };
}

/** The font's own name, from a bare CFF's Name INDEX. */
export function cffFontName(bytes) {
  try {
    const off = bytes[2];
    const count = (bytes[off] << 8) | bytes[off + 1];
    if (!count) return null;
    const size = bytes[off + 2];
    const read = (at) => { let v = 0; for (let i = 0; i < size; i++) v = v * 256 + bytes[at + i]; return v; };
    const o0 = read(off + 3), o1 = read(off + 3 + size);
    const data = off + 3 + (count + 1) * size - 1;
    return String.fromCharCode(...bytes.subarray(data + o0, data + o1)) || null;
  } catch { return null; }
}

/** Default loader: the font files pdf.js already ships next to the app. */
async function fetchFont(file) {
  if (typeof fetch !== 'function' || typeof document === 'undefined') return null;
  const r = await fetch(new URL(`pdfjs/standard_fonts/${file}`, document.baseURI));
  return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
}

/**
 * Embed a replacement for every non-embedded standard font in the document.
 * `loadFont(fileName)` → bytes; defaults to fetching the copies bundled with
 * the app. Returns { embedded: [{ from, to }], skipped: [{ name, reason }] }.
 */
export async function embedStandardFonts(doc, { loadFont = fetchFont } = {}) {
  const ctx = doc.context;
  const result = { embedded: [], skipped: [] };
  const files = new Map();          // file name → { ref, font (fontkit, TTF only), psName }

  const fileFor = async (file) => {
    if (files.has(file)) return files.get(file);
    const bytes = await loadFont(file);
    if (!bytes) { files.set(file, null); return null; }
    let entry;
    if (file.endsWith('.ttf')) {
      const font = fontkit.create(bytes);
      const ref = ctx.register(ctx.flateStream(bytes, { Length1: bytes.length }));
      entry = { ref, font, psName: font.postscriptName, type: 'ttf' };
    } else {
      const ref = ctx.register(ctx.flateStream(bytes, { Subtype: 'Type1C' }));
      entry = { ref, type: 'cff', psName: cffFontName(bytes) };
    }
    files.set(file, entry);
    return entry;
  };

  for (const [, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict) || nameOf(obj.get(PDFName.of('Type'))) !== 'Font') continue;
    const subtype = nameOf(obj.get(PDFName.of('Subtype')));
    if (!['Type1', 'TrueType', 'MMType1'].includes(subtype) || embedded(obj, ctx)) continue;
    const baseFont = nameOf(obj.get(PDFName.of('BaseFont')));
    const kind = classifyStandardFont(baseFont);
    if (!kind) { result.skipped.push({ name: baseFont, reason: 'not a standard font, and no replacement is available' }); continue; }
    const entry = await fileFor(kind.file);
    if (!entry) { result.skipped.push({ name: baseFont, reason: `the replacement font ${kind.file} could not be loaded` }); continue; }

    const afm = StdFont.load(kind.std);
    const { map, base } = codeToNames(obj, kind.std, ctx);
    const codes = [...map.keys()].filter((c) => c >= 0 && c <= 255).sort((a, b) => a - b);
    if (!codes.length) { result.skipped.push({ name: baseFont, reason: 'no characters are encoded' }); continue; }
    const first = codes[0], last = codes.at(-1);

    let widthOf, descriptor;
    if (entry.type === 'ttf') {
      const f = entry.font, k = 1000 / f.unitsPerEm;
      widthOf = (name) => {
        const u = glyphNameToUnicode(name);
        if (!u) return 0;
        const g = f.glyphForCodePoint(u.codePointAt(0));
        return g && g.id ? Math.round(g.advanceWidth * k) : 0;
      };
      descriptor = {
        FontName: entry.psName,
        FontBBox: [f.bbox.minX, f.bbox.minY, f.bbox.maxX, f.bbox.maxY].map((v) => Math.round(v * k)),
        ItalicAngle: f.italicAngle || 0,
        Ascent: Math.round(f.ascent * k), Descent: Math.round(f.descent * k),
        CapHeight: Math.round((f.capHeight || f.ascent * 0.7) * k),
        FontFile2: entry.ref,
      };
    } else {
      const widths = new Map(afm.CharMetrics.map((m) => [m.N, m.WX]));
      widthOf = (name) => widths.get(name) ?? 0;
      descriptor = {
        FontName: entry.psName || afm.FontName,
        FontBBox: afm.FontBBox,
        ItalicAngle: afm.ItalicAngle || 0,
        Ascent: afm.Ascender ?? afm.FontBBox[3], Descent: afm.Descender ?? afm.FontBBox[1],
        CapHeight: afm.CapHeight ?? afm.FontBBox[3],
        FontFile3: entry.ref,
      };
    }

    const flags = kind.symbolic ? 4 : 32 | (kind.family === 'serif' ? 2 : 0) | (kind.family === 'mono' ? 1 : 0) | (kind.italic ? 64 : 0);
    const fd = ctx.obj({ Type: 'FontDescriptor', Flags: flags, StemV: kind.bold ? 120 : 80, ...descriptor });
    obj.set(PDFName.of('FontDescriptor'), ctx.register(fd));
    obj.set(PDFName.of('FirstChar'), PDFNumber.of(first));
    obj.set(PDFName.of('LastChar'), PDFNumber.of(last));
    obj.set(PDFName.of('Widths'), ctx.obj(Array.from({ length: last - first + 1 }, (_, i) => (map.has(first + i) ? widthOf(map.get(first + i)) : 0))));

    if (entry.type === 'ttf') {
      obj.set(PDFName.of('Subtype'), PDFName.of('TrueType'));
      obj.set(PDFName.of('BaseFont'), PDFName.of(descriptor.FontName));
      // PDF/A: a non-symbolic TrueType font must be WinAnsi- (or MacRoman-) based.
      // Re-express a StandardEncoding font as WinAnsi plus the codes that differ.
      if (base !== 'WinAnsiEncoding') {
        const win = new Map(Object.values(Encodings.WinAnsi.unicodeMappings).map(([code, name]) => [code, name]));
        const diffs = [];
        for (const c of codes) if (win.get(c) !== map.get(c)) diffs.push(PDFNumber.of(c), PDFName.of(map.get(c)));
        obj.set(PDFName.of('Encoding'), diffs.length
          ? ctx.obj({ Type: 'Encoding', BaseEncoding: 'WinAnsiEncoding', Differences: diffs })
          : PDFName.of('WinAnsiEncoding'));
      }
    } else {
      obj.set(PDFName.of('Subtype'), PDFName.of('Type1'));
      obj.set(PDFName.of('BaseFont'), PDFName.of(descriptor.FontName));
      // The replacement symbol fonts do not carry Adobe's built-in code order, so
      // spell out code → glyph name for every code the document can use.
      if (kind.symbolic) {
        const diffs = [];
        for (const c of codes) diffs.push(PDFNumber.of(c), PDFName.of(map.get(c)));
        obj.set(PDFName.of('Encoding'), ctx.obj({ Type: 'Encoding', Differences: diffs }));
      }
    }
    result.embedded.push({ from: baseFont, to: descriptor.FontName });
  }
  void PDFStream; void PDFRef;
  return result;
}
