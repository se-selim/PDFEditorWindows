# SKPdfEditor for Windows

A **full-featured, local-first Windows PDF editor** — the Windows edition of the macOS
[PDFEditorApp](../PDFEditorApp), with the same tool set, the same free/Pro split and the
same offline licence keys (one key unlocks both platforms).

> **No subscriptions. No account. Everything runs on your PC.**
> The only features that touch the network are the optional AI tools, which stay off
> until you supply your own API key — or run fully offline against a local Ollama model.

![Windows](https://img.shields.io/badge/Windows-10%2F11-blue?logo=windows)
![Electron](https://img.shields.io/badge/Electron-38-47848f?logo=electron)
![License](https://img.shields.io/badge/license-Proprietary-lightgrey)

---

## Features

### Reading & Navigation
- Multi-tab documents, drag-and-drop or double-click `.pdf` files (file association)
- Continuous, single-page, two-up and two-up continuous display modes
- Zoom 10–800 %, fit page, fit width, Ctrl+wheel zoom
- Back/forward page history, page bookmarks (remembered per file), Go to page
- Reading mode (distraction-free, floating toolbar) · Night mode · Light / Dark / Auto theme
- Sidebar: thumbnails (drag to reorder, right-click menu), outline, bookmarks, search,
  annotations, attachments, layers (optional content groups)
- Search tools with Ctrl+K; pin favorites, revisit recently used tools, and see OCR or
  compression suggestions for the current document. Arrow keys navigate tool cards.
- Closing the window checks every tab for unsaved changes. Encrypted local recovery
  copies preserve unsaved edits and redaction selections after a crash; restored
  documents open as separate unsaved copies. Configure recovery in Preferences.

### Annotations & Editing
- Highlight, underline, strikethrough (drag over text)
- Freehand ink, rectangle, circle, line, arrow — colour, opacity, width
- Text boxes with font size and colour, sticky notes
- Stamps (14 presets + custom text, rotation) · Signature (draw / type / upload / saved)
- Insert image (file or clipboard), QR code placement
- Move, resize and edit any unsaved annotation; delete existing ones from the panel
- 50-step undo/redo; annotations are written as real PDF annotations with appearance
  streams, so they show in Acrobat, Edge, Preview and every other reader

### Page Management
Merge · split · extract · delete · insert blank · duplicate · reorder (drag) · rotate
(page / all) · crop (visual editor) · page layout (N-up 2/4/6/8/9/16, resize to A4 /
Letter / Legal / A3 / A5 / Tabloid, halve spreads) · PDF overlay (letterhead / stamp,
opacity, alignment, under or over)

### Security
- AES-256 / AES-128 encryption with open + owner passwords and permissions (qpdf)
- Open password-protected PDFs, save an unlocked copy
- Redaction: mark areas, then remove supported content while preserving searchable
  text and vectors; complex affected pages fall back to rasterization
- Flatten annotations and forms into page content · Strip metadata

### Conversion
| Direction | Formats |
|---|---|
| **→ PDF** | Word, Excel, PowerPoint, ODF, RTF, TXT, HTML, EPUB, Markdown, SVG, images (LibreOffice) |
| **PDF →** | Word (.docx), ODT, RTF, HTML, TXT, EPUB, PowerPoint (LibreOffice) |
| **PDF → text formats** | Markdown, RTF, HTML, TXT, DOCX — built in, no LibreOffice needed |
| **PDF → images** | PNG, JPEG, WEBP, TIFF at 72–600 dpi |
| **Images → PDF** | JPG, PNG, HEIC, TIFF, WEBP, SVG, GIF, BMP, AVIF |
| **Image conversion** | any of the above → JPG / PNG / WEBP / TIFF (batch, resize) |
| **Webpage → PDF** | any URL, rendered by Chromium |
| **Markdown → PDF** | live split-pane editor |

### Tools
Compress (4 presets, lossless + raster passes, smaller result wins) · Web-optimize
(linearize) · Repair · OCR (tesseract, English bundled, 16 more languages on demand,
adds a searchable text layer) · Compare (side-by-side, synced scroll, word-level diff) ·
Header / footer with `{page}` `{total}` `{date}` · Watermark · Metadata editor ·
Bookmark / outline editor · Form filling (text, checkbox, radio, dropdown, list) ·
Annotation summary (Markdown / CSV / HTML) · Extract embedded images · Attachments ·
Batch (rotate, watermark, merge, split, PNG export, compress, linearize, strip
metadata, page numbers) · Print · Document properties

OCR, compression, conversion, batch processing and redaction show cancellable progress.
Cancellation preserves the open document; completed batch outputs remain in the output
folder. Conversion uses temporary staging before publishing each completed file.

### Create
Invoice generator with **Factur-X / ZUGFeRD** e-invoice XML (embedded as an associated
file with PDF/A-3 XMP, no external tool required) · Scan with camera (document
enhancement, multi-page) · QR code · Password generator · Blank pages

### AI Assistant & AI Tools (bring your own key)
Anthropic, OpenAI, Google Gemini, xAI, DeepSeek, Z.ai / bigmodel.cn GLM, Mistral, Groq,
**Ollama (local)** and any custom OpenAI-compatible endpoint. Multi-turn chat about the
document (page / selection / whole document scope) and one-shot tasks: summarise, key
points, action items, translate, proofread, explain, extract tables to CSV, generate
metadata (written into the PDF), generate bookmarks (added as outline), suggest filename.
Keys are stored encrypted with Windows DPAPI (`safeStorage`) and sent only to the
provider they belong to.

---

## Free vs Pro

Identical to the macOS app: reading, annotating, signing, forms, merge/split/reorder/
crop/rotate, images ↔ PDF, webpage and Markdown are **free forever**. Office conversion,
OCR, encryption, AI, batch, compress, repair, compare, invoices, page layout, overlay and
header/footer are **Pro** — a one-time purchase with a 7-day trial that starts the first
time you use a Pro tool.

Licence keys are `PDFED1.` Ed25519 signatures verified offline against a public key
embedded in the app. The same key works on Windows and macOS.

---

## Development (works on Windows and macOS)

Requires Node.js 20+.

```bash
npm install
npm run dev          # Vite dev server + Electron with hot reload
npm run build        # production renderer bundle → dist/
npm start            # run the built bundle
npm test             # unit tests (licensing, AI endpoints, text export, invoices, registry)
npm run smoke        # headless end-to-end run: opens PDFs, exercises every engine, writes screenshots
```

`npm run smoke` drives the real application without a person at the keyboard: it opens
sample PDFs, writes and flattens annotations, runs every page operation, qpdf, OCR,
compression, conversion and the invoice generator, opens all 44 tool dialogs to prove
none of them crash, and writes screenshots plus `report.json` to
`%TEMP%\pdfeditor-smoke` (override with `PDFEDITOR_SMOKE_DIR`).

All packages sit in `devDependencies` on purpose: the renderer is bundled by Vite and
the main process uses only Electron and Node built-ins, so nothing from `node_modules`
ships. That keeps the installer's app archive at ~34 MB instead of ~200 MB.

Optional engines for development:

| Engine | Windows | macOS |
|---|---|---|
| qpdf (compress, linearize, repair, encrypt) | `winget install qpdf.qpdf` or `scripts\fetch-helpers.ps1` | `brew install qpdf` |
| LibreOffice (Office ↔ PDF) | libreoffice.org or `scripts\fetch-helpers.ps1` | `brew install --cask libreoffice` |

The app discovers both automatically (bundled copy → standard install paths → PATH) and
shows an install hint in any tool that needs one.

## Building the Windows installer

For the Microsoft Store edition, follow [the Store release guide](docs/MICROSOFT-STORE.md).
`npm run dist:store` produces an AppX package with your Partner Center identity;
`npm run dist:store:test` creates a clearly marked packaging test build.

```powershell
# 1. Stage the engines to bundle (qpdf ~5 MB, LibreOffice ~350 MB; -SkipLibreOffice for a small installer)
.\scripts\fetch-helpers.ps1

# 2. Generate the production licence key pair once and paste the public key into
#    electron/ipc/license.cjs (PUBLIC_KEY_BASE64) — also into the macOS License.swift
npm run license:genkey

# 3. Build the NSIS installer → release\PDF-Editor-Setup-<version>.exe
npm run dist:win
```

`dist:win` refuses to build while the development licence key is embedded; use
`npm run dist:win:unsigned` for a throw-away test installer. Code-signing: set
`CSC_LINK` / `CSC_KEY_PASSWORD` for electron-builder, or sign `release\*.exe` with
`signtool` afterwards.

Other build targets:

| Command | Output |
|---|---|
| `npm run dist:win` | NSIS installer (`release\PDF-Editor-Setup-<version>.exe`) plus a zip |
| `npm run dist:win:zip` | portable zip only — no NSIS toolchain needed |
| `npm run pack:win` | unpacked app in `release\win-unpacked` for quick testing |

> **Building on an Apple Silicon Mac:** packaging works, but the NSIS step shells out to
> an x86-64 `makensis`, so it needs Rosetta (`softwareupdate --install-rosetta`).
> Without it, use `npm run pack:win` or `npm run dist:win:zip`, or build the installer on
> Windows.

### Fulfilling orders

```bash
export PDFEDITOR_LICENSE_PRIVATE_KEY='…'   # from license:genkey, kept in a password manager
npm run license:fulfil -- --email buyer@example.com --order LS-4471 [--seats 2] [--major 1]
npm run license:verify -- --pub <public key> --key PDFED1.…
```

Debug the purchase flow without waiting 7 days:
`PDFEDITOR_DEBUG_ENTITLEMENT=free|trial|expired|pro npm start`.

## Project structure

The independent marketing website and Stripe/PayPal checkout service are in
[`website/`](website/README.md). See its README for local preview, payment-provider
setup, license delivery, and deployment. Its dependencies and build are separate
from the desktop app.

```
electron/            main process
  main.cjs           window, app:// protocol, single-instance, file associations
  menu.cjs           application menu + accelerators
  preload.cjs        contextBridge API (window.pdfEditor)
  ipc/               files, helpers (qpdf/soffice), render (HTML/URL→PDF, print), ai, secrets, license, store
src/
  core/              pdfEngine (pdf.js), pdfOps (pdf-lib), annotWriter, images, textExport, qpdf, compress, ocr, ai, invoice
  state/             zustand store, menu/keyboard dispatch
  components/        title bar, ribbon, sidebar, viewer, compare, status bar, welcome, all tools
  sheets/            one modal per tool (43)
  tools/registry.js  All Tools launcher
scripts/             license-tool.mjs, check-release.mjs, fetch-helpers.ps1/.sh, copy-assets.mjs
public/tessdata      bundled English OCR data
```

## Third-party software

| Library | Licence | Used for |
|---|---|---|
| pdf.js | Apache-2.0 | Rendering, text, forms, layers |
| pdf-lib | MIT | Page operations, annotations, forms, outlines, attachments |
| tesseract.js | Apache-2.0 | OCR |
| qpdf | Apache-2.0 | Compression, linearization, repair, encryption (separate process) |
| LibreOffice | MPL-2.0 | Office ↔ PDF (separate process, unmodified) |
| Electron, React, zustand, lucide-react, marked, diff, docx, qrcode, utif, heic-convert, pako | MIT / Apache-2.0 | |

Ghostscript and MuPDF are intentionally not used (AGPL). Full notices are installed as
`THIRD-PARTY-LICENSES.txt` next to the application.

## License

Proprietary — © SK Systems LLC. All rights reserved.
