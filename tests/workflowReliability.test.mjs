import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { create } from 'zustand';
import { limitHistory } from '../src/core/history.js';
import { LruCache } from '../src/core/cache.js';
import { checkpoint, abortable, runHelper } from '../src/core/tasks.js';
import { baseName, toU8 } from '../src/core/util.js';
import { TOOLS, launchTool } from '../src/tools/registry.js';
import { runRecipe, newStep } from '../src/core/recipes.js';

// Execute the real store with engine and Electron boundaries replaced. Node
// cannot import the browser-only pdf.js worker URL used by Vite.
const storeSource = (await fs.readFile(new URL('../src/state/store.js', import.meta.url), 'utf8'))
  .replace(/^import .*;\r?$/gm, '').replace(/\bexport /g, '');
const engineSource = (await fs.readFile(new URL('../src/core/pdfEngine.js', import.meta.url), 'utf8'))
  .replace(/^import .*;\r?$/gm, '').replace(/^export \{.*\};\r?$/gm, '').replace(/\bexport /g, '');

function engine(task) {
  return new Function('pdfjsLib', 'workerUrl', 'document', 'checkpoint', 'abortable', `${engineSource}\nreturn loadDocument;`)(
    { GlobalWorkerOptions: {}, getDocument: () => task }, 'worker.js', { baseURI: 'https://example.test/' }, checkpoint, abortable);
}

function setup(overrides = {}) {
  const calls = { prompts: [], removed: [], writes: [] };
  const api = {
    message: async (options) => { calls.prompts.push(options); return 1; },
    saveFile: async () => null,
    writeFile: async (path, bytes) => { calls.writes.push({ path, bytes }); },
    recentsAdd: async () => [], setTitle() {},
    ...overrides,
  };
  const deps = {
    create, useShallow: (selector) => selector,
    loadDocument: async () => ({ numPages: 2, destroy: async () => {} }),
    PasswordRequired: class extends Error {}, getOutline: async () => [], searchDocument: async () => [],
    writeAnnotations: async (bytes) => bytes, uid: () => crypto.randomUUID(), baseName, toU8,
    friendlyError: (error) => error.message, limitHistory, checkpoint,
    removeRecovery: async (id) => calls.removed.push(id), flushRecovery: async () => {},
    window: { pdfEditor: api }, localStorage: { getItem: () => null, setItem() {} },
    setTimeout: () => 0,
  };
  const store = new Function(...Object.keys(deps), `${storeSource}\nreturn useStore;`)(...Object.values(deps));
  const tab = (id, dirty = true) => ({ id, name: `${id}.pdf`, path: null, bytes: new Uint8Array([1, 2, 3]),
    dirty, annots: [], undo: [], redo: [], page: 1, docVersion: 1, numPages: 2, pdf: { destroy() {} } });
  return { store, api, calls, tab };
}

test('exit checks unsaved inactive tabs and preserves every tab on Cancel', async () => {
  const { store, api, calls, tab } = setup();
  let prompts = 0;
  api.message = async (options) => { calls.prompts.push(options); return ++prompts === 1 ? 1 : 2; };
  store.setState({ tabs: [tab('first'), tab('second'), tab('clean', false)], activeId: 'clean' });
  assert.equal(await store.getState().requestClose(), false);
  assert.equal(calls.prompts.length, 2);
  assert.match(calls.prompts[0].message, /first/);
  assert.match(calls.prompts[1].message, /second/);
  assert.equal(store.getState().tabs.length, 3);
  assert.equal(store.getState().ui.closing, false);
  assert.deepEqual(calls.removed, []);
});

test('cancelled Save As prevents exit and retains recovery copies', async () => {
  const { store, api, calls, tab } = setup();
  api.message = async () => 0;
  store.setState({ tabs: [tab('unsaved')], activeId: 'unsaved' });
  assert.equal(await store.getState().requestClose(), false);
  assert.deepEqual(calls.removed, []);
  assert.equal(store.getState().tabs[0].dirty, true);
});

test('successful exit removes current and restored recovery copies', async () => {
  const { store, calls, tab } = setup();
  store.setState({ tabs: [{ ...tab('restored'), recoveryId: 'old-copy' }, tab('other')], activeId: 'other' });
  assert.equal(await store.getState().requestClose(), true);
  assert.deepEqual(calls.removed, ['restored', 'old-copy', 'other']);
});

test('a failed save prevents exit without clearing the document dirty flag', async () => {
  const { store, api, tab } = setup();
  api.message = async () => 0;
  api.writeFile = async () => { throw new Error('Disk full'); };
  store.setState({ tabs: [{ ...tab('document'), path: 'document.pdf' }], activeId: 'document' });
  assert.equal(await store.getState().requestClose(), false);
  assert.equal(store.getState().tabs[0].dirty, true);
});

test('edits made during a save remain dirty and keep recovery', async () => {
  const { store, api, calls, tab } = setup();
  api.writeFile = async () => store.getState().patchTab('document', { bytes: new Uint8Array([4, 5, 6]) });
  store.setState({ tabs: [{ ...tab('document'), path: 'document.pdf' }], activeId: 'document' });
  assert.equal(await store.getState().saveTab('document'), true);
  assert.equal(store.getState().tabs[0].dirty, true);
  assert.deepEqual(calls.removed, []);
});

test('exit stays open if newer changes arrive during saving', async () => {
  const { store, api, tab } = setup();
  api.message = async () => 0;
  api.writeFile = async () => store.getState().patchTab('document', { bytes: new Uint8Array([4, 5, 6]) });
  store.setState({ tabs: [{ ...tab('document'), path: 'document.pdf' }], activeId: 'document' });
  assert.equal(await store.getState().requestClose(), false);
  assert.equal(store.getState().tabs[0].dirty, true);
});

test('redaction failure keeps selections; success stores them in undo', async () => {
  const { store, tab } = setup();
  const marks = [{ id: 'redact', type: 'redact', page: 1, rect: [0, 0, 10, 10] }];
  store.setState({ tabs: [{ ...tab('document'), annots: marks }], activeId: 'document' });
  const original = store.getState().tabs[0];
  await assert.rejects(store.getState().replaceBytes('document', async () => { throw new Error('Cannot redact'); }, { annots: [] }), /Cannot redact/);
  assert.equal(store.getState().tabs[0], original);
  await store.getState().replaceBytes('document', new Uint8Array([9, 8, 7]), { annots: [] });
  assert.deepEqual(store.getState().tabs[0].annots, []);
  assert.equal(store.getState().tabs[0].undo.at(-1).annots, marks);
});

test('cancelled processing never commits document bytes', async () => {
  const { store, tab } = setup();
  store.setState({ tabs: [tab('document')], activeId: 'document' });
  const original = store.getState().tabs[0];
  const work = store.getState().busy('Processing', async (update) => {
    await store.getState().replaceBytes('document', async () => {
      store.getState().ui.busy.cancel();
      return new Uint8Array([9, 8, 7]);
    }, { signal: update.signal });
  }, { cancellable: true });
  await assert.rejects(work, { name: 'AbortError' });
  assert.equal(store.getState().tabs[0], original);
  assert.equal(store.getState().ui.busy, null);
});

test('pdf.js 6 documents release their loading task when the app destroys them', async () => {
  const proxy = { numPages: 1 };
  let destroyed = 0;
  const load = engine({ promise: Promise.resolve(proxy), destroy: async () => { destroyed++; } });
  const pdf = await load(new Uint8Array([1, 2, 3]));
  assert.equal(pdf, proxy);
  await pdf.destroy();
  assert.equal(destroyed, 1);
});

test('failed document loading releases the worker before reporting the error', async () => {
  let destroyed = false;
  const load = engine({ promise: Promise.reject(new Error('Invalid PDF')), destroy: async () => { destroyed = true; } });
  await assert.rejects(load(new Uint8Array([1, 2, 3])), /Invalid PDF/);
  assert.equal(destroyed, true);
});

test('exit and tab close wait for active processing', async () => {
  const { store, tab } = setup();
  store.setState({ tabs: [tab('document')], activeId: 'document' });
  await store.getState().busy('Processing', async () => {
    assert.equal(await store.getState().requestClose(), false);
    assert.equal(await store.getState().closeTab('document'), false);
  });
  assert.equal(store.getState().tabs.length, 1);
});

test('one history budget covers tabs and both history stacks', () => {
  const old = { bytes: new Uint8Array(8), at: 1 };
  const recent = { bytes: new Uint8Array(8), at: 3 };
  const middle = { bytes: new Uint8Array(8), at: 2 };
  const tabs = [{ bytes: new Uint8Array(8), undo: [old, recent], redo: [] }, { bytes: new Uint8Array(8), undo: [], redo: [middle] }];
  const limited = limitHistory(tabs, 16);
  assert.deepEqual(limited[0].undo, [recent]);
  assert.deepEqual(limited[1].redo, [middle]);
  assert.equal(tabs[0].undo.length, 2, 'input histories are immutable');
});

test('history counts shared buffers once and favors newest entries on ties', () => {
  const bytes = new Uint8Array(8);
  const first = { bytes, at: 1 }, second = { bytes, at: 2 };
  assert.equal(limitHistory([{ bytes, undo: [first, second], redo: [] }], 0)[0].undo.length, 2);
  const sameTime = [{ bytes: new Uint8Array(8), at: 1 }, { bytes: new Uint8Array(8), at: 1 }];
  assert.deepEqual(limitHistory([{ bytes: new Uint8Array(8), undo: sameTime, redo: [] }], 8)[0].undo, [sameTime[1]]);
});

test('thumbnail cache evicts the least recently used entry', () => {
  const cache = new LruCache(2);
  cache.set('one', 1); cache.set('two', 2); cache.get('one'); cache.set('three', 3);
  assert.equal(cache.has('two'), false);
  assert.deepEqual([...cache.keys()], ['one', 'three']);
});

test('abortable engine work rejects promptly even if the engine promise hangs', async () => {
  const controller = new AbortController();
  let cancelled = false;
  const work = abortable(new Promise(() => {}), controller.signal, () => { cancelled = true; });
  controller.abort();
  await assert.rejects(work, { name: 'AbortError' });
  assert.equal(cancelled, true);
});

test('helper cancellation passes only an operation ID over IPC', async () => {
  const controller = new AbortController();
  let options, cancelled;
  const api = {
    runHelper: async (_name, _args, opts) => { options = opts; controller.abort(); return { stdout: '' }; },
    cancelHelper: async (id) => { cancelled = id; },
  };
  await assert.rejects(runHelper(api, 'qpdf', [], {}, controller.signal), { name: 'AbortError' });
  assert.equal(options.signal, undefined);
  assert.equal(cancelled, options.operationId);
});

test('recipes propagate cancellation to services and stop before subsequent steps', async () => {
  const controller = new AbortController();
  let signal;
  await assert.rejects(runRecipe(new Uint8Array([1, 2]), {
    name: 'Cancel me', steps: [newStep('compress'), newStep('stripMeta')],
  }, { signal: controller.signal, services: {
    compress: async (bytes, opts) => { signal = opts.signal; controller.abort(); return bytes; },
  } }), { name: 'AbortError' });
  assert.equal(signal, controller.signal);
});

test('recent tools are deduplicated and paywalled attempts do not count as use', () => {
  const calls = [];
  const store = { settings: { recentTools: ['merge', 'crop'] }, active: () => ({ pdf: {} }),
    saveSettings: (patch) => calls.push(patch), openSheet() {}, requirePro() {} };
  launchTool('merge', store);
  assert.deepEqual(calls[0].recentTools, ['merge', 'crop']);
  const paid = TOOLS.find((tool) => tool.pro);
  launchTool(paid.id, store);
  assert.equal(calls.length, 1);
});
