// Recipes: a saved sequence of steps run on one document or a batch of files —
// "OCR, flatten, Bates-number, convert to PDF/A" as one action.
//
// Every step is bytes → bytes. Steps that need the app itself (OCR, qpdf,
// bundled fonts) receive it through `ctx.services`, so the engine runs, and is
// tested, without a window. State that must carry from one file to the next in
// a batch — the next Bates number — lives in `ctx.state`.
import * as ops from './pdfOps.js';
import { addBates } from './bates.js';
import { convertToPdfA } from './pdfa.js';
import { flattenAnnotations } from './annotWriter.js';
import { checkpoint } from './tasks.js';

const text = (key, label, def = '', extra = {}) => ({ key, label, type: 'text', default: def, ...extra });
const select = (key, label, options, def) => ({ key, label, type: 'select', options, default: def ?? options[0][0] });
const number = (key, label, def, extra = {}) => ({ key, label, type: 'number', default: def, ...extra });
const check = (key, label, def = true) => ({ key, label, type: 'checkbox', default: def });

/** Tokens usable in text parameters. */
export function fillTokens(value, ctx) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return String(value ?? '')
    .replace(/\{filename\}/g, (ctx.fileName || 'document').replace(/\.pdf$/i, ''))
    .replace(/\{date\}/g, `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`);
}

/**
 * The step catalogue. `changesContent` marks steps that alter what is on the
 * page — those must run before PDF/A conversion. `final` steps must come last.
 */
export const STEPS = {
  ocr: {
    label: 'Make searchable (OCR)', icon: 'ScanText', changesContent: true,
    params: [select('lang', 'Language', [['eng', 'English'], ['deu', 'German'], ['fra', 'French'], ['spa', 'Spanish'], ['ita', 'Italian'], ['por', 'Portuguese'], ['nld', 'Dutch']]), check('skipText', 'Skip pages that already have text')],
    async run(bytes, p, ctx) {
      if (!ctx.services?.ocr) throw new Error('OCR is not available here.');
      const r = await ctx.services.ocr(bytes, { lang: p.lang, skipText: p.skipText, onProgress: ctx.onProgress, signal: ctx.signal });
      if (r.pages === 0) ctx.note('OCR: every page already had text.');
      else ctx.note(`OCR: added searchable text to ${r.pages} page${r.pages === 1 ? '' : 's'}.`);
      return r.bytes;
    },
  },
  rotate: {
    label: 'Rotate pages', icon: 'RotateCw', changesContent: true,
    params: [select('angle', 'Angle', [['90', '90° clockwise'], ['180', '180°'], ['270', '90° counter-clockwise']])],
    async run(bytes, p) {
      const n = await ops.pageCount(bytes);
      return ops.rotatePages(bytes, [...Array(n).keys()], Number(p.angle));
    },
  },
  flatten: {
    label: 'Flatten forms and comments', icon: 'Layers', changesContent: true,
    params: [check('forms', 'Form fields'), check('annotations', 'Comments and markup')],
    async run(bytes, p, ctx) {
      let out = bytes;
      if (p.annotations) { const r = await flattenAnnotations(out); out = r.bytes; if (r.count) ctx.note(`Flattened ${r.count} comment${r.count === 1 ? '' : 's'}.`); }
      if (p.forms) out = await ops.flattenForms(out);
      return out;
    },
  },
  watermark: {
    label: 'Add watermark', icon: 'Droplet', changesContent: true,
    params: [text('text', 'Text', 'CONFIDENTIAL'), number('opacity', 'Opacity (%)', 20, { min: 5, max: 100 })],
    run: (bytes, p, ctx) => ops.addWatermark(bytes, { text: fillTokens(p.text, ctx), opacity: Number(p.opacity) / 100 }),
  },
  pageNumbers: {
    label: 'Add page numbers', icon: 'Hash', changesContent: true,
    params: [text('template', 'Text', 'Page {page} of {total}', { hint: '{page}, {total}, {filename}, {date}' }), select('where', 'Position', [['footer', 'Bottom'], ['header', 'Top']]), select('align', 'Alignment', [['center', 'Centre'], ['right', 'Right'], ['left', 'Left']])],
    run: (bytes, p, ctx) => {
      const template = fillTokens(p.template, ctx);
      return ops.addHeaderFooter(bytes, p.where === 'header' ? { header: template, headerAlign: p.align } : { footer: template, footerAlign: p.align });
    },
  },
  bates: {
    label: 'Bates numbering', icon: 'Hash', changesContent: true,
    params: [text('prefix', 'Prefix', 'ABC'), number('start', 'Start at', 1, { min: 0 }), number('digits', 'Digits', 6, { min: 1, max: 12 }), select('position', 'Position', [['bottom-right', 'Bottom right'], ['bottom-left', 'Bottom left'], ['bottom-center', 'Bottom centre']])],
    async run(bytes, p, ctx) {
      // numbering continues across the files of a batch
      const start = ctx.state.batesNext ?? Number(p.start);
      const r = await addBates(bytes, { prefix: fillTokens(p.prefix, ctx), start, digits: Number(p.digits), position: p.position });
      ctx.state.batesNext = r.nextNumber;
      ctx.note(`Bates ${r.firstLabel} … ${r.count} page${r.count === 1 ? '' : 's'}.`);
      return r.bytes;
    },
  },
  metadata: {
    label: 'Set document properties', icon: 'Info', changesContent: false,
    params: [text('title', 'Title', '{filename}'), text('author', 'Author', ''), text('subject', 'Subject', '')],
    run: (bytes, p, ctx) => ops.setMetadata(bytes, {
      title: fillTokens(p.title, ctx) || undefined, author: fillTokens(p.author, ctx) || undefined, subject: fillTokens(p.subject, ctx) || undefined,
    }),
  },
  stripMeta: {
    label: 'Remove hidden metadata', icon: 'Eraser', changesContent: false,
    params: [],
    run: (bytes) => ops.stripMetadata(bytes),
  },
  pdfa: {
    label: 'Convert to PDF/A', icon: 'Archive', changesContent: false, archival: true,
    params: [select('part', 'Standard', [['2', 'PDF/A-2b (recommended)'], ['3', 'PDF/A-3b (keeps attachments)']])],
    async run(bytes, p, ctx) {
      const r = await convertToPdfA(bytes, { part: Number(p.part), fallbackTitle: ctx.fileName?.replace(/\.pdf$/i, ''), loadFont: ctx.services?.loadFont });
      if (r.blockers.length) ctx.warn(`Not PDF/A conforming: ${r.blockers.map((b) => b.title || b.id).join('; ')}.`);
      else ctx.note(`Converted to PDF/A-${p.part}b.`);
      return r.bytes;
    },
  },
  compress: {
    label: 'Compress (lossless)', icon: 'FileArchive', changesContent: false, needs: 'qpdf',
    params: [],
    async run(bytes, _p, ctx) {
      if (!ctx.services?.compress) throw new Error('qpdf is not available, so the file cannot be compressed.');
      const out = await ctx.services.compress(bytes, { signal: ctx.signal });
      if (out.length < bytes.length) ctx.note(`Compressed ${Math.round((1 - out.length / bytes.length) * 100)}%.`);
      return out.length < bytes.length ? out : bytes;
    },
  },
  linearize: {
    label: 'Optimize for web', icon: 'Zap', changesContent: false, needs: 'qpdf', final: true,
    params: [],
    async run(bytes, _p, ctx) {
      if (!ctx.services?.linearize) throw new Error('qpdf is not available, so the file cannot be web-optimized.');
      return ctx.services.linearize(bytes, { signal: ctx.signal });
    },
  },
};

/** A step with its parameters filled from defaults. */
export function newStep(type) {
  const def = STEPS[type];
  if (!def) throw new Error(`Unknown step ${type}`);
  return { type, params: Object.fromEntries(def.params.map((x) => [x.key, x.default])) };
}

/**
 * Problems with a recipe before it runs.
 * Returns { errors: [], warnings: [] } — errors stop it from running.
 */
export function validateRecipe(recipe) {
  const errors = [], warnings = [];
  const steps = recipe?.steps || [];
  if (!String(recipe?.name || '').trim()) errors.push('Give the recipe a name.');
  if (!steps.length) errors.push('Add at least one step.');
  steps.forEach((s, i) => {
    const def = STEPS[s.type];
    if (!def) { errors.push(`Step ${i + 1} is not a known step.`); return; }
    if (def.final && i !== steps.length - 1) errors.push(`“${def.label}” must be the last step — any change after it undoes the optimization.`);
    if (def.archival && steps.slice(i + 1).some((t) => STEPS[t.type]?.changesContent)) {
      errors.push(`“${def.label}” must come after every step that changes the pages, or the result will not conform.`);
    }
  });
  const count = (t) => steps.filter((s) => s.type === t).length;
  for (const t of ['bates', 'pdfa', 'ocr', 'linearize']) if (count(t) > 1) warnings.push(`“${STEPS[t].label}” appears ${count(t)} times.`);
  if (count('bates') && count('pageNumbers')) warnings.push('Bates numbers and page numbers are both added — check they do not overlap.');
  return { errors, warnings };
}

/**
 * Run a recipe on one document.
 * ctx: { fileName, state (shared across a batch), services, onStep(i, label), onProgress }
 * Returns { bytes, notes: [], warnings: [] }. Throws with the failing step named.
 */
export async function runRecipe(bytes, recipe, ctx = {}) {
  checkpoint(ctx.signal);
  const { errors } = validateRecipe(recipe);
  if (errors.length) throw new Error(errors[0]);
  const notes = [], warnings = [];
  const run = { ...ctx, state: ctx.state || {}, note: (m) => notes.push(m), warn: (m) => warnings.push(m) };
  let out = bytes;
  for (let i = 0; i < recipe.steps.length; i++) {
    checkpoint(ctx.signal);
    const s = recipe.steps[i];
    const def = STEPS[s.type];
    ctx.onStep?.(i, def.label);
    const params = { ...newStep(s.type).params, ...s.params };
    try {
      out = await def.run(out, params, run);
      checkpoint(ctx.signal);
    } catch (e) {
      checkpoint(ctx.signal);
      throw new Error(`${def.label}: ${e.message}`);
    }
  }
  return { bytes: out, notes, warnings };
}

/** Where a processed file goes: same name plus the recipe's suffix. */
export function outputName(fileName, recipe) {
  const base = String(fileName || 'document.pdf').replace(/\.pdf$/i, '');
  const suffix = recipe.suffix ?? `-${String(recipe.name || 'processed').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
  return `${base}${suffix}.pdf`;
}

const stepsOf = (...list) => list.map(([type, params]) => ({ type, params: { ...newStep(type).params, ...(params || {}) } }));

/** Starting points people can use as-is or copy and adjust. */
export const BUILT_IN_RECIPES = [
  {
    id: 'builtin-legal', builtIn: true, name: 'Legal production', suffix: '-production',
    description: 'Make searchable, flatten, Bates-number across all files, and archive as PDF/A.',
    steps: stepsOf(['ocr'], ['flatten'], ['bates', { prefix: 'PROD' }], ['pdfa']),
  },
  {
    id: 'builtin-archive', builtIn: true, name: 'Archive', suffix: '-archive',
    description: 'Make searchable, convert to PDF/A-2b, then compress.',
    steps: stepsOf(['ocr'], ['metadata'], ['pdfa'], ['compress']),
  },
  {
    id: 'builtin-web', builtIn: true, name: 'Publish to web', suffix: '-web',
    description: 'Remove hidden metadata, compress, and optimize for fast web viewing.',
    steps: stepsOf(['stripMeta'], ['compress'], ['linearize']),
  },
  {
    id: 'builtin-draft', builtIn: true, name: 'Confidential draft', suffix: '-draft',
    description: 'Watermark every page and number the pages.',
    steps: stepsOf(['watermark'], ['pageNumbers']),
  },
];
