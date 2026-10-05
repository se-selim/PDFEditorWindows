import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { startRecovery, flushRecovery, removeRecovery, restoreRecovery } from '../src/state/recovery.js';

const require = createRequire(import.meta.url);
const source = await fs.readFile(new URL('../electron/ipc/recovery.cjs', import.meta.url), 'utf8');
const module = { exports: {} };
vm.runInNewContext(source, { module, Buffer, require: (id) => id === 'electron' ? {} : require(id) });
const { createRecovery } = module.exports;

function storage() {
  const key = crypto.randomBytes(32);
  return {
    isEncryptionAvailable: () => true,
    encryptString: (text) => {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const bytes = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), bytes]);
    },
    decryptString: (bytes) => {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
    },
  };
}

async function directory(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pdfeditor-recovery-test-'));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    await fs.rm(root, { recursive: true, force: true });
  });
  return root;
}

test('encrypted recovery round-trips bytes, pending marks, and password', async (t) => {
  const root = await directory(t);
  const recovery = createRecovery(root, storage());
  const snapshot = { name: 'Private document.pdf', bytes: Buffer.from('confidential content'), password: 'secret password',
    annots: [{ type: 'redact', page: 1, rect: [1, 2, 3, 4] }] };
  await recovery.write('document', snapshot);
  const raw = await fs.readFile(path.join(root, 'document.recovery'));
  for (const text of [snapshot.name, 'confidential content', snapshot.password]) assert.equal(raw.includes(Buffer.from(text)), false);
  const restored = await recovery.read('document');
  assert.deepEqual(restored.bytes, snapshot.bytes);
  assert.equal(JSON.stringify(restored.annots), JSON.stringify(snapshot.annots));
  assert.equal(restored.password, snapshot.password);
  assert.ok(restored.savedAt > 0);
  const list = await recovery.list();
  assert.equal(list[0].name, snapshot.name);
  assert.equal(list[0].bytes, undefined);
  assert.equal(list[0].password, undefined);
});

test('recovery refuses plaintext fallback and preserves a previous copy on failure', async (t) => {
  const root = await directory(t);
  const secure = storage();
  const recovery = createRecovery(root, secure);
  await recovery.write('document', { name: 'Before.pdf', bytes: Buffer.from('original') });
  secure.isEncryptionAvailable = () => false;
  await assert.rejects(recovery.write('document', { name: 'After.pdf', bytes: Buffer.from('changed') }), /encryption is unavailable/);
  assert.equal((await recovery.read('document')).name, 'Before.pdf');
  assert.deepEqual(await fs.readdir(root), ['document.recovery']);
});

test('recovery IDs cannot escape the recovery directory', async (t) => {
  const recovery = createRecovery(await directory(t), storage());
  for (const id of ['../original', '..\\original', '/original', 'C:\\original', '']) {
    await assert.rejects(recovery.write(id, { bytes: Buffer.from('data') }), /Invalid recovery ID/);
    await assert.rejects(recovery.remove(id), /Invalid recovery ID/);
  }
});

test('unreadable recovery records are offered for keeping or discarding', async (t) => {
  const root = await directory(t);
  await fs.writeFile(path.join(root, 'broken.recovery'), Buffer.from('broken'));
  const recovery = createRecovery(root, storage());
  const list = await recovery.list();
  assert.equal(list[0].unreadable, true);
  await recovery.remove('broken');
  assert.equal((await recovery.list()).length, 0);
});

test('automatic recovery writes separate copies and serializes cleanup after writes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const previousWindow = globalThis.window;
  t.after(() => { globalThis.window = previousWindow; });
  let subscriber;
  const calls = [];
  const state = { settings: { autoSave: true }, ui: {}, tabs: [{ id: 'new', recoveryId: 'recovered', name: 'document.pdf',
    path: 'original.pdf', bytes: new Uint8Array([1, 2, 3]), annots: [{ type: 'redact' }], dirty: true }], toast: () => {} };
  globalThis.window = { pdfEditor: {
    recoveryWrite: async (id, copy) => { calls.push({ type: 'write', id, copy }); },
    recoveryRemove: async (id) => calls.push({ type: 'remove', id }),
  } };
  const store = { getState: () => state, subscribe: (fn) => { subscriber = fn; return () => {}; } };
  const stop = startRecovery(store);
  t.after(stop);
  subscriber(state, { settings: state.settings, tabs: [] });
  t.mock.timers.tick(1500);
  await flushRecovery();
  await removeRecovery('recovered');
  assert.deepEqual(calls.map(({ type, id }) => ({ type, id })), [{ type: 'write', id: 'recovered' }, { type: 'remove', id: 'recovered' }]);
  assert.equal(calls[0].copy.originalPath, 'original.pdf');
  assert.equal(calls[0].copy.annots[0].type, 'redact');
  assert.ok(calls[0].copy.bytes instanceof Uint8Array);
  stop();
});

test('restoring recovery opens a new unsaved document without its original path', async (t) => {
  const previousWindow = globalThis.window;
  t.after(() => { globalThis.window = previousWindow; });
  let options, patch;
  globalThis.window = { pdfEditor: {
    recoveryList: async () => [{ id: 'copy', name: 'document.pdf', savedAt: Date.now() }],
    message: async () => 0,
    recoveryRead: async () => ({ name: 'document.pdf', bytes: new Uint8Array([1, 2]), password: 'password', originalPath: 'original.pdf', page: 9,
      annots: [{ type: 'redact' }] }),
  } };
  const store = { getState: () => ({
    openBytes: async (_bytes, opts) => { options = opts; return { id: 'restored', numPages: 3 }; },
    patchTab: (_id, changes) => { patch = changes; }, toast() {},
  }) };
  await restoreRecovery(store);
  assert.equal(options.path, undefined);
  assert.equal(options.newTab, true);
  assert.equal(options.password, 'password');
  assert.equal(patch.dirty, true);
  assert.equal(patch.page, 3);
  assert.equal(patch.recoveryId, 'copy');
  assert.deepEqual(patch.annots, [{ type: 'redact' }]);
});
