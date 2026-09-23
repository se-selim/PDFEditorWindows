// A lexer for PDF content streams.
//
// Enough to find operator boundaries reliably — which is what tagging needs, so
// marked-content markers can be inserted around text objects and images without
// interpreting the graphics. It does not evaluate anything: it tells you where
// each token starts and ends, skipping the places where an operator-looking
// sequence of bytes is really data (inside a string, a comment, or the binary
// payload of an inline image).

const WHITESPACE = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIMITER = new Set('()<>[]{}/%'.split('').map((c) => c.charCodeAt(0)));

const isWhite = (c) => WHITESPACE.has(c);
const isDelim = (c) => DELIMITER.has(c);
const isRegular = (c) => !isWhite(c) && !isDelim(c);

/**
 * Tokenize a content stream.
 *
 * Returns [{ type, value, start, end }] where type is one of:
 *   'operator' | 'name' | 'number' | 'string' | 'array' | 'dict' | 'inlineImage'
 * Offsets are byte offsets into the input string (latin1).
 */
export function tokenize(content) {
  const s = String(content);
  const len = s.length;
  const out = [];
  let i = 0;

  const code = (at) => s.charCodeAt(at);

  while (i < len) {
    const c = code(i);

    if (isWhite(c)) { i++; continue; }

    // comment
    if (c === 0x25) { // %
      const nl = s.indexOf('\n', i);
      i = nl < 0 ? len : nl + 1;
      continue;
    }

    // literal string: ( ... ) with escapes and nesting
    if (c === 0x28) { // (
      const start = i;
      let depth = 0;
      i++;
      depth = 1;
      while (i < len && depth > 0) {
        const ch = code(i);
        if (ch === 0x5c) { i += 2; continue; }          // backslash escape
        if (ch === 0x28) depth++;
        else if (ch === 0x29) depth--;
        i++;
      }
      out.push({ type: 'string', value: s.slice(start, i), start, end: i });
      continue;
    }

    // dict << ... >> or hex string < ... >
    if (c === 0x3c) { // <
      const start = i;
      if (code(i + 1) === 0x3c) {
        let depth = 0;
        while (i < len) {
          if (code(i) === 0x3c && code(i + 1) === 0x3c) { depth++; i += 2; continue; }
          if (code(i) === 0x3e && code(i + 1) === 0x3e) { depth--; i += 2; if (!depth) break; continue; }
          // a string inside the dict can contain > characters
          if (code(i) === 0x28) {
            let d = 1; i++;
            while (i < len && d > 0) {
              if (code(i) === 0x5c) { i += 2; continue; }
              if (code(i) === 0x28) d++;
              else if (code(i) === 0x29) d--;
              i++;
            }
            continue;
          }
          i++;
        }
        out.push({ type: 'dict', value: s.slice(start, i), start, end: i });
      } else {
        const close = s.indexOf('>', i);
        i = close < 0 ? len : close + 1;
        out.push({ type: 'string', value: s.slice(start, i), start, end: i });
      }
      continue;
    }

    // array
    if (c === 0x5b) { // [
      const start = i;
      let depth = 0;
      while (i < len) {
        const ch = code(i);
        if (ch === 0x28) { // skip strings inside
          let d = 1; i++;
          while (i < len && d > 0) {
            if (code(i) === 0x5c) { i += 2; continue; }
            if (code(i) === 0x28) d++;
            else if (code(i) === 0x29) d--;
            i++;
          }
          continue;
        }
        if (ch === 0x5b) depth++;
        else if (ch === 0x5d) { depth--; if (!depth) { i++; break; } }
        i++;
      }
      out.push({ type: 'array', value: s.slice(start, i), start, end: i });
      continue;
    }

    // name
    if (c === 0x2f) { // /
      const start = i;
      i++;
      while (i < len && isRegular(code(i))) i++;
      out.push({ type: 'name', value: s.slice(start, i), start, end: i });
      continue;
    }

    if (isDelim(c)) { i++; continue; }   // stray ] } > etc.

    // number or operator
    const start = i;
    while (i < len && isRegular(code(i))) i++;
    const word = s.slice(start, i);
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) {
      out.push({ type: 'number', value: word, start, end: i });
      continue;
    }

    // BI ... ID <binary> EI — the payload is not tokenizable, so skip it whole
    if (word === 'BI') {
      const idAt = findInlineImageData(s, i);
      const eiAt = idAt < 0 ? -1 : findInlineImageEnd(s, idAt);
      const end = eiAt < 0 ? len : eiAt;
      out.push({ type: 'inlineImage', value: 'BI', start, end });
      i = end;
      continue;
    }

    out.push({ type: 'operator', value: word, start, end: i });
  }

  return out;
}

/** Offset just past the `ID` token that begins an inline image's data. */
function findInlineImageData(s, from) {
  const re = /(^|[\s\]>])ID[\s]/g;
  re.lastIndex = from;
  const m = re.exec(s);
  return m ? m.index + m[0].length : -1;
}

/** Offset just past the `EI` that ends an inline image. */
function findInlineImageEnd(s, from) {
  let i = from;
  while (i < s.length - 1) {
    if (s[i] === 'E' && s[i + 1] === 'I') {
      const before = i === 0 ? 0x20 : s.charCodeAt(i - 1);
      const after = i + 2 >= s.length ? 0x20 : s.charCodeAt(i + 2);
      if (isWhite(before) && (isWhite(after) || isDelim(after))) return i + 2;
    }
    i++;
  }
  return -1;
}

/**
 * Regions of the stream worth tagging: each text object (BT…ET) and each
 * image drawn with `Do`.
 *
 * Returns [{ kind: 'text'|'image', start, end, name }] in stream order, where
 * start/end bracket the whole construct so a BDC/EMC pair can wrap it.
 */
export function taggableRegions(content, { isImage = () => true } = {}) {
  const tokens = tokenize(content);
  const regions = [];
  let btIndex = -1;
  let depth = 0;

  for (let t = 0; t < tokens.length; t++) {
    const tok = tokens[t];
    if (tok.type === 'inlineImage') {
      regions.push({ kind: 'image', start: tok.start, end: tok.end, name: null });
      continue;
    }
    if (tok.type !== 'operator') continue;

    if (tok.value === 'BT') {
      if (depth === 0) btIndex = t;
      depth++;
    } else if (tok.value === 'ET') {
      depth = Math.max(0, depth - 1);
      if (depth === 0 && btIndex >= 0) {
        regions.push({ kind: 'text', start: tokens[btIndex].start, end: tok.end, name: null });
        btIndex = -1;
      }
    } else if (tok.value === 'Do' && depth === 0) {
      const prev = tokens[t - 1];
      const name = prev && prev.type === 'name' ? prev.value.slice(1) : null;
      if (name && isImage(name)) regions.push({ kind: 'image', start: prev.start, end: tok.end, name });
    }
  }
  return regions;
}

/**
 * Wrap each region in a marked-content sequence.
 *
 * `tagFor(region, index)` returns { tag, mcid }; regions are rewritten back to
 * front so earlier offsets stay valid.
 */
export function wrapRegions(content, regions, tagFor) {
  let out = String(content);
  const ordered = [...regions].sort((a, b) => b.start - a.start);
  const used = [];
  for (let i = ordered.length - 1; i >= 0; i--) {
    const region = ordered[i];
    const spec = tagFor(region, ordered.length - 1 - i);
    if (spec) used.push({ region, spec });
  }
  for (const region of ordered) {
    const found = used.find((u) => u.region === region);
    if (!found) continue;
    const { tag, mcid } = found.spec;
    const open = `/${tag} <</MCID ${mcid}>> BDC\n`;
    out = `${out.slice(0, region.start)}${open}${out.slice(region.start, region.end)}\nEMC\n${out.slice(region.end)}`;
  }
  return out;
}
