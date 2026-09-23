// Comparing two versions of a document as a whole: which pages were inserted,
// deleted, changed or left alone — and what changed on each.
//
// The side-by-side view compares page N with page N. That falls apart the
// moment one page is added near the front: every later page "differs". Here
// pages are aligned by content first, so an insertion shows as one insertion.
import { diffWords } from 'diff';

const words = (text) => String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

/** Similarity of two pages' text, 0…1, on word counts (so repeats matter). */
export function pageSimilarity(a, b) {
  const wa = words(a), wb = words(b);
  if (!wa.length && !wb.length) return 1;
  if (!wa.length || !wb.length) return 0;
  const count = (list) => list.reduce((m, w) => m.set(w, (m.get(w) || 0) + 1), new Map());
  const ca = count(wa), cb = count(wb);
  let shared = 0;
  for (const [w, n] of ca) shared += Math.min(n, cb.get(w) || 0);
  return (2 * shared) / (wa.length + wb.length);
}

/**
 * Align the pages of two documents.
 *
 * Weighted longest-common-subsequence: two pages may be paired only when they
 * are similar enough to plausibly be the same page edited; everything else is
 * an insertion or a deletion. Returns ops in reading order:
 *   { type: 'same'|'changed'|'deleted'|'inserted', a (1-based|null), b, similarity }
 */
export function alignPages(textsA, textsB, { threshold = 0.45 } = {}) {
  const n = textsA.length, m = textsB.length;
  const sim = Array.from({ length: n }, (_, i) => Array.from({ length: m }, (_, j) => pageSimilarity(textsA[i], textsB[j])));
  const dp = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const s = sim[i - 1][j - 1];
      dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1], s >= threshold ? dp[i - 1][j - 1] + s : -Infinity);
    }
  }
  const ops = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0) {
      const s = sim[i - 1][j - 1];
      if (s >= threshold && Math.abs(dp[i][j] - (dp[i - 1][j - 1] + s)) < 1e-9) {
        ops.push({ type: s >= 0.9999 ? 'same' : 'changed', a: i, b: j, similarity: s });
        i--; j--; continue;
      }
    }
    if (i > 0 && (j === 0 || dp[i - 1][j] >= dp[i][j - 1])) { ops.push({ type: 'deleted', a: i, b: null, similarity: 0 }); i--; }
    else { ops.push({ type: 'inserted', a: null, b: j, similarity: 0 }); j--; }
  }
  return ops.reverse();
}

/** Align, then diff each changed pair. textsX is an array of page strings. */
export function compareDocuments(textsA, textsB, options) {
  const ops = alignPages(textsA, textsB, options).map((op) => {
    if (op.type !== 'changed') return op;
    const parts = diffWords(textsA[op.a - 1] || '', textsB[op.b - 1] || '');
    const added = parts.filter((p) => p.added).reduce((n, p) => n + words(p.value).length, 0);
    const removed = parts.filter((p) => p.removed).reduce((n, p) => n + words(p.value).length, 0);
    // text can differ only in spacing; with no word-level change it is the same page
    if (!added && !removed) return { ...op, type: 'same' };
    return { ...op, parts, added, removed };
  });
  const summary = {
    same: ops.filter((o) => o.type === 'same').length,
    changed: ops.filter((o) => o.type === 'changed').length,
    inserted: ops.filter((o) => o.type === 'inserted').length,
    deleted: ops.filter((o) => o.type === 'deleted').length,
    wordsAdded: ops.reduce((n, o) => n + (o.added || 0), 0),
    wordsRemoved: ops.reduce((n, o) => n + (o.removed || 0), 0),
  };
  summary.identical = summary.changed === 0 && summary.inserted === 0 && summary.deleted === 0;
  return { ops, summary, pagesA: textsA.length, pagesB: textsB.length };
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A self-contained HTML report, for saving or printing to PDF. */
export function reportHtml(result, { nameA = 'Original', nameB = 'Revised', when = new Date() } = {}) {
  const s = result.summary;
  const label = { same: 'Unchanged', changed: 'Changed', inserted: 'Inserted', deleted: 'Deleted' };
  const rows = result.ops.filter((o) => o.type !== 'same').map((o) => {
    const where = o.type === 'inserted' ? `— → p${o.b}` : o.type === 'deleted' ? `p${o.a} → —` : `p${o.a} → p${o.b}`;
    const body = o.type === 'changed'
      ? `<div class="diff">${o.parts.map((p) => (p.added ? `<ins>${esc(p.value)}</ins>` : p.removed ? `<del>${esc(p.value)}</del>` : `<span>${esc(p.value)}</span>`)).join('')}</div>`
      : '';
    const counts = o.type === 'changed' ? ` <small>+${o.added} / −${o.removed} words</small>` : '';
    return `<section class="${o.type}"><h3><span class="tag">${label[o.type]}</span> ${where}${counts}</h3>${body}</section>`;
  }).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Comparison: ${esc(nameA)} vs ${esc(nameB)}</title>
<style>
 body{font:13px/1.5 -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:#1f2328;margin:32px;max-width:900px}
 h1{font-size:20px;margin:0 0 4px} .meta{color:#666;margin-bottom:18px}
 .cards{display:flex;gap:10px;margin:16px 0 24px;flex-wrap:wrap}
 .card{border:1px solid #ddd;border-radius:8px;padding:10px 14px;min-width:110px}
 .card b{display:block;font-size:20px}
 section{border:1px solid #e3e3e3;border-radius:8px;padding:10px 14px;margin-bottom:10px;page-break-inside:avoid}
 h3{font-size:13px;margin:0 0 6px} small{color:#666;font-weight:normal}
 .tag{display:inline-block;font-size:10px;text-transform:uppercase;letter-spacing:.5px;padding:1px 6px;border-radius:4px;margin-right:6px}
 .changed .tag{background:#fef3c7;color:#92400e} .inserted .tag{background:#dcfce7;color:#166534} .deleted .tag{background:#fee2e2;color:#991b1b}
 .diff{white-space:pre-wrap;font-size:12px;color:#444} ins{background:#dcfce7;text-decoration:none} del{background:#fee2e2}
</style></head><body>
<h1>Document comparison</h1>
<div class="meta">${esc(nameA)} (${result.pagesA} pages) compared with ${esc(nameB)} (${result.pagesB} pages) · ${esc(when.toLocaleString())}</div>
<div class="cards">
 <div class="card"><b>${s.changed}</b>pages changed</div>
 <div class="card"><b>${s.inserted}</b>pages inserted</div>
 <div class="card"><b>${s.deleted}</b>pages deleted</div>
 <div class="card"><b>+${s.wordsAdded} / −${s.wordsRemoved}</b>words</div>
</div>
${s.identical ? '<p>The text of the two documents is identical.</p>' : rows}
<p class="meta">Compared by text content. Changes to images, layout or formatting that leave the text the same are not detected.</p>
</body></html>`;
}
