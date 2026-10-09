// What to do when Windows Explorer hands files over ("Combine with SKPdfEditor",
// "Convert to PDF with SKPdfEditor"). The main process gathers the files of one
// selection into a single action before it arrives here.
import { useStore } from './store.js';

const IMAGE = /\.(jpe?g|png|bmp|gif|tiff?|webp)$/i;

export function handleShellAction({ action, paths = [] }) {
  const s = useStore.getState();
  if (!paths.length) return;
  if (action === 'combine') {
    if (paths.length === 1) { s.openPath(paths[0]); return; }
    s.openSheet('merge', { initialFiles: paths });
  } else if (action === 'convert') {
    const images = paths.filter((p) => IMAGE.test(p));
    if (images.length === paths.length) s.openSheet('imagesToPdf', { initialFiles: images });
    else s.openSheet('convert', { initialFiles: paths.filter((p) => !IMAGE.test(p)) });
  }
}
