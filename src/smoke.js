// Headless smoke test driven by `electron . --smoke`: opens sample documents,
// exercises core operations and writes screenshots + a JSON report.
import { useStore } from './state/store.js';
import * as ops from './core/pdfOps.js';
import { writeAnnotations, flattenAnnotations } from './core/annotWriter.js';
import { loadDocument } from './core/pdfEngine.js';
import { sleep } from './core/util.js';

export async function runSmoke({ outDir, check }) {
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
  if (check === 'store') {
    await step('store-package-identity', async () => {
      const info = await api.appInfo();
      if (!info.packaged) throw new Error('Store checks must run against the packaged executable.');
      const status = await api.shellStatus();
      if (status.supported || !status.managedByStore) throw new Error('Store distribution marker was not preserved.');
      return info;
    });
    await step('store-ignores-debug-pro-override', async () => {
      const status = await api.licenseStatus();
      if (status.isPro || status.license?.orderId === 'DEBUG') throw new Error('Packaged app accepted a debug entitlement.');
      return status.source;
    });
    await step('store-privacy-without-document', async () => {
      const text = await api.privacyPolicy();
      if (!text.includes('Privacy Policy') || !text.includes('Optional AI')) throw new Error('Packaged privacy policy is missing.');
      useStore.getState().openSheet('privacy');
      await sleep(600);
      if (!document.querySelector('.summary-pre')?.textContent.includes('Privacy Policy')) throw new Error('Privacy sheet did not open without a document.');
      await api.smokeReport({ screenshot: 'store-privacy', steps: report.steps });
      useStore.getState().closeSheet();
    });
    await step('store-preferences-hide-registry-controls', async () => {
      useStore.getState().openSheet('preferences');
      await sleep(600);
      if (document.body.textContent.includes('Add to Explorer right-click menu')) throw new Error('Store edition exposes registry registration.');
      useStore.getState().closeSheet();
    });
    for (const name of ['qpdf', 'soffice']) await step(`store-bundled-${name}`, async () => {
      const location = (await api.locateHelper(name))?.path;
      if (!location || !/[\\/]resources[\\/]helpers[\\/]/i.test(location)) throw new Error(`${name} was not found inside the package.`);
      const result = await api.helperVersion(name);
      if (!result) throw new Error(`${name} could not execute from the package.`);
      return { location, version: result };
    });
    await step('store-free-document-editing', async () => {
      const { PDFDocument } = await import('pdf-lib');
      const document = await PDFDocument.create();
      document.addPage([400, 400]);
      const tab = await useStore.getState().openBytes(await document.save(), { name: 'store-check.pdf' });
      await useStore.getState().replaceBytes(tab.id, (bytes) => ops.rotatePages(bytes, [0], 90), { label: 'Rotate' });
      const loaded = await loadDocument(useStore.getState().active().bytes);
      try { if ((await loaded.getPage(1)).rotate !== 90) throw new Error('Free rotate operation failed.'); }
      finally { await loaded.destroy(); }
      await api.smokeReport({ screenshot: 'store-document', steps: report.steps });
    });
    await api.smokeReport({ steps: report.steps, errors: report.errors, done: true });
    return;
  }
  const samples = (window.__SMOKE_FILES__ || (await api.listDir(outDir).catch(() => [])).filter((f) => /\.pdf$/i.test(f.name) && !/^(annotated|flattened|encrypted|invoice|pdfa-from-app)\.pdf$/i.test(f.name) && !/^signed/i.test(f.name)).map((f) => f.path).sort());
  await sleep(600);
  await api.smokeReport({ screenshot: '01-welcome', steps: report.steps });
  await sleep(400);
  await step('modal-focus-and-tool-discovery', async () => {
    const caller = document.querySelector('.welcome-actions button');
    caller.focus();
    const savedFavorites = useStore.getState().settings.favoriteTools;
    const savedRecents = useStore.getState().settings.recentTools;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
    await sleep(200);
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog || !document.getElementById(dialog.getAttribute('aria-labelledby'))) throw new Error('Dialog has no accessible title');
    const input = dialog.querySelector('input');
    if (document.activeElement !== input) throw new Error('Tool search did not receive focus');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    if (!document.activeElement.classList.contains('tool-card')) throw new Error('ArrowDown did not focus a tool');
    const star = dialog.querySelector('.tool-favorite');
    star.click();
    await sleep(100);
    if (!useStore.getState().settings.favoriteTools.includes('merge')) throw new Error('Favorite was not saved');
    const buttons = [...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled)')].filter((el) => el.getClientRects().length);
    buttons.at(-1).focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    if (document.activeElement !== buttons[0]) throw new Error('Tab escaped the dialog');
    useStore.getState().setUi({ allTools: false });
    await sleep(100);
    if (document.activeElement !== caller) throw new Error('Dialog did not restore focus');
    const { launchTool } = await import('./tools/registry.js');
    launchTool('merge', useStore.getState());
    await sleep(200);
    if (useStore.getState().settings.recentTools[0] !== 'merge') throw new Error('Tool use was not recorded');
    useStore.getState().closeSheet();
    useStore.getState().saveSettings({ favoriteTools: savedFavorites, recentTools: savedRecents });
    return { favorites: true, keyboard: true, focusTrap: true, focusRestoration: true };
  });
  await step('cancellation-ui', async () => {
    const { abortable } = await import('./core/tasks.js');
    const work = useStore.getState().busy('Cancellation check…', (update) => abortable(new Promise(() => {}), update.signal), { cancellable: true });
    const outcome = work.then(() => 'completed', (error) => error.name);
    await sleep(100);
    const button = [...document.querySelectorAll('.busy-dialog button')].find((el) => el.textContent.includes('Cancel operation'));
    if (!button) throw new Error('Cancel button is missing');
    button.click();
    if (await outcome !== 'AbortError') throw new Error('Cancellation did not reach processing');
    await sleep(100);
    if (useStore.getState().ui.busy) throw new Error('Cancelled operation left the overlay open');
  });
  if (samples.length) {
    await step('open', async () => { const t = await s.openPath(samples[0]); if (!t) throw new Error('open failed'); return { pages: t.numPages }; });
    await step('encrypted-recovery-ipc', async () => {
      const tab = useStore.getState().active(), id = crypto.randomUUID();
      try {
        await api.recoveryWrite(id, { name: tab.name, bytes: tab.bytes, annots: [{ type: 'redact', page: 1, rect: [1, 2, 3, 4] }], password: 'recovery-test' });
        const copy = await api.recoveryRead(id);
        if (copy.bytes.length !== tab.bytes.length || copy.password !== 'recovery-test' || copy.annots[0].type !== 'redact') throw new Error('Recovery copy did not round-trip through encryption');
        const listed = (await api.recoveryList()).find((item) => item.id === id);
        if (!listed || listed.name !== tab.name) throw new Error('Recovery copy was not listed');
        return { bytes: copy.bytes.length, pendingMarks: true };
      } finally { await api.recoveryRemove(id); }
    });
    await step('compression-preserves-pending-annotations', async () => {
      const { PDFDocument, StandardFonts } = await import('pdf-lib');
      const { renderPageToCanvas } = await import('./core/pdfEngine.js');
      const document = await PDFDocument.create();
      const font = await document.embedFont(StandardFonts.Helvetica);
      document.addPage([612, 792]).drawText('Compression check', { x: 72, y: 700, font, size: 18 });
      // Incompressible fixture data makes the raster candidate win reliably.
      const payload = new Uint8Array(128 * 1024);
      crypto.getRandomValues(payload.subarray(0, 65536));
      crypto.getRandomValues(payload.subarray(65536));
      await document.attach(payload, 'fixture.bin');
      const tab = await useStore.getState().openBytes(await document.save(), { name: 'pending-compression.pdf' });
      try {
        useStore.getState().addAnnot({ type: 'text', page: 1, rect: [100, 400, 450, 460], text: 'PENDING CHANGE', fontSize: 24, textColor: '#ff0000' });
        useStore.getState().openSheet('compress');
        let button;
        const loadingEnd = Date.now() + 10000;
        while (!button && Date.now() < loadingEnd) {
          button = [...window.document.querySelectorAll('.modal button')].find((el) => el.textContent.trim() === 'Compress');
          if (!button) await sleep(100);
        }
        if (!button) throw new Error('Compression action is missing');
        button.click();
        const end = Date.now() + 20000;
        while (useStore.getState().tabs.find((item) => item.id === tab.id).docVersion === tab.docVersion && Date.now() < end) {
          const error = useStore.getState().ui.toast;
          if (error?.error) throw new Error(error.message);
          await sleep(100);
        }
        const current = useStore.getState().tabs.find((item) => item.id === tab.id);
        if (current.docVersion === tab.docVersion) throw new Error(`Compression did not finish: ${useStore.getState().ui.busy?.message || useStore.getState().ui.toast?.message || 'idle'}`);
        const { canvas } = await renderPageToCanvas(await current.pdf.getPage(1));
        try {
          const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          let red = 0;
          for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 150 && pixels[i + 1] < 100 && pixels[i + 2] < 100) red++;
          if (red < 100) throw new Error('Raster compression lost the pending annotation');
          return { pendingAnnotationPixels: red, before: tab.bytes.length, after: current.bytes.length };
        } finally { canvas.width = canvas.height = 0; }
      } finally {
        useStore.getState().closeSheet();
        await useStore.getState().closeTab(tab.id, { force: true });
      }
    });
    if (check === 'compression') { await api.smokeReport({ steps: report.steps, errors: report.errors, done: true }); return; }
    await sleep(1800);
    // the invisible selectable text must sit exactly over the drawn text
    await step('text-layer-aligned', async () => {
      const t = useStore.getState().active();
      const page = await t.pdf.getPage(1);
      const spans = [...document.querySelectorAll('.page-wrap[data-page="1"] .textLayer span')].filter((e) => e.textContent.trim() && !e.querySelector('span'));
      if (!spans.length) return 'no text on page 1';
      const scale = Number(getComputedStyle(spans[0].parentElement.closest('.textLayer')).getPropertyValue('--scale-factor')) || 1;
      const items = (await page.getTextContent()).items.filter((i) => i.str.trim());
      const ratios = [];
      spans.slice(0, 60).forEach((sp) => {
        const it = items.find((i) => i.str === sp.textContent); if (!it) return;
        const want = Math.hypot(it.transform[2], it.transform[3]) * scale;
        if (want > 2) ratios.push(sp.getBoundingClientRect().height / want);
      });
      ratios.sort((a, b) => a - b);
      const med = ratios[Math.floor(ratios.length / 2)];
      if (!(med > 0.8 && med < 1.4)) throw new Error(`text layer height off: ${med?.toFixed(2)}x of the drawn text (${ratios.length} spans)`);
      return { spans: ratios.length, medianRatio: +med.toFixed(2) };
    });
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
        { id: 'a4', type: 'text', page: 1, rect: [320, 500, 520, 560], text: 'Hello from SKPdfEditor', fontSize: 14, textColor: '#111111' },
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
      // Alt+click edits one line even when it belongs to a paragraph
      target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, altKey: true }));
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
    await step('edit-paragraph', async () => {
      const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
      const d = await PDFDocument.create();
      const font = await d.embedFont(StandardFonts.TimesRoman);
      const pg = d.addPage([612, 792]);
      pg.drawText('Terms of service', { x: 72, y: 720, size: 18, font });
      ['The customer agrees to pay all invoices within thirty days', 'of receipt. Late payments accrue interest at the rate set', 'out in the schedule.'].forEach((t, i) => pg.drawText(t, { x: 72, y: 680 - 16 * i, size: 13, font, color: rgb(0.1, 0.2, 0.5) }));
      pg.drawText('Signed on behalf of the company', { x: 72, y: 500, size: 11, font });
      const t = await useStore.getState().openBytes(await d.save(), { name: 'terms.pdf' });
      useStore.getState().setTool('editText');
      const line = await waitFor(() => [...document.querySelectorAll('.page-wrap[data-page="1"] .textedit-line.in-para')][0], 10000);
      if (!line) throw new Error('no paragraph outlined');
      line.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
      const area = await waitFor(() => document.querySelector('.textedit-area'));
      if (!area) throw new Error('clicking a paragraph line did not open the paragraph editor');
      const original = area.value;
      const next = `${original} Disputed amounts must be raised in writing within ten business days, after which the invoice is treated as accepted.`;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, next);
      area.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(300);
      await api.smokeReport({ screenshot: '07d-edit-paragraph', steps: report.steps });
      await sleep(300);
      const version = useStore.getState().active().docVersion;
      area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      const changed = await waitFor(() => useStore.getState().active().docVersion > version, 15000);
      if (!changed) throw new Error(`paragraph edit was not applied (${document.querySelector('.toast')?.textContent || 'no message'})`);
      await sleep(900);
      await api.smokeReport({ screenshot: '07e-edited-paragraph', steps: report.steps });
      await sleep(300);
      const page = await useStore.getState().active().pdf.getPage(1);
      const got = (await page.getTextContent()).items.map((i) => i.str).join(' ').replace(/\s+/g, ' ');
      if (!got.replace(/\s+/g, '').includes(next.replace(/\s+/g, ''))) throw new Error('pdf.js does not read the new paragraph');
      if (!got.includes('Signed on behalf of the company')) throw new Error('text below the paragraph was lost');
      useStore.getState().setTool('hand');
      await useStore.getState().closeTab(t.id, { force: true });
      return { original, lines: got.length };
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
    // A signed file dropped into the smoke folder is verified through the real IPC and sheet
    const signedFile = (await api.listDir(outDir).catch(() => [])).find((f) => /^signed.*\.pdf$/i.test(f.name));
    if (signedFile) {
      await step('verify-signature-ui', async () => {
        const t = await useStore.getState().openPath(signedFile.path);
        const [sig] = await api.signVerify(t.bytes);
        if (!sig) throw new Error('no signature found');
        if (!sig.trust) throw new Error('verification returned no trust assessment');
        useStore.getState().openSheet('digitalSign', { mode: 'verify' });
        const end = Date.now() + 8000;
        while (!document.querySelector('.sig-card') && Date.now() < end) await sleep(100);
        if (!document.querySelector('.sig-card')) throw new Error('signature card did not render');
        await sleep(300);
        await api.smokeReport({ screenshot: '11c-verify-signature', steps: report.steps });
        await sleep(300);
        useStore.getState().closeSheet();
        await useStore.getState().closeTab(useStore.getState().activeId, { force: true });
        return { valid: sig.signatureValid, unmodified: sig.documentUnmodified, trust: sig.trust.status, reason: sig.trust.reason };
      });
    }
    await step('pdfa-embeds-fonts', async () => {
      // the sample uses non-embedded Helvetica; the app must fetch and embed its replacement
      const { convertToPdfA } = await import('./core/pdfa.js');
      const res = await convertToPdfA(useStore.getState().active().bytes, { part: 2, title: 'Smoke' });
      const embedded = res.changes.find((c) => /Embedded/.test(c));
      if (!embedded) throw new Error(`fonts were not embedded; blockers: ${JSON.stringify(res.blockers.map((b) => b.title || b.id))}`);
      if (res.blockers.length) throw new Error(`still blocked: ${JSON.stringify(res.blockers.map((b) => b.title || b.id))}`);
      await api.writeFile(await api.pathJoin(outDir, 'pdfa-from-app.pdf'), res.bytes);
      return { embedded, bytes: res.bytes.length };
    });
    await step('compare-visual', async () => {
      const { PDFDocument, rgb } = await import('pdf-lib');
      const st = useStore.getState();
      const left = st.active();
      // the same document with a red box drawn on page 2 — no text changes at all
      const doc = await PDFDocument.load(left.bytes);
      doc.getPages()[1].drawRectangle({ x: 300, y: 300, width: 120, height: 60, color: rgb(0.9, 0.1, 0.1) });
      await st.openBytes(await doc.save(), { name: 'changed-copy.pdf' });
      st.setActive?.(left.id);
      useStore.setState((s) => ({ activeId: left.id, ui: { ...s.ui, compareMode: true } }));
      const waitFor = async (fn, ms = 15000) => { const end = Date.now() + ms; let v; while (!(v = fn()) && Date.now() < end) await sleep(150); return v; };
      const btn = await waitFor(() => [...document.querySelectorAll('.cmp-bar button')].find((b) => b.textContent.includes('Visual diff') && !b.disabled));
      if (!btn) throw new Error('Visual diff button not available');
      btn.click();
      const done = await waitFor(() => /look different|looks the same/.test(document.querySelector('.cmp-visual')?.textContent || '') && document.querySelector('.cmp-visual'));
      if (!done) throw new Error('visual scan did not finish');
      const chips = [...document.querySelectorAll('.cmp-vchip')].map((c) => c.textContent);
      if (chips.join() !== 'p2') throw new Error(`expected only p2 to differ, got ${chips.join() || 'none'}`);
      document.querySelector('.cmp-vchip').click();
      const box = await waitFor(() => document.querySelector('.cmp-page[data-page="2"] .cmp-vbox'));
      if (!box) throw new Error('no change outlined on page 2');
      await sleep(500);
      await api.smokeReport({ screenshot: '11d-compare-visual', steps: report.steps });
      await sleep(300);
      const boxes = document.querySelectorAll('.cmp-page[data-page="2"] .cmp-vbox').length;
      useStore.getState().setUi({ compareMode: false });
      const other = useStore.getState().tabs.find((t) => t.name === 'changed-copy.pdf');
      if (other) await useStore.getState().closeTab(other.id, { force: true });
      useStore.setState({ activeId: left.id });
      return { pagesDiffering: chips, boxesOnPage2: boxes };
    });
    // ── AI features, against scripted replies (no API calls, no key needed) ──
    {
      const aiCalls = [];
      let nextReply = () => '[]';
      window.__SMOKE_AI__ = async (req) => { aiCalls.push(req); return nextReply(req); };
      const savedAi = useStore.getState().settings.ai;
      useStore.setState((s) => ({ settings: { ...s.settings, ai: { ...s.settings.ai, provider: 'ollama', model: 'smoke' } } }));
      const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (!(v = fn()) && Date.now() < end) await sleep(120); return v; };
      const clickText = (sel, text) => { const el = [...document.querySelectorAll(sel)].find((b) => b.textContent.includes(text)); if (!el) throw new Error(`no "${text}" button`); el.click(); return el; };
      const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');

      await step('ai-find-personal-data', async () => {
        const d = await PDFDocument.create();
        const font = await d.embedFont(StandardFonts.Helvetica);
        const pg = d.addPage([612, 792]);
        pg.drawText('Patient: Jane Q. Doe', { x: 72, y: 700, size: 14, font });
        pg.drawText('Phone: (555) 010-7788   Ref 4471', { x: 72, y: 670, size: 14, font });
        pg.drawText('Reviewed by Jane Q. Doe on 04/12/2026', { x: 72, y: 640, size: 14, font });
        await useStore.getState().openBytes(await d.save(), { name: 'patient.pdf' });
        nextReply = () => JSON.stringify([
          { page: 1, type: 'name', text: 'Jane Q. Doe' },
          { page: 1, type: 'phone', text: '(555) 010-7788' },
          { page: 1, type: 'name', text: 'John Smith' },          // hallucinated: must be discarded
        ]);
        useStore.getState().openSheet('searchRedact');
        (await waitFor(() => [...document.querySelectorAll('.sheet-tabs button')].find((b) => b.textContent.includes('Personal data')))).click();
        const findBtn = await waitFor(() => [...document.querySelectorAll('.modal button')].find((b) => b.textContent.includes('Find with AI') && !b.disabled));
        if (!findBtn) throw new Error('Find with AI is not available');
        findBtn.click();
        const rows = await waitFor(() => { const r = document.querySelectorAll('.match-list .form-row'); return r.length ? r : null; });
        if (!rows) throw new Error('no matches listed');
        const texts = [...rows].map((r) => r.querySelector('.match-text').textContent);
        const note = [...document.querySelectorAll('.callout')].map((c) => c.textContent).join(' ');
        await sleep(300);
        await api.smokeReport({ screenshot: '12a-ai-personal-data', steps: report.steps });
        await sleep(300);
        if (texts.filter((t) => t === 'Jane Q. Doe').length !== 2) throw new Error(`expected both mentions of the name, got ${texts.join(' | ')}`);
        if (!texts.includes('(555) 010-7788')) throw new Error('phone number not matched');
        if (texts.some((t) => /John Smith/.test(t))) throw new Error('a hallucinated name was matched');
        if (!/discarded/.test(note)) throw new Error('the discarded suggestion was not reported');
        const sent = aiCalls.at(-1).messages[0].content;
        if (!sent.includes('Patient: Jane Q. Doe')) throw new Error('page text was not sent');
        useStore.getState().closeSheet();
        return { matches: texts };
      });

      await step('ai-tables-to-excel', async () => {
        nextReply = () => '# Line items\nItem,Qty,Price\nWidget,2,9.50\n"Bolt, M6",10,0.20\n\n# Totals\nLabel,Amount\nTotal,21.00';
        useStore.getState().openSheet('aiTools');
        await waitFor(() => document.querySelector('.ai-task'));
        clickText('.ai-task', 'Extract tables');
        await sleep(150);
        clickText('.modal button', 'Run Extract tables');
        const ok = await waitFor(() => [...document.querySelectorAll('.modal button')].find((b) => b.textContent.includes('Save as Excel')));
        if (!ok) throw new Error('Save as Excel did not appear');
        const info = [...document.querySelectorAll('.callout-success')].map((c) => c.textContent).join(' ');
        await sleep(300);
        await api.smokeReport({ screenshot: '12b-ai-tables', steps: report.steps });
        await sleep(300);
        useStore.getState().closeSheet();
        if (!/2 tables/.test(info)) throw new Error(`unexpected result: ${info}`);
        return { info };
      });

      await step('ai-alt-text', async () => {
        const { autoTag } = await import('./core/accessibility.js');
        const d = await PDFDocument.create();
        const pg = d.addPage([612, 792]);
        const font = await d.embedFont(StandardFonts.Helvetica);
        pg.drawText('Figure 1: Quarterly revenue', { x: 72, y: 720, size: 12, font });
        // a small generated chart image, so the crop has real pixels
        const c = document.createElement('canvas'); c.width = 200; c.height = 120;
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 200, 120);
        [30, 55, 80, 110].forEach((h, i) => { g.fillStyle = '#2563eb'; g.fillRect(20 + i * 45, 120 - h, 30, h); });
        const png = await d.embedPng(Uint8Array.from(atob(c.toDataURL('image/png').split(',')[1]), (ch) => ch.charCodeAt(0)));
        pg.drawImage(png, { x: 72, y: 500, width: 200, height: 120 });
        pg.drawRectangle({ x: 400, y: 500, width: 10, height: 10, color: rgb(0, 0, 0) });
        const tagged = await autoTag(await d.save());
        await useStore.getState().openBytes(tagged.bytes, { name: 'figure.pdf' });
        nextReply = (req) => {
          const img = req.messages[0].content.find((p) => p.type === 'image');
          if (!img || img.data.length < 200) return 'NO IMAGE';
          return 'Alt text: "Image of a bar chart showing quarterly revenue rising in each of four quarters."';
        };
        useStore.getState().openSheet('accessibility');
        const btn = await waitFor(() => [...document.querySelectorAll('.a11y-alt button')].find((b) => b.textContent.trim() === 'Suggest' && !b.disabled));
        if (!btn) throw new Error('no Suggest button for the figure');
        btn.click();
        let toastText = '';
        const area = await waitFor(() => {
          const t = document.querySelector('.a11y-alt textarea');
          toastText = toastText || document.querySelector('.toast')?.textContent || '';
          return (t && t.value) || toastText ? t : null;
        });
        if (area && !area.value) throw new Error(`suggestion failed: ${toastText} (AI calls: ${aiCalls.length})`);
        await sleep(300);
        await api.smokeReport({ screenshot: '12c-ai-alt-text', steps: report.steps });
        await sleep(300);
        useStore.getState().closeSheet();
        if (!area) throw new Error(`the suggestion did not fill the field (${toastText || 'no message'})`);
        const call = aiCalls.at(-1);
        const img = call.messages[0].content.find((p) => p.type === 'image');
        if (!area) throw new Error('the suggestion did not fill the field');
        if (area.value !== 'A bar chart showing quarterly revenue rising in each of four quarters.') throw new Error(`unexpected alt text: ${area.value}`);
        if (!/Quarterly revenue/.test(call.messages[0].content.find((p) => p.type === 'text').text)) throw new Error('page context was not sent');
        return { alt: area.value, imageBase64Length: img.data.length };
      });

      await step('ai-compare-summary', async () => {
        const st = useStore.getState();
        const left = st.tabs.find((t) => t.name === 'patient.pdf');
        const d = await PDFDocument.load(left.bytes);
        d.getPages()[0].drawText('Balance due: $750', { x: 72, y: 600, size: 14, font: await d.embedFont(StandardFonts.Helvetica) });
        await st.openBytes(await d.save(), { name: 'patient-v2.pdf' });
        useStore.setState((s) => ({ activeId: left.id, ui: { ...s.ui, compareMode: true } }));
        const other = await waitFor(() => useStore.getState().tabs.find((t) => t.name === 'patient-v2.pdf'));
        const select = await waitFor(() => document.querySelector('.cmp-bar select'));
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, other.id);
        select.dispatchEvent(new Event('change', { bubbles: true }));
        await sleep(400);
        clickText('.cmp-bar button', 'Change report');
        const sumBtn = await waitFor(() => [...document.querySelectorAll('.cmp-report button')].find((b) => b.textContent.includes('Summarise')));
        if (!sumBtn) throw new Error('no Summarise changes button');
        nextReply = (req) => (req.messages[0].content.includes('Balance due: $750') ? 'The revision adds a balance.\n\n- **Balance due: $750** added on page 1.\n\nNo cosmetic-only changes.' : 'MISSING DIFF');
        sumBtn.click();
        const panel = await waitFor(() => { const p = document.querySelector('.cmp-summary'); return p && /Balance due/.test(p.textContent) ? p : null; });
        await sleep(300);
        await api.smokeReport({ screenshot: '12d-ai-compare-summary', steps: report.steps });
        await sleep(300);
        useStore.getState().setUi({ compareMode: false });
        if (!panel) throw new Error(`summary not shown: ${document.querySelector('.cmp-summary')?.textContent || 'nothing'}`);
        return { summary: panel.textContent.slice(0, 80) };
      });

      for (const name of ['patient.pdf', 'patient-v2.pdf', 'figure.pdf']) {
        const t = useStore.getState().tabs.find((x) => x.name === name);
        if (t) await useStore.getState().closeTab(t.id, { force: true });
      }
      delete window.__SMOKE_AI__;
      useStore.setState((s) => ({ settings: { ...s.settings, ai: savedAi } }));
    }

    await step('recipes-ui', async () => {
      const waitFor = async (fn, ms = 15000) => { const end = Date.now() + ms; let v; while (!(v = fn()) && Date.now() < end) await sleep(120); return v; };
      const clickText = (sel, text) => { const el = [...document.querySelectorAll(sel)].find((b) => b.textContent.includes(text) && !b.disabled); if (!el) throw new Error(`no "${text}"`); el.click(); };
      const realConfirm = window.confirm;
      window.confirm = () => true;
      try {
        const st = useStore.getState();
        const before = st.active();
        const savedCount = (st.settings.recipes || []).length;
        st.openSheet('recipes');
        await waitFor(() => document.querySelector('.recipe-item'));
        clickText('.recipe-item', 'Confidential draft');
        await sleep(200);
        clickText('.modal button', 'Run on open document');
        const done = await waitFor(() => useStore.getState().active().docVersion > before.docVersion);
        if (!done) throw new Error('the recipe did not change the document');
        await waitFor(() => document.querySelector('.recipe-log'));
        await sleep(300);
        await api.smokeReport({ screenshot: '13-recipes', steps: report.steps });
        await sleep(300);
        const page = await useStore.getState().active().pdf.getPage(1);
        const text = (await page.getTextContent()).items.map((i) => i.str).join(' ');
        if (!/CONFIDENTIAL/.test(text) || !/Page 1 of/.test(text)) throw new Error(`watermark or page number missing: ${text.slice(0, 120)}`);
        // make an editable copy, add a step, save, delete
        clickText('.modal button', 'Duplicate to edit');
        await waitFor(() => (useStore.getState().settings.recipes || []).length === savedCount + 1);
        const add = document.querySelector('.recipe-body select');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call([...document.querySelectorAll('.recipe-body select')].at(-1), 'stripMeta');
        [...document.querySelectorAll('.recipe-body select')].at(-1).dispatchEvent(new Event('change', { bubbles: true }));
        void add;
        await waitFor(() => document.querySelectorAll('.recipe-step').length === 3);
        clickText('.modal button', 'Save');
        const saved = await waitFor(() => (useStore.getState().settings.recipes || []).find((r) => r.name === 'Confidential draft (copy)' && r.steps.length === 3));
        if (!saved) throw new Error('the edited copy was not saved');
        clickText('.modal button', 'Delete');
        await waitFor(() => (useStore.getState().settings.recipes || []).length === savedCount);
        useStore.getState().closeSheet();
        await useStore.getState().undo();
        return { steps: saved.steps.map((x) => x.type) };
      } finally { window.confirm = realConfirm; }
    });
    await step('scanner-ui', async () => {
      const waitFor = async (fn, ms = 60000) => { const end = Date.now() + ms; let v; while (!(v = fn()) && Date.now() < end) await sleep(200); return v; };
      useStore.getState().openSheet('scanner');
      const ready = await waitFor(() => document.querySelector('.modal select') || [...document.querySelectorAll('.modal .empty')].find((e) => /No scanners/.test(e.textContent)));
      if (!ready) throw new Error('the scanner list never loaded');
      const devices = await api.scanList();
      await sleep(2500);                         // let the capability check finish
      await api.smokeReport({ screenshot: '11i-scanner', steps: report.steps });
      await sleep(300);
      const info = { devices: devices.map((d) => d.name) };
      // a real scan only when explicitly enabled — it operates the physical scanner
      const enabled = (await api.listDir(outDir).catch(() => [])).some((f) => f.name === 'scan-enabled');
      const flatbed = devices.find((d) => /ET-2720/.test(d.name)) || devices[0];
      if (enabled && flatbed) {
        const r = await api.scanAcquire({ deviceId: flatbed.id, dpi: 100, mode: 'gray', source: 'flatbed' });
        const { imagesToPdf } = await import('./core/pdfOps.js');
        const { PDFDocument } = await import('pdf-lib');
        const pdf = await PDFDocument.load(await imagesToPdf(r.pages.map((p) => ({ bytes: new Uint8Array(p.bytes), type: p.type, dpi: r.dpi }))));
        const { width, height } = pdf.getPages()[0].getSize();
        info.scanned = { pages: r.pages.length, type: r.pages[0].type, pageInches: [+(width / 72).toFixed(2), +(height / 72).toFixed(2)] };
      }
      useStore.getState().closeSheet();
      return info;
    });
    await step('redact-remove-content', async () => {
      const { PDFDocument, StandardFonts } = await import('pdf-lib');
      const waitFor = async (fn, ms = 15000) => { const end = Date.now() + ms; let v; while (!(v = fn()) && Date.now() < end) await sleep(120); return v; };
      const d = await PDFDocument.create();
      const font = await d.embedFont(StandardFonts.Helvetica);
      const pg = d.addPage([612, 792]);
      const line = 'Account 12345678 belongs to Jane Doe';
      pg.drawText(line, { x: 72, y: 700, size: 14, font });
      const x0 = 72 + font.widthOfTextAtSize('Account ', 14), x1 = x0 + font.widthOfTextAtSize('12345678', 14);
      const t = await useStore.getState().openBytes(await d.save(), { name: 'account.pdf' });
      useStore.getState().addAnnot({ type: 'redact', page: 1, rect: [x0 - 1, 696, x1 + 1, 714] });
      useStore.getState().openSheet('applyRedactions');
      const btn = await waitFor(() => [...document.querySelectorAll('.modal button')].find((b) => b.textContent.includes('Redact permanently')));
      await sleep(200);
      await api.smokeReport({ screenshot: '11g-apply-redactions', steps: report.steps });
      await sleep(300);
      const v = useStore.getState().active().docVersion;
      btn.click();
      if (!(await waitFor(() => useStore.getState().active().docVersion > v))) throw new Error('redaction was not applied');
      await sleep(900);
      await api.smokeReport({ screenshot: '11h-redacted', steps: report.steps });
      await sleep(300);
      const page = await useStore.getState().active().pdf.getPage(1);
      const text = (await page.getTextContent()).items.map((i) => i.str).join(' ');
      await useStore.getState().closeTab(t.id, { force: true });
      if (/1234|5678/.test(text)) throw new Error(`redacted digits still readable: ${text}`);
      if (!/Account/.test(text) || !/belongs to Jane Doe/.test(text)) throw new Error(`surrounding text was lost (page flattened?): "${text}"`);
      return { textAfter: text.replace(/\s+/g, ' ').trim() };
    });
    await step('form-calculations-ui', async () => {
      const { createFormFields } = await import('./core/formOps.js');
      const { PDFDocument } = await import('pdf-lib');
      const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (!(v = fn()) && Date.now() < end) await sleep(120); return v; };
      const setSelect = (el, v) => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('change', { bubbles: true })); };
      const setInput = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
      const d = await PDFDocument.create(); d.addPage([612, 792]);
      const made = await createFormFields(await d.save(), ['Qty', 'Price', 'Total'].map((name, i) => ({ fieldType: 'text', name, page: 1, rect: [72, 700 - i * 40, 272, 724 - i * 40] })));
      const t = await useStore.getState().openBytes(made.bytes, { name: 'order-form.pdf' });
      // design: Total = Qty * Price, shown as currency
      useStore.getState().openSheet('formDesigner');
      const row = await waitFor(() => [...document.querySelectorAll('.form-row')].find((r) => r.querySelector('.form-name')?.textContent === 'Total'));
      row.click();
      const panel = await waitFor(() => [...document.querySelectorAll('.form-props')].find((p) => /Calculation/.test(p.textContent)));
      if (!panel) throw new Error('no calculation panel');
      const [kindSel, fmtSel] = panel.querySelectorAll('select');
      setSelect(kindSel, 'sfn');
      await sleep(150);
      setSelect(fmtSel, 'currency');
      await sleep(150);
      setInput(await waitFor(() => panel.querySelector('input.mono')), 'Qty * Price');
      await sleep(200);
      await api.smokeReport({ screenshot: '11e-form-calc-design', steps: report.steps });
      await sleep(300);
      const v1 = useStore.getState().active().docVersion;
      [...panel.querySelectorAll('button')].find((b) => b.textContent.includes('Apply calculation')).click();
      if (!(await waitFor(() => useStore.getState().active().docVersion > v1))) throw new Error('calculation was not saved');
      // fill: Qty 3, Price 2.5 → Total shows $7.50 before applying
      useStore.getState().openSheet('formFill');
      const inputs = await waitFor(() => { const f = [...document.querySelectorAll('.modal .field')]; return f.length >= 3 ? f : null; });
      const byLabel = (l) => inputs.find((f) => f.querySelector('label, .field-label')?.textContent.startsWith(l))?.querySelector('input');
      setInput(byLabel('Qty'), '3');
      setInput(byLabel('Price'), '2.5');
      await sleep(250);
      const shown = byLabel('Total')?.value;
      await api.smokeReport({ screenshot: '11f-form-calc-fill', steps: report.steps });
      await sleep(300);
      if (shown !== '$7.50') throw new Error(`calculated field shows "${shown}"`);
      const v2 = useStore.getState().active().docVersion;
      [...document.querySelectorAll('.modal button')].find((b) => b.textContent.trim() === 'Apply').click();
      if (!(await waitFor(() => useStore.getState().active().docVersion > v2))) throw new Error('form was not filled');
      const { listFormFields } = await import('./core/pdfOps.js');
      const stored = (await listFormFields(useStore.getState().active().bytes)).find((f) => f.name === 'Total').value;
      await useStore.getState().closeTab(t.id, { force: true });
      if (stored !== '7.5') throw new Error(`stored value is "${stored}"`);
      return { shown, stored };
    });
    await step('form-appearance-ui', async () => {
      const { createFormFields, listFieldsDetailed } = await import('./core/formOps.js');
      const st = useStore.getState();
      const t0 = st.active();
      await st.replaceBytes(t0.id, async (b) => (await createFormFields(b, [{ fieldType: 'text', name: 'SmokeStyled', page: 1, rect: [72, 300, 272, 324], borderColor: '#ff0000' }])).bytes, { label: 'smoke field' });
      st.openSheet('formDesigner');
      const waitFor = async (fn, ms = 6000) => { const end = Date.now() + ms; let v; while (!(v = fn()) && Date.now() < end) await sleep(100); return v; };
      const row = await waitFor(() => [...document.querySelectorAll('.form-row')].find((r) => r.textContent.includes('SmokeStyled')));
      if (!row) throw new Error('field row not listed');
      row.click();
      const look = await waitFor(() => document.querySelector('.form-look'));
      if (!look) throw new Error('appearance controls did not appear');
      const colour = [...look.querySelectorAll('input[type=color]')].find((i) => i.getAttribute('aria-label') === 'Text colour');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(colour, '#0000ff');
      colour.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(150);
      await api.smokeReport({ screenshot: '11b-form-appearance', steps: report.steps });
      await sleep(300);
      const version = useStore.getState().active().docVersion;
      [...document.querySelectorAll('.form-props button')].find((b) => b.textContent.includes('Apply changes')).click();
      const done = await waitFor(() => useStore.getState().active().docVersion > version, 10000);
      if (!done) throw new Error('changes were not applied');
      const f = (await listFieldsDetailed(useStore.getState().active().bytes)).find((x) => x.name === 'SmokeStyled');
      if (f.appearance.textColor !== '#0000ff') throw new Error(`text colour is ${f.appearance.textColor}`);
      if (f.appearance.borderColor !== '#ff0000') throw new Error('untouched border colour changed');
      await useStore.getState().undo(); await useStore.getState().undo();
      return f.appearance;
    });
    await step('every-sheet-renders', async () => {
      const { default: SheetHostMod } = { default: null };
      const ids = ['merge', 'split', 'compress', 'crop', 'pageLayout', 'overlay', 'convert', 'imagesToPdf', 'webpage', 'markdown',
        'exportImages', 'wordExport', 'imageConvert', 'extractImages', 'signature', 'stamp', 'insertImage', 'headerFooter',
        'metadata', 'bookmarks', 'bates', 'formFill', 'formDesigner', 'flatten', 'annotSummary', 'accessibility', 'encrypt', 'unlock', 'digitalSign', 'searchRedact', 'measureScale', 'preflight', 'pdfa', 'pageLabels', 'spaceAudit', 'portfolio', 'recipes', 'scanner', 'webOptimize', 'repair', 'ocr',
        'qr', 'passwordGen', 'blankPage', 'invoice', 'aiAssistant', 'aiTools', 'aiSettings', 'batch', 'properties',
        'license', 'paywall', 'preferences', 'shortcuts', 'about', 'thirdParty', 'privacy', 'gotoPage'];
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
    for (const t of ['home', 'comment', 'view', 'document', 'convert', 'tools', 'form', 'protect', 'ai']) {
      await step(`ribbon-${t}`, async () => {
        useStore.getState().setUi({ ribbonTab: t });
        await sleep(400);
        // a group whose title is pushed below the ribbon has too much stacked in it
        const box = document.querySelector('.rb-content').getBoundingClientRect();
        const hidden = [...document.querySelectorAll('.rb-content .rb-title')].filter((el) => el.getBoundingClientRect().bottom > box.bottom + 1).map((el) => el.textContent);
        if (hidden.length) throw new Error(`group titles pushed out of view: ${hidden.join(', ')}`);
        return { groups: document.querySelectorAll('.rb-content .rb-group').length };
      });
      await api.smokeReport({ screenshot: `03-${t}-ribbon`, steps: report.steps });
      await sleep(300);
    }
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
