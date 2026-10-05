import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const source = await fs.readFile(new URL('../electron/ipc/helpers.cjs', import.meta.url), 'utf8');
const handlers = new Map();
const module = { exports: {} };
vm.runInNewContext(source, { module, process, setTimeout, clearTimeout, AbortController,
  require: (id) => id === 'electron' ? {
    app: { isPackaged: false, getAppPath: () => process.cwd() },
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
  } : require(id),
});
const helpers = module.exports;

test('cancelling a running helper terminates the app-owned child process', async () => {
  const controller = new AbortController();
  const start = Date.now();
  const work = helpers.run(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { signal: controller.signal, timeout: 5000 });
  const outcome = assert.rejects(work, /Operation cancelled/);
  await new Promise((resolve) => setTimeout(resolve, 200));
  controller.abort();
  await outcome;
  assert.ok(Date.now() - start < 4500, 'cancellation should not wait for the helper timeout');
});

test('helper cancellation is scoped to the requesting renderer', async () => {
  helpers.TOOLS.qpdf.bundled = [];
  helpers.TOOLS.qpdf.fallbacks = [process.execPath];
  helpers.register();
  const owner = { sender: { id: 1 } }, other = { sender: { id: 2 } };
  const work = handlers.get('helper:run')(owner, 'qpdf', ['-e', 'setInterval(() => {}, 1000)'], { operationId: 'owned', timeout: 5000 });
  let settled = false;
  work.then(() => { settled = true; }, () => { settled = true; });
  await new Promise((resolve) => setTimeout(resolve, 200));
  handlers.get('helper:cancel')(other, 'owned');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(settled, false);
  const outcome = assert.rejects(work, /Operation cancelled/);
  handlers.get('helper:cancel')(owner, 'owned');
  await outcome;
});
