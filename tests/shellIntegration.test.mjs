// Explorer right-click commands: argument parsing and gathering one selection.
import test from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { ipcMain: { handle() {} }, app: { isPackaged: false, getAppPath: () => 'C:\\dev\\PDFEditor' } };
  return origLoad.call(this, request, ...rest);
};
const shell = Module.createRequire(import.meta.url)(path.join(root, 'electron/ipc/shellIntegration.cjs'));

test('shell launches are recognised; ordinary launches are not', () => {
  assert.deepEqual(shell.parseShellArgs(['app.exe', '--shell=combine', 'C:\\a.pdf']), { action: 'combine', paths: ['C:\\a.pdf'] });
  assert.deepEqual(shell.parseShellArgs(['electron.exe', 'C:\\dev', '--shell=convert', 'C:\\x.docx', 'C:\\y.png']), { action: 'convert', paths: ['C:\\x.docx', 'C:\\y.png'] });
  assert.equal(shell.parseShellArgs(['app.exe', 'C:\\a.pdf']), null);
  assert.equal(shell.parseShellArgs(['app.exe', '--shell=format-c-drive', 'x']), null, 'only known actions');
});

test('files from one selection arriving as separate launches become one action', async () => {
  const delivered = [];
  shell.queue({ action: 'combine', paths: ['a.pdf'] }, (a) => delivered.push(a));
  shell.queue({ action: 'combine', paths: ['b.pdf'] }, (a) => delivered.push(a));
  shell.queue({ action: 'combine', paths: ['a.pdf', 'c.pdf'] }, (a) => delivered.push(a));
  assert.equal(delivered.length, 0, 'waits briefly for the rest of the selection');
  await new Promise((r) => setTimeout(r, 900));
  assert.deepEqual(delivered, [{ action: 'combine', paths: ['a.pdf', 'b.pdf', 'c.pdf'] }]);
});

test('different actions are kept apart', async () => {
  const delivered = [];
  shell.queue({ action: 'combine', paths: ['a.pdf'] }, (a) => delivered.push(a));
  shell.queue({ action: 'convert', paths: ['b.docx'] }, (a) => delivered.push(a));
  await new Promise((r) => setTimeout(r, 900));
  assert.deepEqual(delivered.map((d) => d.action).sort(), ['combine', 'convert']);
});

test('the registered command runs this copy of the app with the action and the file', () => {
  const cmd = shell.commandFor('combine');
  assert.match(cmd, /^".+" "C:\\dev\\PDFEditor" --shell=combine "%1"$/);
});

test('every verb covers the file types it should', () => {
  const combine = shell.VERBS.find((v) => v.action === 'combine');
  const convert = shell.VERBS.find((v) => v.action === 'convert');
  assert.deepEqual(combine.exts, ['.pdf']);
  for (const e of ['.docx', '.xlsx', '.pptx', '.jpg', '.png', '.txt']) assert.ok(convert.exts.includes(e), e);
  assert.ok(!convert.exts.includes('.pdf'));
});
