// Reading content streams out of a pdf-lib document. Shared by tagging,
// preflight and PDF/A, which all need a page's drawing operators as text.
import { PDFArray, PDFRawStream, decodePDFRawStream } from 'pdf-lib';

/** Bytes to a latin1 string. Runs in the renderer, where Buffer does not exist. */
export function bytesToLatin1(bytes) {
  let out = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return out;
}

/** Decoded text of a stream, whether it came from the file or was made by pdf-lib. */
export function decodeStream(stream) {
  if (!stream) return null;
  try {
    if (stream instanceof PDFRawStream) return bytesToLatin1(decodePDFRawStream(stream).decode());
    if (typeof stream.getUnencodedContents === 'function') return bytesToLatin1(stream.getUnencodedContents());
    if (typeof stream.getContentsString === 'function') return stream.getContentsString();
  } catch { /* an undecodable stream is reported by the caller as unreadable */ }
  return null;
}

/**
 * A page's content as one string.
 * `readable` is false when any part could not be decoded — callers must not
 * rewrite a page they could only partly read.
 */
export function pageContent(doc, page) {
  const contents = page.node.Contents();
  const refs = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
  const parts = refs.map((r) => decodeStream(doc.context.lookup(r)));
  return {
    content: parts.filter((p) => p != null).join('\n'),
    readable: refs.length > 0 && parts.every((p) => p != null),
    streams: refs.length,
  };
}
