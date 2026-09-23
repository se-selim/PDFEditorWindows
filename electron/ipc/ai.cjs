// Unified AI client over three wire formats (Anthropic Messages, OpenAI Chat
// Completions, Gemini generateContent). Runs in the main process so no CORS
// headers are needed and the API key never sits in renderer memory longer
// than a single request.
const { ipcMain } = require('electron');

const PROVIDERS = {
  anthropic:    { name: 'Anthropic (Claude)', short: 'Claude',   wire: 'anthropic', key: true,  endpoint: 'https://api.anthropic.com/v1/messages',                          placeholder: 'sk-ant-…',              console: 'https://console.anthropic.com/settings/keys', models: ['claude-opus-5', 'claude-sonnet-5', 'claude-haiku-4-5', 'claude-fable-5-1', 'claude-opus-4-8'] },
  openai:       { name: 'OpenAI',             short: 'OpenAI',   wire: 'openai',    key: true,  endpoint: 'https://api.openai.com/v1/chat/completions',                       placeholder: 'sk-…',                  console: 'https://platform.openai.com/api-keys',      models: ['gpt-5.1', 'gpt-5', 'gpt-4.1-mini'] },
  gemini:       { name: 'Google Gemini',      short: 'Gemini',   wire: 'gemini',    key: true,  endpoint: 'https://generativelanguage.googleapis.com/v1beta/models',          placeholder: 'AIza…',                 console: 'https://aistudio.google.com/apikey',        models: ['gemini-2.5-pro', 'gemini-2.5-flash'] },
  xai:          { name: 'xAI (Grok)',         short: 'Grok',     wire: 'openai',    key: true,  endpoint: 'https://api.x.ai/v1/chat/completions',                             placeholder: 'xai-…',                 console: 'https://console.x.ai',                      models: ['grok-4', 'grok-3-mini'] },
  deepseek:     { name: 'DeepSeek',           short: 'DeepSeek', wire: 'openai',    key: true,  endpoint: 'https://api.deepseek.com/chat/completions',                        placeholder: 'sk-…',                  console: 'https://platform.deepseek.com/api_keys',    models: ['deepseek-chat', 'deepseek-reasoner'] },
  glm:          { name: 'Z.ai (GLM)',         short: 'GLM',      wire: 'openai',    key: true,  endpoint: 'https://api.z.ai/api/paas/v4/chat/completions',                    placeholder: 'your Z.ai API key',     console: 'https://z.ai/manage-apikey/apikey-list',    models: ['glm-4.6', 'glm-4.5', 'glm-4.5-air', 'glm-4.5v'] },
  glmcn:        { name: 'GLM (bigmodel.cn)',  short: 'GLM',      wire: 'openai',    key: true,  endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',            placeholder: 'your Zhipu API key',    console: 'https://open.bigmodel.cn/usercenter/apikeys', models: ['glm-4.6', 'glm-4.5', 'glm-4.5-air', 'glm-4.5v'] },
  mistral:      { name: 'Mistral',            short: 'Mistral',  wire: 'openai',    key: true,  endpoint: 'https://api.mistral.ai/v1/chat/completions',                       placeholder: '…',                     console: 'https://console.mistral.ai/api-keys',       models: ['mistral-large-latest', 'mistral-small-latest'] },
  groq:         { name: 'Groq',               short: 'Groq',     wire: 'openai',    key: true,  endpoint: 'https://api.groq.com/openai/v1/chat/completions',                  placeholder: 'gsk_…',                 console: 'https://console.groq.com/keys',             models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'] },
  ollama:       { name: 'Ollama (local)',     short: 'Ollama',   wire: 'openai',    key: false, endpoint: 'http://localhost:11434/v1/chat/completions',                       placeholder: 'not required',          console: 'https://ollama.com/download',               models: ['llama3.2', 'qwen2.5', 'mistral'] },
  custom:       { name: 'Custom OpenAI-compatible', short: 'Custom', wire: 'openai', key: false, endpoint: '',                                                               placeholder: 'API key (optional)',    console: 'https://platform.openai.com/api-keys',      models: [] },
};

/** Accepts a base URL or a full /chat/completions URL; returns the chat URL. */
function normalizeChatEndpoint(input) {
  const trimmed = String(input || '').trim();
  if (!trimmed) return null;
  let url;
  try { url = new URL(trimmed); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  const loopback = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname);
  if (url.protocol === 'http:' && !loopback) return null; // plain HTTP only on loopback
  const parts = url.pathname.split('/').filter(Boolean);
  if (!(parts.length >= 2 && parts.at(-2) === 'chat' && parts.at(-1) === 'completions')) parts.push('chat', 'completions');
  url.pathname = '/' + parts.join('/');
  url.search = '';
  url.hash = '';
  return url.toString();
}

function modelsEndpoint(chatUrl) {
  const url = new URL(chatUrl);
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length >= 2 && parts.at(-2) === 'chat' && parts.at(-1) === 'completions') parts.splice(-2, 2);
  parts.push('models');
  url.pathname = '/' + parts.join('/');
  return url.toString();
}

function extractError(json) {
  if (!json) return '';
  if (json.error && typeof json.error === 'object' && json.error.message) return json.error.message;
  if (typeof json.message === 'string') return json.message;
  if (typeof json.error === 'string') return json.error;
  return '';
}

function statusMessage(code, short, msg) {
  if (code === 401 || code === 403) return `${short} rejected the API key (HTTP ${code}). Check that it's valid and has credit.`;
  if (code === 404) return `${short} doesn't recognise that model (HTTP 404). Pick a different model.`;
  if (code === 429) return `${short} rate limit reached (HTTP 429). Wait a moment and retry.`;
  return msg ? `${short}: ${msg}` : `${short} returned HTTP ${code}.`;
}

async function complete(req) {
  const provider = PROVIDERS[req.provider];
  if (!provider) throw new Error(`Unknown provider ${req.provider}`);
  const requiresKey = req.requiresKey ?? provider.key;
  const apiKey = req.apiKey || '';
  if (requiresKey && !apiKey) throw new Error(`No API key set for ${provider.name}. Add one in AI settings.`);

  let url = req.endpoint || provider.endpoint;
  if (req.provider === 'custom') {
    url = normalizeChatEndpoint(req.endpoint);
    if (!url) throw new Error('The custom endpoint URL is invalid. Use https://host/v1 or a full /chat/completions URL.');
  }
  const headers = { 'Content-Type': 'application/json' };
  let body;
  const system = req.system || '';
  const messages = req.messages || [];
  const maxTokens = req.maxTokens || 8192;

  // A message's content is either a string or a list of parts:
  // { type: 'text', text } and { type: 'image', mediaType, data (base64) }.
  const parts = (content) => (typeof content === 'string' ? [{ type: 'text', text: content }] : content || []);
  const hasImages = messages.some((m) => parts(m.content).some((x) => x.type === 'image'));

  if (provider.wire === 'anthropic') {
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
    const content = (c) => (typeof c === 'string' ? c : parts(c).map((x) => (x.type === 'image'
      ? { type: 'image', source: { type: 'base64', media_type: x.mediaType, data: x.data } }
      : { type: 'text', text: x.text })));
    body = { model: req.model, max_tokens: maxTokens, system, messages: messages.map((m) => ({ role: m.role, content: content(m.content) })) };
  } else if (provider.wire === 'gemini') {
    url = `${provider.endpoint}/${encodeURIComponent(req.model)}:generateContent`;
    headers['x-goog-api-key'] = apiKey;
    body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({
        role: m.role === 'user' ? 'user' : 'model',
        parts: parts(m.content).map((x) => (x.type === 'image' ? { inline_data: { mime_type: x.mediaType, data: x.data } } : { text: x.text })),
      })),
      generationConfig: { maxOutputTokens: maxTokens },
    };
  } else {
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const content = (c) => (typeof c === 'string' ? c : parts(c).map((x) => (x.type === 'image'
      ? { type: 'image_url', image_url: { url: `data:${x.mediaType};base64,${x.data}` } }
      : { type: 'text', text: x.text })));
    // No max_tokens: newer OpenAI models need max_completion_tokens while most
    // clones only accept max_tokens. Sending the wrong one is a hard 400.
    body = { model: req.model, messages: [{ role: 'system', content: system }, ...messages.map((m) => ({ role: m.role, content: content(m.content) }))] };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180000);
  let res, text;
  try {
    res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal });
    text = await res.text();
  } catch (e) {
    if (req.provider === 'ollama') throw new Error('Could not reach Ollama at localhost:11434. Is `ollama serve` running?');
    throw new Error(e.name === 'AbortError' ? 'The request timed out.' : `Network error: ${e.message}`);
  } finally { clearTimeout(timer); }

  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (!res.ok) {
    const detail = extractError(json);
    if (hasImages && res.status === 400 && /image|vision|multimodal|content type/i.test(detail || '')) {
      throw new Error(`${req.model} cannot read images. Choose a vision-capable model in AI settings.`);
    }
    throw new Error(statusMessage(res.status, provider.short, detail));
  }
  if (!json) throw new Error("Could not parse the model's response.");
  if (provider.wire === 'anthropic' && json.stop_reason === 'refusal') throw new Error(`${provider.short} declined this request.`);

  let out = '';
  if (provider.wire === 'anthropic') out = (json.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  else if (provider.wire === 'gemini') out = (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  else out = json.choices?.[0]?.message?.content ?? '';
  if (typeof out !== 'string' || !out.trim()) throw new Error('The model returned an empty response.');
  return out;
}

async function listModels(endpoint, apiKey, requiresKey) {
  const chat = normalizeChatEndpoint(endpoint);
  if (!chat) throw new Error('The custom endpoint URL is invalid.');
  const headers = {};
  if (requiresKey) {
    if (!apiKey) throw new Error('No API key set for the custom provider.');
    headers.Authorization = `Bearer ${apiKey}`;
  } else if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const res = await fetch(modelsEndpoint(chat), { headers, signal: AbortSignal.timeout(30000) });
  if (res.status === 404) return [];
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(statusMessage(res.status, 'Custom', extractError(json)));
  if (!json || !Array.isArray(json.data)) throw new Error('Could not parse the model list.');
  return json.data.map((r) => r.id).filter(Boolean).sort();
}

function register() {
  ipcMain.handle('ai:providers', async () => PROVIDERS);
  ipcMain.handle('ai:complete', async (_e, req) => complete(req));
  ipcMain.handle('ai:models', async (_e, endpoint, apiKey, requiresKey) => listModels(endpoint, apiKey, requiresKey));
  ipcMain.handle('ai:normalizeEndpoint', async (_e, input) => normalizeChatEndpoint(input));
}

module.exports = { register, PROVIDERS, complete, normalizeChatEndpoint };
