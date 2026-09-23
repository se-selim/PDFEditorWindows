// Finding text to redact.
//
// Deliberately separate from pdfEngine.searchDocument: that returns the whole
// text run a match starts in, which is fine for highlighting a hit but wrong
// for redaction — it would either black out far too much or, when a match runs
// across two runs, miss the tail. Here every match yields tight boxes covering
// exactly the matched characters, on every run it spans.

/** Ready-made patterns for the things people actually redact. */
export const REDACT_PATTERNS = [
  ['email', 'Email addresses', String.raw`[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}`],
  ['ssn', 'US Social Security numbers', String.raw`\b\d{3}-\d{2}-\d{4}\b`],
  ['phone', 'Phone numbers', String.raw`(?:\+\d{1,3}[ -]?)?(?:\(\d{2,4}\)[ -]?)?\d{3,4}[ -]?\d{3,4}(?:[ -]?\d{2,4})?`],
  ['card', 'Payment card numbers', String.raw`\b(?:\d[ -]?){13,19}\b`],
  ['iban', 'IBAN', String.raw`\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b`],
  ['ip', 'IP addresses', String.raw`\b(?:\d{1,3}\.){3}\d{1,3}\b`],
  ['date', 'Dates', String.raw`\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b`],
];

const PATTERN_BY_ID = Object.fromEntries(REDACT_PATTERNS.map(([id, , src]) => [id, src]));

const escapeLiteral = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Build the regex for a search.
 *   { mode: 'text',    query, caseSensitive, wholeWord }
 *   { mode: 'pattern', patternId }
 *   { mode: 'regex',   query, caseSensitive }
 * Throws with a readable message if a user-supplied regex does not compile.
 */
export function buildMatcher({ mode = 'text', query = '', patternId, caseSensitive = false, wholeWord = false, literals = [] } = {}) {
  let source;
  if (mode === 'literals') {
    // exact strings found by someone else (e.g. an AI pass): longest first so a
    // full name wins over a part of it; any run of whitespace may differ
    const list = [...new Set(literals.map((l) => String(l).trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
    if (!list.length) throw new Error('Nothing to look for.');
    return new RegExp(list.map((l) => l.split(/\s+/).map(escapeLiteral).join('\\s+')).join('|'), 'g');
  }
  if (mode === 'pattern') {
    source = PATTERN_BY_ID[patternId];
    if (!source) throw new Error(`Unknown pattern “${patternId}”.`);
  } else if (mode === 'regex') {
    if (!query.trim()) throw new Error('Enter a regular expression.');
    source = query;
  } else {
    if (!query) throw new Error('Enter some text to find.');
    source = escapeLiteral(query);
    if (wholeWord) source = `\\b${source}\\b`;
  }
  const flags = `g${caseSensitive || mode === 'pattern' ? '' : 'i'}`;
  try { return new RegExp(source, flags); }
  catch (e) { throw new Error(`That is not a valid regular expression: ${e.message}`); }
}

/** Page text plus the index each pdf.js text item starts at. */
export function joinItems(items) {
  let text = '';
  const starts = [];
  for (const it of items) {
    starts.push(text.length);
    text += it.str + (it.hasEOL ? '\n' : '');
  }
  return { text, starts };
}

/**
 * The PDF-space box of characters [from, to) within one text item.
 *
 * pdf.js gives a run's total width but not per-glyph widths, so the position of
 * a substring is estimated from the average character width. In a proportional
 * font that estimate drifts — a prefix of narrow letters ("Email: ") is really
 * shorter than the average implies, which pushes the box right and leaves the
 * first character of the match showing. For redaction that is a leak, so the
 * box is padded outwards by roughly a character, growing with how far into the
 * run the match starts (where the drift accumulates). Covering a little too
 * much is cosmetic; covering too little is a disclosure.
 */
export function sliceRect(item, from, to, pad = 0.6) {
  const [, , c, d, e, f] = item.transform;
  const height = Math.hypot(c, d) || item.height || 10;
  const len = item.str.length;
  if (!len) return null;
  const perChar = item.width / len;
  const lo = Math.max(0, from), hi = Math.min(len, to);
  if (hi - lo <= 0) return null;

  const slop = (chars) => Math.max(pad, perChar * 0.9 + perChar * 0.1 * Math.max(0, chars));
  const x1 = e + lo * perChar - slop(lo);
  const x2 = e + hi * perChar + slop(len - hi);

  // never black out meaningfully beyond the run itself
  const minX = e - perChar, maxX = e + item.width + perChar;
  return [Math.max(minX, x1), f - pad, Math.min(maxX, x2), f + height + pad];
}

/**
 * Every match on a page, with one box per text run it spans.
 * `items` is pdf.js getTextContent().items.
 */
export function matchesOnPage(items, regex, { page = 1 } = {}) {
  const { text, starts } = joinItems(items);
  const out = [];
  const re = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[0].length === 0) { re.lastIndex++; continue; }
    const from = m.index, to = m.index + m[0].length;
    const rects = [];
    for (let i = 0; i < items.length; i++) {
      const itemStart = starts[i];
      const itemEnd = itemStart + items[i].str.length;
      if (itemEnd <= from || itemStart >= to) continue;      // no overlap
      const r = sliceRect(items[i], from - itemStart, to - itemStart);
      if (r) rects.push(r);
    }
    if (!rects.length) continue;
    const ctxFrom = Math.max(0, from - 30);
    out.push({
      page,
      text: m[0],
      snippet: text.slice(ctxFrom, to + 30).replace(/\s+/g, ' ').trim(),
      rects,
    });
  }
  return out;
}

/** Run a search across a whole pdf.js document. */
export async function findRedactionTargets(pdf, options = {}) {
  const regex = buildMatcher(options);
  const { pages } = options;
  const out = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    if (pages && !pages.includes(p)) continue;
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    out.push(...matchesOnPage(content.items, regex, { page: p }));
  }
  return out;
}

/** Turn found matches into the app's pending redaction marks. */
export function marksForMatches(matches) {
  const marks = [];
  for (const m of matches) {
    for (const rect of m.rects) {
      marks.push({ type: 'redact', page: m.page, rect, color: '#000000', contents: m.text });
    }
  }
  return marks;
}
