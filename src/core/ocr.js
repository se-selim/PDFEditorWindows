// OCR via tesseract.js with bundled English data (offline). Other languages
// download on demand from the tessdata CDN when the user picks them.
import { rasterizePage } from './pdfEngine.js';

let workerPromise = null;
let workerLang = null;

const base = new URL('./', document.baseURI).toString();

export const LANGUAGES = [
  ['eng', 'English'], ['deu', 'German'], ['fra', 'French'], ['spa', 'Spanish'], ['ita', 'Italian'], ['por', 'Portuguese'], ['nld', 'Dutch'],
  ['pol', 'Polish'], ['rus', 'Russian'], ['tur', 'Turkish'], ['ara', 'Arabic'], ['hin', 'Hindi'], ['ben', 'Bengali'], ['jpn', 'Japanese'], ['kor', 'Korean'], ['chi_sim', 'Chinese (Simplified)'], ['chi_tra', 'Chinese (Traditional)'],
];

async function getWorker(lang = 'eng', onProgress) {
  if (workerPromise && workerLang === lang) return workerPromise;
  if (workerPromise) { try { (await workerPromise).terminate(); } catch {} workerPromise = null; }
  workerLang = lang;
  workerPromise = (async () => {
    const { createWorker } = await import('tesseract.js');
    const worker = await createWorker(lang, 1, {
      workerPath: base + 'tess/worker.min.js',
      corePath: base + 'tess/',
      langPath: lang === 'eng' ? base + 'tessdata' : 'https://tessdata.projectnaptha.com/4.0.0',
      gzip: true,
      logger: (m) => { if (m.status && onProgress) onProgress(m.status, m.progress ?? 0); },
      errorHandler: (e) => console.warn('tesseract', e),
    });
    return worker;
  })();
  return workerPromise;
}

/** Recognise one page. Returns {text, words:[{text,x0,y0,x1,y1,confidence}], width, height, scale} */
export async function recognizePage(pdf, pageNumber, { lang = 'eng', dpi = 200, onProgress } = {}) {
  const worker = await getWorker(lang, onProgress);
  const r = await rasterizePage(pdf, pageNumber, { dpi, mime: 'image/png' });
  const blob = new Blob([r.bytes], { type: 'image/png' });
  const result = await worker.recognize(blob, {}, { blocks: true, text: true });
  const data = result.data;
  const words = [];
  const walk = (blocks) => {
    for (const b of blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) for (const w of l.words || []) {
      words.push({ text: w.text, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1, confidence: w.confidence });
    }
  };
  walk(data.blocks);
  if (!words.length && Array.isArray(data.words)) for (const w of data.words) words.push({ text: w.text, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1, confidence: w.confidence });
  return { text: data.text || '', words, width: r.width, height: r.height, scale: r.pointsWidth / r.width, pointsWidth: r.pointsWidth, pointsHeight: r.pointsHeight, confidence: data.confidence };
}

export async function recognizeImage(blobOrCanvas, { lang = 'eng', onProgress } = {}) {
  const worker = await getWorker(lang, onProgress);
  const result = await worker.recognize(blobOrCanvas);
  return result.data.text || '';
}

export async function terminateOcr() {
  if (workerPromise) { try { (await workerPromise).terminate(); } catch {} workerPromise = null; workerLang = null; }
}
