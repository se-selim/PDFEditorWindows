// PDF text → Markdown / HTML / RTF / TXT / DOCX using the line model from pdfEngine.
import { escapeHtml } from './util.js';

/** pagesLines: [[{text,size,x,y}], ...] */
function classify(pagesLines) {
  const sizes = pagesLines.flat().map((l) => l.size).filter((s) => s > 0).sort((a, b) => a - b);
  const body = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 11;
  return pagesLines.map((lines) => lines.map((l) => {
    const t = l.text.trim();
    let kind = 'p';
    if (!t) kind = 'blank';
    else if (l.size >= body * 1.6) kind = 'h1';
    else if (l.size >= body * 1.3) kind = 'h2';
    else if (l.size >= body * 1.12 && t.length < 90) kind = 'h3';
    else if (/^([•·\-–*]|\d+[.)])\s+/.test(t)) kind = 'li';
    return { ...l, text: t, kind };
  }));
}

function paragraphs(lines) {
  // join consecutive body lines into paragraphs
  const out = [];
  let buf = [];
  const flush = () => { if (buf.length) { out.push({ kind: 'p', text: buf.join(' ') }); buf = []; } };
  for (const l of lines) {
    if (l.kind === 'p') { buf.push(l.text); continue; }
    flush();
    if (l.kind !== 'blank') out.push(l);
  }
  flush();
  return out;
}

export function toMarkdown(pagesLines, { pageBreaks = true } = {}) {
  const pages = classify(pagesLines);
  return pages.map((lines, i) => {
    const body = paragraphs(lines).map((b) => {
      if (b.kind === 'h1') return `# ${b.text}`;
      if (b.kind === 'h2') return `## ${b.text}`;
      if (b.kind === 'h3') return `### ${b.text}`;
      if (b.kind === 'li') return `- ${b.text.replace(/^([•·\-–*]|\d+[.)])\s+/, '')}`;
      return b.text;
    }).join('\n\n');
    return (pageBreaks && i > 0 ? '\n\n---\n\n' : '') + body;
  }).join('');
}

export function toPlainText(pagesLines) {
  return pagesLines.map((lines) => lines.map((l) => l.text).join('\n')).join('\n\n\f\n');
}

export function toHtml(pagesLines, title = 'Document') {
  const pages = classify(pagesLines);
  const body = pages.map((lines, i) => {
    const blocks = paragraphs(lines).map((b) => {
      if (b.kind === 'h1') return `<h1>${escapeHtml(b.text)}</h1>`;
      if (b.kind === 'h2') return `<h2>${escapeHtml(b.text)}</h2>`;
      if (b.kind === 'h3') return `<h3>${escapeHtml(b.text)}</h3>`;
      if (b.kind === 'li') return `<ul><li>${escapeHtml(b.text.replace(/^([•·\-–*]|\d+[.)])\s+/, ''))}</li></ul>`;
      return `<p>${escapeHtml(b.text)}</p>`;
    }).join('\n').replace(/<\/ul>\n<ul>/g, '\n');
    return `<section class="page" data-page="${i + 1}">\n${blocks}\n</section>`;
  }).join('\n');
  return `<!doctype html>\n<html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>\n<style>body{font-family:Segoe UI,Helvetica,Arial,sans-serif;max-width:800px;margin:40px auto;line-height:1.5;color:#222}section.page+section.page{border-top:1px dashed #bbb;margin-top:32px;padding-top:32px}h1{font-size:1.8em}h2{font-size:1.4em}h3{font-size:1.15em}</style></head>\n<body>\n${body}\n</body></html>`;
}

function rtfEscape(s) {
  let out = '';
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    if (ch === '\\' || ch === '{' || ch === '}') out += '\\' + ch;
    else if (c < 128) out += ch;
    else if (c < 65536) out += `\\u${c > 32767 ? c - 65536 : c}?`;
    else out += '?';
  }
  return out;
}

export function toRtf(pagesLines) {
  const pages = classify(pagesLines);
  let rtf = '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0\\fswiss Helvetica;}}\\f0\\fs22\n';
  pages.forEach((lines, i) => {
    if (i > 0) rtf += '\\page\n';
    for (const b of paragraphs(lines)) {
      if (b.kind === 'h1') rtf += `{\\pard\\sb240\\sa120\\b\\fs36 ${rtfEscape(b.text)}\\par}\n`;
      else if (b.kind === 'h2') rtf += `{\\pard\\sb200\\sa100\\b\\fs30 ${rtfEscape(b.text)}\\par}\n`;
      else if (b.kind === 'h3') rtf += `{\\pard\\sb160\\sa80\\b\\fs26 ${rtfEscape(b.text)}\\par}\n`;
      else if (b.kind === 'li') rtf += `{\\pard\\li360\\fi-360\\sa60 \\bullet\\tab ${rtfEscape(b.text.replace(/^([•·\-–*]|\d+[.)])\s+/, ''))}\\par}\n`;
      else rtf += `{\\pard\\sa120 ${rtfEscape(b.text)}\\par}\n`;
    }
  });
  return rtf + '}';
}

export async function toDocx(pagesLines, title = 'Document') {
  const { Document, Packer, Paragraph, HeadingLevel, TextRun, PageBreak } = await import('docx');
  const pages = classify(pagesLines);
  const children = [];
  pages.forEach((lines, i) => {
    if (i > 0) children.push(new Paragraph({ children: [new PageBreak()] }));
    for (const b of paragraphs(lines)) {
      if (b.kind === 'h1') children.push(new Paragraph({ text: b.text, heading: HeadingLevel.HEADING_1 }));
      else if (b.kind === 'h2') children.push(new Paragraph({ text: b.text, heading: HeadingLevel.HEADING_2 }));
      else if (b.kind === 'h3') children.push(new Paragraph({ text: b.text, heading: HeadingLevel.HEADING_3 }));
      else if (b.kind === 'li') children.push(new Paragraph({ text: b.text.replace(/^([•·\-–*]|\d+[.)])\s+/, ''), bullet: { level: 0 } }));
      else children.push(new Paragraph({ children: [new TextRun(b.text)], spacing: { after: 160 } }));
    }
  });
  const doc = new Document({ creator: 'SKPdfEditor', title, sections: [{ children }] });
  const blob = await Packer.toBlob(doc);
  return new Uint8Array(await blob.arrayBuffer());
}
