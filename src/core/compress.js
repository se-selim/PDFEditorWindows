// Compression presets mirror the macOS app: lossy presets rasterise pages
// (text becomes non-selectable), "Lossless" only recompresses streams.
import { rasterizePage } from './pdfEngine.js';
import { pdfFromRasterPages } from './pdfOps.js';
import { compressLossless, qpdfAvailable } from './qpdf.js';
import { load, save } from './pdfOps.js';
import { checkpoint } from './tasks.js';

export const PRESETS = [
  { id: 'maximum', name: 'Maximum', dpi: 100, maxPx: 1800, quality: 0.40, icon: 'zap', desc: 'Smallest file (typically 70–95% smaller) — pages become images, text not selectable' },
  { id: 'high', name: 'High', dpi: 130, maxPx: 2400, quality: 0.55, icon: 'download', desc: 'Strong compression — pages become images, text not selectable' },
  { id: 'medium', name: 'Medium', dpi: 150, maxPx: 3000, quality: 0.70, icon: 'minus', desc: 'Balanced compression — pages become images, text not selectable' },
  { id: 'lossless', name: 'Lossless', dpi: null, maxPx: null, quality: 1, icon: 'shield', desc: 'Recompresses internal streams only — identical appearance, text stays selectable' },
];

export async function compress(bytes, pdf, presetId, { quality, onProgress, signal } = {}) {
  checkpoint(signal);
  const preset = PRESETS.find((p) => p.id === presetId) || PRESETS[2];
  const candidates = [];
  const q = await qpdfAvailable();

  // Lossless pass always runs (qpdf if present, else pdf-lib object-streams rewrite)
  try {
    onProgress?.('Recompressing streams…', 0.05);
    const lossless = q.available ? await compressLossless(bytes, { signal }) : await save(await load(bytes), { useObjectStreams: true });
    candidates.push({ label: 'lossless', bytes: lossless });
  } catch (e) { checkpoint(signal); console.warn('lossless pass failed', e); }

  if (preset.dpi) {
    const pages = [];
    const jpegQ = quality ?? preset.quality;
    for (let i = 1; i <= pdf.numPages; i++) {
      checkpoint(signal);
      onProgress?.(`Rendering page ${i} of ${pdf.numPages}…`, 0.1 + (0.8 * i) / pdf.numPages);
      const r = await rasterizePage(pdf, i, { dpi: preset.dpi, mime: 'image/jpeg', quality: jpegQ, maxPixels: preset.maxPx * preset.maxPx, signal });
      pages.push({ bytes: r.bytes, type: 'jpg', pointsWidth: r.pointsWidth, pointsHeight: r.pointsHeight });
    }
    let raster = await pdfFromRasterPages(pages);
    if (q.available) { try { raster = await compressLossless(raster, { signal }); } catch { checkpoint(signal); } }
    candidates.push({ label: 'raster', bytes: raster });
  }
  onProgress?.('Choosing the smaller result…', 0.95);
  checkpoint(signal);
  const valid = candidates.filter((c) => c.bytes?.length > 100);
  if (!valid.length) throw new Error('Compression produced no output.');
  valid.sort((a, b) => a.bytes.length - b.bytes.length);
  const best = valid[0];
  return { bytes: best.bytes, label: best.label, before: bytes.length, after: best.bytes.length, qpdf: q.available };
}
