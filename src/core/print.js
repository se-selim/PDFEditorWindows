// Print by rendering pages to images and handing an HTML document to the OS print dialog.
import { rasterizePage } from './pdfEngine.js';
import { bytesToDataUrl } from './util.js';
import { useStore } from '../state/store.js';

export async function printTab(tab, { dpi = 150 } = {}) {
  const s = useStore.getState();
  try {
    const html = await s.busy('Preparing print…', async (update) => {
      const pages = [];
      for (let i = 1; i <= tab.numPages; i++) {
        update(`Rendering page ${i} of ${tab.numPages}…`, i / tab.numPages);
        const r = await rasterizePage(tab.pdf, i, { dpi, mime: 'image/jpeg', quality: 0.92 });
        pages.push(`<div class="p" style="width:${r.pointsWidth}pt;height:${r.pointsHeight}pt"><img src="${bytesToDataUrl(r.bytes, 'image/jpeg')}"></div>`);
      }
      return `<!doctype html><html><head><meta charset="utf-8"><title>${tab.name}</title><style>@page{margin:0}html,body{margin:0;padding:0}.p{page-break-after:always;break-after:page;display:block;margin:0 auto}.p:last-child{page-break-after:auto}.p img{width:100%;height:100%;display:block}</style></head><body>${pages.join('')}</body></html>`;
    });
    const r = await window.pdfEditor.printHtml(html);
    if (r && r.success === false && r.reason && r.reason !== 'cancelled' && r.reason !== 'Print job canceled') s.toast(`Print failed: ${r.reason}`, { error: true });
  } catch (e) { s.toast(`Print failed: ${e.message}`, { error: true }); }
}
