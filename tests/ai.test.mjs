// AI endpoint normalization and provider table invariants.
import test from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { ipcMain: { handle() {} } };
  return origLoad.call(this, request, ...rest);
};
const { normalizeChatEndpoint, PROVIDERS } = Module.createRequire(import.meta.url)(path.join(root, 'electron/ipc/ai.cjs'));

test('a base URL gains the chat/completions path', () => {
  assert.equal(normalizeChatEndpoint('https://host.example/v1'), 'https://host.example/v1/chat/completions');
});

test('a full chat URL is left alone', () => {
  assert.equal(normalizeChatEndpoint('https://host.example/v1/chat/completions'), 'https://host.example/v1/chat/completions');
});

test('plain http is accepted only on loopback', () => {
  assert.equal(normalizeChatEndpoint('http://localhost:1234/v1'), 'http://localhost:1234/v1/chat/completions');
  assert.equal(normalizeChatEndpoint('http://127.0.0.1:8080/v1'), 'http://127.0.0.1:8080/v1/chat/completions');
  assert.equal(normalizeChatEndpoint('http://example.com/v1'), null);
});

test('junk input is rejected rather than guessed at', () => {
  for (const bad of ['', '   ', 'not a url', 'ftp://host/v1', 'file:///etc/passwd']) {
    assert.equal(normalizeChatEndpoint(bad), null, `for ${JSON.stringify(bad)}`);
  }
});

test('query strings and fragments are stripped', () => {
  assert.equal(normalizeChatEndpoint('https://host.example/v1?key=secret#x'), 'https://host.example/v1/chat/completions');
});

test('every provider declares a wire format we implement', () => {
  for (const [id, p] of Object.entries(PROVIDERS)) {
    assert.ok(['anthropic', 'openai', 'gemini'].includes(p.wire), `${id} has wire ${p.wire}`);
    assert.ok(p.name && p.short, `${id} needs display names`);
    if (id !== 'custom') assert.ok(p.endpoint.startsWith('http'), `${id} needs an endpoint`);
  }
});

test('local and custom providers do not demand a key', () => {
  assert.equal(PROVIDERS.ollama.key, false);
  assert.equal(PROVIDERS.custom.key, false);
  assert.equal(PROVIDERS.anthropic.key, true);
});

test('Ollama stays on localhost', () => {
  assert.match(PROVIDERS.ollama.endpoint, /^http:\/\/localhost:11434\//);
});
