// Bates numbering — sequential identifiers stamped on every page of a document
// set, the way legal and discovery workflows expect.
//
// The stamps go into a content stream of their own, tagged with a private key,
// so they print and flatten like ordinary page content but can still be removed
// later. Acrobat writes them irreversibly; this does not.
import { PDFName, PDFArray, PDFBool, PDFStream, StandardFonts, rgb } from 'pdf-lib';
import { load, save } from './pdfOps.js';
import { hexToRgb } from './util.js';

/** Private marker on our content streams. Readers ignore unknown keys. */
const MARK = 'SKSBates';

export const BATES_POSITIONS = [
  ['bottom-right', 'Bottom right'], ['bottom-center', 'Bottom centre'], ['bottom-left', 'Bottom left'],
  ['top-right', 'Top right'], ['top-center', 'Top centre'], ['top-left', 'Top left'],
];

export const BATES_FONTS = ['Helvetica', 'HelveticaBold', 'Courier', 'CourierBold', 'TimesRoman'];

/** `ABC000123-X` for prefix ABC, 6 digits, suffix -X. */
export function batesLabel({ prefix = '', suffix = '', number, digits = 6 }) {
  const n = Math.max(0, Math.floor(Number(number) || 0));
  return `${prefix}${String(n).padStart(Math.max(1, Math.min(12, digits)), '0')}${suffix}`;
}

function anchorXY(position, pageW, pageH, textW, fontSize, margin) {
  const [vert, horiz] = position.split('-');
  const x = horiz === 'left' ? margin : horiz === 'right' ? pageW - margin - textW : (pageW - textW) / 2;
  const y = vert === 'top' ? pageH - margin - fontSize : margin;
  return [x, y];
}

/**
 * Stamp sequential numbers onto a document.
 *
 * Returns the new bytes, how many pages were stamped and the number the next
 * document in the set should start from, so a batch can run straight through.
 */
export async function addBates(bytes, {
  prefix = '', suffix = '', start = 1, digits = 6,
  position = 'bottom-right', margin = 28, fontSize = 10,
  fontName = 'Helvetica', color = '#000000', pages = 'all',
} = {}) {
  const doc = await load(bytes);
  const font = await doc.embedFont(StandardFonts[fontName] || StandardFonts.Helvetica);
  const c = hexToRgb(color);
  const all = doc.getPages();

  let number = Math.max(0, Math.floor(Number(start) || 0));
  let count = 0;
  const first = [];

  all.forEach((page, i) => {
    if (pages !== 'all' && !pages.includes(i + 1)) return;
    const label = batesLabel({ prefix, suffix, number, digits });
    const textW = font.widthOfTextAtSize(label, fontSize);
    const [x, y] = anchorXY(position, page.getWidth(), page.getHeight(), textW, fontSize, margin);

    // a content stream of our own, so it can be found and removed again
    page.node.normalize();
    page.getContentStream(false);
    page.drawText(label, { x, y, size: fontSize, font, color: rgb(c.r, c.g, c.b) });

    const contents = page.node.Contents();
    if (contents instanceof PDFArray && contents.size()) {
      const ref = contents.get(contents.size() - 1);
      const stream = doc.context.lookup(ref);
      if (stream instanceof PDFStream) stream.dict.set(PDFName.of(MARK), PDFBool.True);
    }

    if (first.length < 1) first.push(label);
    number++;
    count++;
  });

  return { bytes: await save(doc), count, nextNumber: number, firstLabel: first[0] || null };
}

/** Strip stamps this app added, leaving the rest of the page content alone. */
export async function removeBates(bytes) {
  const doc = await load(bytes);
  let removed = 0;
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    if (!(contents instanceof PDFArray)) continue;
    const keep = contents.asArray().filter((ref) => {
      const stream = doc.context.lookup(ref);
      const isOurs = stream instanceof PDFStream && stream.dict.get(PDFName.of(MARK));
      if (isOurs) removed++;
      return !isOurs;
    });
    if (keep.length === contents.size()) continue;
    while (contents.size() > 0) contents.remove(0);
    for (const ref of keep) contents.push(ref);
  }
  return { bytes: removed ? await save(doc) : bytes, removed };
}

/** How many pages carry a stamp this app added. */
export async function countBates(bytes) {
  const doc = await load(bytes);
  let n = 0;
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    const list = contents instanceof PDFArray ? contents.asArray() : [];
    for (const ref of list) {
      const stream = doc.context.lookup(ref);
      if (stream instanceof PDFStream && stream.dict.get(PDFName.of(MARK))) { n++; break; }
    }
  }
  return n;
}

/**
 * Plan a run across several documents without touching them, so the UI can show
 * exactly which range each file will get before anything is written.
 */
export function planRun(files /* [{ name, pageCount }] */, { prefix = '', suffix = '', start = 1, digits = 6 } = {}) {
  let number = Math.max(0, Math.floor(Number(start) || 0));
  return files.map((f) => {
    const from = number;
    const to = number + Math.max(0, f.pageCount - 1);
    number = to + 1;
    return {
      ...f,
      from, to,
      firstLabel: batesLabel({ prefix, suffix, number: from, digits }),
      lastLabel: batesLabel({ prefix, suffix, number: to, digits }),
    };
  });
}
