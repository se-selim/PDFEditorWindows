# SKPdfEditor for Windows — build plan

Goal: a complete Windows desktop PDF editor with feature parity to the macOS
`PDFEditorApp` (SwiftUI/PDFKit), built so it can be developed and smoke-tested on
macOS and shipped as a Windows NSIS installer.

## Stack

| Layer | Choice | Why |
|---|---|---|
| Shell | Electron 38 | Native Windows dialogs, menus, printing, DPAPI key storage |
| UI | React 19 + Vite 7 + zustand | Fast iteration, one bundle |
| Rendering | pdf.js 5 | Chromium-grade rendering, text layer, forms, OCG layers |
| Editing | pdf-lib | Pure JS page ops, annotations, forms, attachments, outlines |
| Optimise / security | qpdf (bundled `helpers/qpdf`) | Same engine as macOS build: compress, linearize, repair, AES-256 |
| Office conversion | LibreOffice headless (`soffice.exe`) | Same as macOS build |
| OCR | tesseract.js (bundled `eng`) | Cross-platform replacement for Apple Vision |
| Webpage / HTML → PDF | Electron `printToPDF` | Replacement for WKWebView |
| Camera | `getUserMedia` | Replacement for AVFoundation |
| AI | Same 11 providers / 3 wire formats, called from the main process | Avoids CORS; keys in `safeStorage` (DPAPI) |
| Licensing | Same `PDFED1.` Ed25519 format & public key | One licence works on Mac and Windows |

## Layout

```
electron/            main process (window, menu, IPC)
  ipc/files.cjs      dialogs, fs, temp, shell, clipboard
  ipc/helpers.cjs    qpdf / soffice discovery + runner
  ipc/render.cjs     HTML/URL → PDF, printing
  ipc/ai.cjs         AI HTTP client
  ipc/secrets.cjs    encrypted API-key store
  ipc/license.cjs    licence verify, trial state, entitlement
src/
  core/              pdf engine (pdf.js), ops (pdf-lib), annotations, images, text export…
  state/             zustand store + actions
  components/        shell: title bar, tabs, ribbon, sidebar, viewer, status bar
  sheets/            one modal per tool (34 tools)
  tools/registry.js  All Tools launcher registry
scripts/             license-tool.mjs, fetch-helpers (qpdf + LibreOffice), copy-assets
```

## Milestones

1. Foundation: Electron shell, custom protocol, preload API, menu, settings.
2. Viewer: tabs, continuous/single/two-up, zoom, thumbnails, search, outline,
   bookmarks, night mode, reading mode, history.
3. Annotations: highlight/underline/strike, ink, shapes, text, notes, stamps,
   signature, image, redaction; undo/redo; save with appearance streams.
4. Page management: rotate, delete, insert, duplicate, reorder, crop, merge,
   split, extract, N-up/resize/halve, overlay, header/footer/watermark.
5. Tools: compress, linearize, repair, encrypt/unlock, OCR, compare, metadata,
   bookmarks editor, forms, flatten, attachments, layers, extract images.
6. Convert: Office ↔ PDF, images ↔ PDF, image conversion, webpage, markdown,
   PDF → images/Word/RTF/HTML/MD/TXT/DOCX.
7. Create: invoice + ZUGFeRD, camera scan, QR, password generator, blank page.
8. AI assistant + AI tools + settings; licensing, trial, paywall.
9. Packaging: NSIS installer, helper bundling scripts, README.
