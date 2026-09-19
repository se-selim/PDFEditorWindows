// Decode any supported image file into a canvas; encode canvases to bytes.
import UTIF from 'utif';
import { loadImage, canvasToBytes, bytesToDataUrl } from './util.js';

const EXT_MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif', tif: 'image/tiff', tiff: 'image/tiff', heic: 'image/heic', heif: 'image/heif' };
export const IMAGE_EXTENSIONS = Object.keys(EXT_MIME);

export function extOf(name) { return String(name).split('.').pop().toLowerCase(); }
export function mimeOf(name) { return EXT_MIME[extOf(name)] || 'application/octet-stream'; }

/** @returns {Promise<HTMLCanvasElement>} */
export async function decodeImage(bytes, name) {
  const ext = extOf(name);
  if (ext === 'heic' || ext === 'heif') {
    const { default: heicConvert } = await import('heic-convert/browser');
    const out = await heicConvert({ buffer: bytes, format: 'PNG' });
    return canvasFromUrl(bytesToDataUrl(new Uint8Array(out), 'image/png'));
  }
  if (ext === 'tif' || ext === 'tiff') {
    const ifds = UTIF.decode(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const page = ifds[0];
    UTIF.decodeImage(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), page);
    const rgba = UTIF.toRGBA8(page);
    const canvas = document.createElement('canvas');
    canvas.width = page.width; canvas.height = page.height;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(page.width, page.height);
    img.data.set(rgba);
    ctx.putImageData(img, 0, 0);
    return canvas;
  }
  const blob = new Blob([bytes], { type: mimeOf(name) });
  const url = URL.createObjectURL(blob);
  try { return await canvasFromUrl(url, ext === 'svg'); } finally { URL.revokeObjectURL(url); }
}

async function canvasFromUrl(url, isSvg = false) {
  const img = await loadImage(url);
  const canvas = document.createElement('canvas');
  let w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  if (isSvg && (w < 2 || h < 2)) { w = 1200; h = 1200; }
  if (isSvg) { const s = Math.max(1, 1600 / Math.max(w, h)); w = Math.round(w * s); h = Math.round(h * s); }
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (isSvg) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); }
  ctx.drawImage(img, 0, 0, w, h);
  return canvas;
}

/** Encode a canvas → {bytes, type} where type ∈ png|jpg|webp|tiff */
export async function encodeCanvas(canvas, format = 'png', { quality = 0.9, background = '#ffffff' } = {}) {
  const fmt = format.toLowerCase();
  if (fmt === 'tiff' || fmt === 'tif') {
    const ctx = canvas.getContext('2d');
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const ab = UTIF.encodeImage(data.data, canvas.width, canvas.height);
    return { bytes: new Uint8Array(ab), type: 'tiff', mime: 'image/tiff', ext: 'tiff' };
  }
  let source = canvas;
  if (fmt === 'jpg' || fmt === 'jpeg') {
    // JPEG has no alpha: composite over background
    source = document.createElement('canvas');
    source.width = canvas.width; source.height = canvas.height;
    const ctx = source.getContext('2d');
    ctx.fillStyle = background; ctx.fillRect(0, 0, source.width, source.height);
    ctx.drawImage(canvas, 0, 0);
    return { bytes: await canvasToBytes(source, 'image/jpeg', quality), type: 'jpg', mime: 'image/jpeg', ext: 'jpg' };
  }
  if (fmt === 'webp') return { bytes: await canvasToBytes(canvas, 'image/webp', quality), type: 'webp', mime: 'image/webp', ext: 'webp' };
  return { bytes: await canvasToBytes(canvas, 'image/png'), type: 'png', mime: 'image/png', ext: 'png' };
}

/** Prepare an image file for embedding in a PDF: returns {bytes, type:'png'|'jpg', width, height}. */
export async function imageForPdf(bytes, name, { jpegQuality = 0.92 } = {}) {
  const ext = extOf(name);
  if (ext === 'jpg' || ext === 'jpeg') {
    const dims = await imageDims(bytes, 'image/jpeg');
    return { bytes, type: 'jpg', ...dims };
  }
  if (ext === 'png') {
    const dims = await imageDims(bytes, 'image/png');
    return { bytes, type: 'png', ...dims };
  }
  const canvas = await decodeImage(bytes, name);
  const hasAlpha = ext === 'gif' || ext === 'webp' || ext === 'svg' || ext === 'avif';
  const enc = await encodeCanvas(canvas, hasAlpha ? 'png' : 'jpg', { quality: jpegQuality });
  return { bytes: enc.bytes, type: enc.type, width: canvas.width, height: canvas.height };
}

async function imageDims(bytes, mime) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  try { const img = await loadImage(url); return { width: img.naturalWidth, height: img.naturalHeight }; } finally { URL.revokeObjectURL(url); }
}

/** Remove near-white background (for uploaded signatures). */
export function removeWhiteBackground(canvas, threshold = 235) {
  const ctx = canvas.getContext('2d');
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = (d[i] + d[i + 1] + d[i + 2]) / 3;
    if (lum >= threshold) d[i + 3] = 0;
    else if (lum > threshold - 40) d[i + 3] = Math.round(((threshold - lum) / 40) * 255);
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function trimTransparent(canvas, pad = 4) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const d = ctx.getImageData(0, 0, width, height).data;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (d[(y * width + x) * 4 + 3] > 8) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
  if (maxX < 0) return canvas;
  const out = document.createElement('canvas');
  out.width = maxX - minX + 1 + pad * 2; out.height = maxY - minY + 1 + pad * 2;
  out.getContext('2d').drawImage(canvas, minX, minY, maxX - minX + 1, maxY - minY + 1, pad, pad, maxX - minX + 1, maxY - minY + 1);
  return out;
}
