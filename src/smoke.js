// Headless smoke test driven by `electron . --smoke`: opens sample documents,
// exercises core operations and writes screenshots + a JSON report.
import { useStore } from './state/store.js';
import * as ops from './core/pdfOps.js';
import { writeAnnotations, flattenAnnotations } from './core/annotWriter.js';
import { loadDocument } from './core/pdfEngine.js';
import { sleep } from './core/util.js';

export async function runSmoke({ outDir }) {
  const api = window.pdfEditor;
  const s = useStore.getState();
  window.addEventListener('error', (e) => console.error('[smoke window error]', e.message, e.error?.stack));
  window.addEventListener('unhandledrejection', (e) => console.error('[smoke unhandled rejection]', e.reason?.message || e.reason, e.reason?.stack));
  const report = { steps: [], errors: [] };
  const step = async (name, fn) => {
    console.log('[smoke step]', name);
    try { const r = await fn(); report.steps.push({ name, ok: true, info: r ?? null }); }
    catch (e) { report.errors.push({ name, error: e.message, stack: e.stack }); report.steps.push({ name, ok: false, error: e.message }); }
  };
  const samples = (window.__SMOKE_FILES__ || (await api.listDir(outDir).catch(() => [])).filter((f) => /\.pdf$/i.test(f.name) && !/^(annotated|flattened|encrypted|invoice)\.pdf$/i.test(f.name)).map((f) => f.path).sort());
  await sleep(600);
  await api.smokeReport({ screenshot: '01-welcome', steps: report.steps });
  await sleep(400);
  if (samples.length) {
    await step('open', async () => { const t = await s.openPath(samples[0]); if (!t) throw new Error('open failed'); return { pages: t.numPages }; });
    await sleep(1800);
    await api.smokeReport({ screenshot: '02-document', steps: report.steps });
    await sleep(300);
    const tab = useStore.getState().active();
    await step('rotate', async () => { await useStore.getState().replaceBytes(tab.id, (b) => ops.rotatePages(b, [0], 90), { label: 'rotate' }); return useStore.getState().active().numPages; });
    await step('annotations', async () => {
      const t = useStore.getState().active();
      const bytes = await writeAnnotations(t.bytes, [
        { id: 'a1', type: 'highlight', page: 1, rect: [50, 700, 300, 720], color: '#ffd400', opacity: 1 },
        { id: 'a2', type: 'rect', page: 1, rect: [50, 500, 250, 600], color: '#e11d48', width: 3 },
        { id: 'a3', type: 'ink', page: 1, rect: [100, 100, 300, 200], color: '#2563eb', width: 2, paths: [[[100, 100], [150, 180], [300, 200]]] },
        { id: 'a4', type: 'text', page: 1, rect: [320, 500, 520, 560], text: 'Hello from PDF Editor', fontSize: 14, textColor: '#111111' },
        { id: 'a5', type: 'note', page: 1, rect: [400, 700, 420, 720], color: '#ffd400', text: 'A sticky note' },
        { id: 'a6', type: 'stamp', page: 1, rect: [300, 300, 480, 360], text: 'APPROVED', color: '#16a34a' },
        { id: 'a7', type: 'arrow', page: 1, rect: [100, 300, 250, 400], line: [100, 300, 250, 400], color: '#f97316', width: 3 },
      ]);
      const pdf = await loadDocument(bytes);
      const page = await pdf.getPage(1);
      const annots = await page.getAnnotations();
      const flat = await flattenAnnotations(bytes);
      await api.writeFile(await api.pathJoin(outDir, 'annotated.pdf'), bytes);
      await api.writeFile(await api.pathJoin(outDir, 'flattened.pdf'), flat.bytes);
      return { annots: annots.length, flattened: flat.count };
    });
    await step('undo', async () => { await useStore.getState().undo(); return useStore.getState().active().undo.length; });
    await step('open-annotated', async () => { await s.openPath(await api.pathJoin(outDir, 'annotated.pdf')); });
    await sleep(1800);
    await api.smokeReport({ screenshot: '07-annotated', steps: report.steps });
    await sleep(300);
    await step('pending-annots-ui', async () => {
      const st = useStore.getState();
      st.setUi({ ribbonTab: 'comment' });
      st.addAnnot({ type: 'rect', page: 1, rect: [60, 400, 260, 480], color: '#e11d48', width: 3, opacity: 1 });
      st.addAnnot({ type: 'text', page: 1, rect: [300, 420, 520, 470], text: 'Pending text box', fontSize: 14, textColor: '#111111' });
      st.addAnnot({ type: 'stamp', page: 1, rect: [60, 250, 300, 310], text: 'CONFIDENTIAL', color: '#dc2626' });
      st.addAnnot({ type: 'ink', page: 1, rect: [320, 250, 520, 330], color: '#2563eb', width: 3, paths: [[[320, 250], [380, 330], [450, 260], [520, 320]]] });
      st.selectAnnot(st.active().annots[0].id);
      return st.active().annots.length;
    });
    await sleep(900);
    await api.smokeReport({ screenshot: '08-pending-annots', steps: report.steps });
    await sleep(300);
    await step('night-two-col', async () => { const st = useStore.getState(); st.setUi({ nightMode: true, sidebarTab: 'annotations' }); st.setDisplayMode('twoContinuous'); });
    await sleep(1500);
    await api.smokeReport({ screenshot: '09-night-twocol', steps: report.steps });
    await sleep(300);
    await step('search-ui', async () => { const st = useStore.getState(); st.setUi({ nightMode: false, sidebarTab: 'search' }); st.setDisplayMode('continuous'); await st.search('withholding'); return st.active().search.results.length; });
    await sleep(1200);
    await api.smokeReport({ screenshot: '10-search', steps: report.steps });
    await sleep(300);
    await step('close-annotated', async () => { const st = useStore.getState(); await st.closeTab(st.activeId, { force: true }); });
    // Edit Text through the real overlay: click a line, retype, Enter — then
    // confirm with pdf.js (independent of the editor's own text reader).
    const pageText = async () => {
      const page = await useStore.getState().active().pdf.getPage(1);
      return (await page.getTextContent()).items.map((i) => i.str).join(' ').replace(/\s+/g, ' ');
    };
    const waitFor = async (fn, ms = 6000) => { const end = Date.now() + ms; let v; while (!(v = fn()) && Date.now() < end) await sleep(100); return v; };
    const editLine = async (nth, makeText) => {
      const st = useStore.getState();
      if (st.ui.tool !== 'editText') st.setTool('editText');
      const lines = await waitFor(() => { const l = document.querySelectorAll('.page-wrap[data-page="1"] .textedit-line:not(.locked)'); return l.length ? l : null; });
      if (!lines) throw new Error('no editable line boxes appeared');
      const locked = document.querySelectorAll('.page-wrap[data-page="1"] .textedit-line.locked').length;
      const target = lines[Math.min(nth, lines.length - 1)];
      target.scrollIntoView({ block: 'center' });
      target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
      const input = await waitFor(() => document.querySelector('.textedit-input'));
      if (!input) throw new Error('clicking a line did not open the editor');
      const before = input.value;
      const after = makeText(before);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, after);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const version = st.active().docVersion;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      const changed = await waitFor(() => useStore.getState().active().docVersion > version, 10000);
      if (!changed) throw new Error(`edit was not applied (${document.querySelector('.toast')?.textContent || 'no message'})`);
      const text = await pageText();
      if (!text.includes(after.trim())) throw new Error(`pdf.js does not see the new text "${after}"`);
      return { editable: lines.length, locked, before, after };
    };
    await step('edit-text-same-font', async () => editLine(0, (t) => (t.length > 3 ? t.slice(0, -1) : `${t}${t}`)));
    await sleep(900);
    await api.smokeReport({ screenshot: '07b-edit-text', steps: report.steps });
    await step('edit-text-substitute', async () => editLine(2, () => 'Edited by the smoke test 2026'));
    await sleep(900);
    await api.smokeReport({ screenshot: '07c-edit-text-2', steps: report.steps });
    await step('edit-text-undo', async () => {
      const st = useStore.getState();
      await st.undo(); await st.undo();
      st.setTool('hand');
      const text = await pageText();
      if (text.includes('Edited by the smoke test 2026')) throw new Error('undo did not restore the text');
      return st.active().undo.length;
    });
    await step('page-ops', async () => {
      const t = useStore.getState().active(); const b = t.bytes;
      const out = {};
      out.merge = (await ops.mergeDocuments([{ bytes: b }, { bytes: b }])).length;
      out.split = (await ops.splitDocument(b, { mode: 'every', every: 2 })).length;
      out.extract = (await ops.pageCount(await ops.extractPages(b, [0, 2])));
      out.nup = await ops.pageCount(await ops.nUp(b, { cols: 2, rows: 1 }));
      out.resize = await ops.pageCount(await ops.resizePages(b, { pageSize: 'Letter' }));
      out.halve = await ops.pageCount(await ops.halvePages(b));
      out.hf = (await ops.addHeaderFooter(b, { header: 'Doc {date}', footer: 'Page {page} of {total}' })).length;
      out.wm = (await ops.addWatermark(b, { text: 'DRAFT' })).length;
      out.meta = (await ops.setMetadata(b, { title: 'Smoke', author: 'Test', keywords: 'a, b' })).length;
      out.strip = (await ops.stripMetadata(b)).length;
      out.outline = (await ops.setOutline(b, [{ title: 'One', page: 1, items: [{ title: 'Sub', page: 2, items: [] }] }, { title: 'Two', page: 3, items: [] }])).length;
      out.crop = (await ops.cropPage(b, 0, { x: 50, y: 50, width: 300, height: 400 })).length;
      out.move = await ops.pageCount(await ops.movePage(b, 0, 3));
      out.dup = await ops.pageCount(await ops.duplicatePage(b, 0));
      out.del = await ops.pageCount(await ops.deletePages(b, [0]));
      out.blank = await ops.pageCount(await ops.insertBlankPage(b, 1));
      out.fields = (await ops.listFormFields(b)).length;
      if (out.fields) { const f = (await ops.listFormFields(b)).find((x) => x.type === 'text'); if (f) out.fill = (await ops.setFormFields(b, { [f.name]: 'hello' })).length; }
      out.overlay = (await ops.overlay(b, b, { opacity: 0.3, under: true })).length;
      const att = await ops.addAttachment(b, new TextEncoder().encode('hi'), 'note.txt', { mimeType: 'text/plain' });
      const { getAttachments } = await import('./core/pdfEngine.js');
      out.attach = (await getAttachments(await loadDocument(att))).length;
      out.attachRemoved = (await getAttachments(await loadDocument(await ops.removeAttachment(att, 'note.txt')))).length;
      return out;
    });
    await step('text-search-export', async () => {
      const t = useStore.getState().active();
      const { pageLines, searchDocument, getOutline, getInfo, extractPageImages } = await import('./core/pdfEngine.js');
      const { toMarkdown, toHtml, toRtf, toDocx } = await import('./core/textExport.js');
      const lines = [await pageLines(await t.pdf.getPage(1))];
      const hits = await searchDocument(t.pdf, 'the');
      const md = toMarkdown(lines), html = toHtml(lines), rtf = toRtf(lines), docx = await toDocx(lines, 'x');
      const info = await getInfo(t.pdf);
      const imgs = await extractPageImages(await t.pdf.getPage(1));
      return { lines: lines[0].length, hits: hits.length, md: md.length, html: html.length, rtf: rtf.length, docx: docx.length, version: info.version, images: imgs.length };
    });
    await step('qpdf', async () => {
      const q = await import('./core/qpdf.js');
      const avail = await q.qpdfAvailable();
      if (!avail.available) return { skipped: 'qpdf missing' };
      const t = useStore.getState().active();
      const lossless = await q.compressLossless(t.bytes);
      const lin = await q.linearize(t.bytes);
      const enc = await q.encrypt(t.bytes, { userPassword: 'pw', allowPrint: false });
      let locked = false; try { await loadDocument(enc); } catch (e) { locked = e.name === 'PasswordRequired'; }
      const dec = await q.decrypt(enc, 'pw');
      const pdf = await loadDocument(dec);
      await api.writeFile(await api.pathJoin(outDir, 'encrypted.pdf'), enc);
      return { lossless: lossless.length, linearized: lin.length, encrypted: enc.length, locked, decryptedPages: pdf.numPages };
    });
    await step('compress', async () => {
      const { compress } = await import('./core/compress.js');
      const t = useStore.getState().active();
      const r = await compress(t.bytes, t.pdf, 'high');
      return { before: r.before, after: r.after, label: r.label };
    });
    await step('invoice', async () => {
      const { invoiceHtml, facturXml, embedFacturX } = await import('./core/invoice.js');
      const inv = { number: 'INV-1', date: '2026-09-18', currency: '€', taxRate: 19, notes: 'n', sellerName: 'ACME', sellerAddress: 'Street 1', buyerName: 'Buyer', buyerAddress: 'Road 2', items: [{ desc: 'Work', qty: 2, price: 50 }] };
      const pdfBuf = new Uint8Array(await api.htmlToPdf(invoiceHtml(inv), { pageSize: 'A4' }));
      const withXml = await embedFacturX(pdfBuf, facturXml(inv), inv);
      const { getAttachments } = await import('./core/pdfEngine.js');
      const atts = await getAttachments(await loadDocument(withXml));
      await api.writeFile(await api.pathJoin(outDir, 'invoice.pdf'), withXml);
      return { pdf: pdfBuf.length, attachments: atts.map((a) => a.name) };
    });
    await step('markdown-pdf', async () => {
      const { marked } = await import('marked');
      const buf = new Uint8Array(await api.htmlToPdf(`<html><body>${marked.parse('# Hello\n\nWorld **bold**')}</body></html>`, {}));
      return { bytes: buf.length, pages: (await loadDocument(buf)).numPages };
    });
    await step('images-to-pdf', async () => {
      const c = document.createElement('canvas'); c.width = 300; c.height = 200; const ctx = c.getContext('2d'); ctx.fillStyle = '#f00'; ctx.fillRect(0, 0, 300, 200);
      const { encodeCanvas, decodeImage } = await import('./core/images.js');
      const png = await encodeCanvas(c, 'png'); const jpg = await encodeCanvas(c, 'jpg'); const tiff = await encodeCanvas(c, 'tiff'); const webp = await encodeCanvas(c, 'webp');
      const decoded = await decodeImage(tiff.bytes, 'x.tiff');
      const pdf = await ops.imagesToPdf([{ bytes: png.bytes, type: 'png', width: 300, height: 200 }, { bytes: jpg.bytes, type: 'jpg', width: 300, height: 200 }], { pageSize: 'A4' });
      return { png: png.bytes.length, jpg: jpg.bytes.length, tiff: tiff.bytes.length, webp: webp.bytes.length, tiffDecoded: `${decoded.width}x${decoded.height}`, pages: await ops.pageCount(pdf) };
    });
    await step('ocr', async () => {
      const { recognizePage, terminateOcr } = await import('./core/ocr.js');
      const t = useStore.getState().active();
      const r = await recognizePage(t.pdf, 1, { dpi: 120 });
      const withLayer = await ops.addTextLayer(t.bytes, 0, r.words.slice(0, 50), r.scale, r.height);
      await terminateOcr();
      return { chars: r.text.length, words: r.words.length, sample: r.text.slice(0, 60), layerBytes: withLayer.length };
    });
    await step('webpage-to-pdf', async () => {
      const html = '<html><head><meta charset="utf-8"><title>T</title></head><body><h1>Hello</h1><p>Rendered by Chromium.</p></body></html>';
      const file = await api.tempFile(new TextEncoder().encode(html), 'html');
      const buf = new Uint8Array(await api.urlToPdf('file:///' + file.replace(/\\/g, '/').replace(/^\//, ''), { pageSize: 'A4', settleMs: 300 }));
      const pdf = await loadDocument(buf);
      const { pageText } = await import('./core/pdfEngine.js');
      const text = await pageText(await pdf.getPage(1));
      return { bytes: buf.length, pages: pdf.numPages, hasText: /Hello/.test(text) };
    });
    await step('libreoffice-convert', async () => {
      const soffice = (await api.locateHelper('soffice')).path;
      if (!soffice) return { skipped: 'LibreOffice not installed' };
      const dir = await api.tempDir();
      const docx = await api.pathJoin(dir, 'sample.txt');
      await api.writeFile(docx, new TextEncoder().encode('Converted by LibreOffice.\nSecond line.'));
      await api.runHelper('soffice', ['--convert-to', 'pdf', '--outdir', dir, docx]);
      const outPdf = await api.pathJoin(dir, 'sample.pdf');
      const bytes = new Uint8Array(await api.readFile(outPdf));
      const pdf = await loadDocument(bytes);
      const { pageText } = await import('./core/pdfEngine.js');
      const text = await pageText(await pdf.getPage(1));
      // and back: PDF -> docx
      await api.runHelper('soffice', ['--infilter=writer_pdf_import', '--convert-to', 'docx:MS Word 2007 XML', '--outdir', dir, outPdf]);
      const back = await api.stat(await api.pathJoin(dir, 'sample.docx'));
      await api.remove(dir);
      return { toPdfBytes: bytes.length, pages: pdf.numPages, hasText: /LibreOffice/.test(text), backToDocx: back.exists && back.size > 0 };
    });
    await step('print-html', async () => {
      // Exercises the rasterize-and-hand-to-OS path without opening a printer dialog.
      const { rasterizePage } = await import('./core/pdfEngine.js');
      const t = useStore.getState().active();
      const r = await rasterizePage(t.pdf, 1, { dpi: 96, mime: 'image/jpeg', quality: 0.8 });
      return { jpegBytes: r.bytes.length, pointsWidth: Math.round(r.pointsWidth) };
    });
    await step('secrets-roundtrip', async () => {
      const encrypted = await api.secretsEncrypted();
      await api.secretSet('ai:__smoke__', 'sk-test-12345');
      const got = await api.secretGet('ai:__smoke__');
      await api.secretSet('ai:__smoke__', '');
      const gone = await api.secretHas('ai:__smoke__');
      return { encrypted, roundTrip: got === 'sk-test-12345', cleared: !gone };
    });
    await step('every-sheet-renders', async () => {
      const { default: SheetHostMod } = { default: null };
      const ids = ['merge', 'split', 'compress', 'crop', 'pageLayout', 'overlay', 'convert', 'imagesToPdf', 'webpage', 'markdown',
        'exportImages', 'wordExport', 'imageConvert', 'extractImages', 'signature', 'stamp', 'insertImage', 'headerFooter',
        'metadata', 'bookmarks', 'bates', 'formFill', 'formDesigner', 'flatten', 'annotSummary', 'accessibility', 'encrypt', 'unlock', 'digitalSign', 'searchRedact', 'measureScale', 'preflight', 'pdfa', 'pageLabels', 'spaceAudit', 'portfolio', 'webOptimize', 'repair', 'ocr',
        'qr', 'passwordGen', 'blankPage', 'invoice', 'aiAssistant', 'aiTools', 'aiSettings', 'batch', 'properties',
        'license', 'paywall', 'preferences', 'shortcuts', 'about', 'thirdParty', 'gotoPage'];
      const st = useStore.getState();
      const broken = [];
      const errors = [];
      const onErr = (e) => errors.push(e.message || String(e.reason));
      window.addEventListener('error', onErr);
      window.addEventListener('unhandledrejection', onErr);
      for (const id of ids) {
        errors.length = 0;
        st.openSheet(id, id === 'paywall' ? { feature: 'ocr' } : {});
        await sleep(260);
        const rendered = !!document.querySelector('.modal');
        if (!rendered || errors.length) broken.push({ id, rendered, errors: [...errors] });
        st.closeSheet();
        await sleep(90);
      }
      window.removeEventListener('error', onErr);
      window.removeEventListener('unhandledrejection', onErr);
      if (broken.length) throw new Error('sheets failed to render: ' + JSON.stringify(broken));
      return { opened: ids.length };
    });
    await step('sheet-signature-shot', async () => { useStore.getState().openSheet('signature'); });
    await sleep(700);
    await api.smokeReport({ screenshot: '11-signature', steps: report.steps });
    await sleep(250);
    await step('sheet-invoice-shot', async () => { useStore.getState().closeSheet(); await sleep(150); useStore.getState().openSheet('invoice'); });
    await sleep(1400);
    await api.smokeReport({ screenshot: '12-invoice', steps: report.steps });
    await sleep(250);
    await step('sheet-ai-shot', async () => { useStore.getState().closeSheet(); await sleep(150); useStore.getState().openSheet('aiTools'); });
    await sleep(800);
    await api.smokeReport({ screenshot: '13-ai-tools', steps: report.steps });
    await sleep(250);
    await step('sheet-close', async () => { useStore.getState().closeSheet(); });
    await step('license-ipc', async () => api.licenseStatus());
    await step('helpers', async () => ({ qpdf: (await api.locateHelper('qpdf')).path, soffice: (await api.locateHelper('soffice')).path }));
    await step('ribbon-comment', async () => { useStore.getState().setUi({ ribbonTab: 'comment' }); });
    await sleep(500);
    await api.smokeReport({ screenshot: '03-comment-ribbon', steps: report.steps });
    await sleep(300);
    await step('sheet-compress', async () => { useStore.getState().openSheet('compress'); });
    await sleep(700);
    await api.smokeReport({ screenshot: '04-compress-sheet', steps: report.steps });
    await sleep(300);
    useStore.getState().closeSheet();
    await step('all-tools', async () => { useStore.getState().setUi({ allTools: true }); });
    await sleep(600);
    await api.smokeReport({ screenshot: '05-all-tools', steps: report.steps });
    await sleep(300);
    useStore.getState().setUi({ allTools: false });
    if (samples[1]) { await step('open-second', async () => { await s.openPath(samples[1]); }); await sleep(1500); await api.smokeReport({ screenshot: '06-second-doc', steps: report.steps }); await sleep(300); }
  }
  await api.smokeReport({ steps: report.steps, errors: report.errors, done: true });
}
