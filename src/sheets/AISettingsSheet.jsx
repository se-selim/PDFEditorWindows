import React, { useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Input, Select, Checkbox, Callout, Icon } from '../components/ui.jsx';
import { useStore, useActions } from '../state/store.js';

export default function AISettingsSheet({ embedded, onDone }) {
  const settings = useStore((s) => s.settings.ai);
  const { closeSheet, saveSettings, toast } = useActions('closeSheet', 'saveSettings', 'toast');
  const [providers, setProviders] = useState({});
  const [provider, setProvider] = useState(settings.provider);
  const [model, setModel] = useState(settings.model);
  const [key, setKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [endpoint, setEndpoint] = useState(settings.customEndpoint || '');
  const [requiresKey, setRequiresKey] = useState(settings.customRequiresKey !== false);
  const [models, setModels] = useState([]);
  const [encrypted, setEncrypted] = useState(true);
  const [testing, setTesting] = useState(false);
  useEffect(() => { window.pdfEditor.aiProviders().then(setProviders); window.pdfEditor.secretsEncrypted().then(setEncrypted); }, []);
  useEffect(() => { window.pdfEditor.secretHas(`ai:${provider}`).then(setHasKey); setKey(''); setModel(settings.models?.[provider] || providers[provider]?.models?.[0] || (provider === settings.provider ? settings.model : '')); setModels([]); }, [provider, providers]); // eslint-disable-line
  const p = providers[provider];
  const save = async () => {
    if (provider === 'custom') { const norm = await window.pdfEditor.aiNormalizeEndpoint(endpoint); if (!norm) return toast('Enter a valid https:// endpoint (plain http only for localhost).', { error: true }); }
    if (key) await window.pdfEditor.secretSet(`ai:${provider}`, key.trim());
    saveSettings({ ai: { ...settings, provider, model: model.trim(), models: { ...(settings.models || {}), [provider]: model.trim() }, customEndpoint: endpoint.trim(), customRequiresKey: requiresKey } });
    toast('AI settings saved', { icon: 'check' });
    onDone ? onDone() : closeSheet();
  };
  const test = async () => {
    setTesting(true);
    try {
      const apiKey = key || (await window.pdfEditor.secretGet(`ai:${provider}`));
      const r = await window.pdfEditor.aiComplete({ provider, model: model.trim(), apiKey, system: 'Reply with the single word OK.', messages: [{ role: 'user', content: 'Ping' }], maxTokens: 20, endpoint: provider === 'custom' ? endpoint : undefined, requiresKey: provider === 'custom' ? requiresKey : undefined });
      toast(`Connected — model replied: ${r.trim().slice(0, 40)}`, { icon: 'check' });
    } catch (e) { toast(e.message, { error: true, ms: 6000 }); }
    finally { setTesting(false); }
  };
  const discover = async () => { try { const list = await window.pdfEditor.aiModels(endpoint, key || (await window.pdfEditor.secretGet(`ai:${provider}`)), requiresKey); setModels(list); if (!list.length) toast('This server does not list models — enter a model ID manually.'); } catch (e) { toast(e.message, { error: true }); } };
  const body = (
    <>
      <Field label="Provider"><Select value={provider} onChange={setProvider} options={Object.entries(providers).map(([id, x]) => [id, x.name])} /></Field>
      {provider === 'custom' && <>
        <Field label="Endpoint" hint="A base URL such as https://host/v1 or the full /chat/completions URL. Plain http is accepted only for localhost."><Input value={endpoint} onChange={(e) => setEndpoint(e.target.value)} placeholder="https://host.example/v1" /></Field>
        <Checkbox label="This endpoint requires an API key" checked={requiresKey} onChange={setRequiresKey} />
      </>}
      {p && (p.key || (provider === 'custom' && requiresKey)) && (
        <Field label={`API key ${hasKey ? '(saved — leave blank to keep)' : ''}`} hint={<span>Get a key at <a href="#" onClick={(e) => { e.preventDefault(); window.pdfEditor.openExternal(p.console); }}>{p.console}</a>. Stored {encrypted ? 'encrypted with Windows DPAPI' : 'locally'}; sent only to this provider.</span>}>
          <Input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={p.placeholder} />
        </Field>
      )}
      {provider === 'ollama' && <Callout kind="success"><b>Local — nothing leaves your PC.</b> Requires <code>ollama serve</code> running on localhost:11434.</Callout>}
      <Field label="Model" hint="Type any model ID — models released after this build still work.">
        <div className="row"><Input list="ai-models" value={model} onChange={(e) => setModel(e.target.value)} placeholder="model id" style={{ flex: 1 }} />{provider === 'custom' && <Button size="sm" icon="Search" onClick={discover}>Discover</Button>}</div>
        <datalist id="ai-models">{[...(models.length ? models : p?.models || [])].map((m) => <option key={m} value={m} />)}</datalist>
      </Field>
      {(provider === 'glm' || provider === 'glmcn') && <Callout kind="info">Z.ai and bigmodel.cn are separate platforms with separate keys — pick the one your key was issued on.</Callout>}
      {hasKey && <Button size="sm" variant="danger-ghost" icon="Trash2" onClick={async () => { await window.pdfEditor.secretSet(`ai:${provider}`, ''); setHasKey(false); toast('Key removed'); }}>Remove saved key</Button>}
    </>
  );
  const foot = <><Button icon="Plug" onClick={test} loading={testing} disabled={!model}>Test connection</Button><span style={{ flex: 1 }} />{!embedded && <Button onClick={closeSheet}>Cancel</Button>}<Button variant="primary" onClick={save}>Save</Button></>;
  if (embedded) return <div className="ai-settings-embedded">{body}<div className="modal-foot" style={{ padding: '12px 0 0' }}>{foot}</div></div>;
  return <Modal title="AI Provider Settings" icon="Settings2" subtitle="Bring your own model. Eleven providers, three wire formats — or a fully local Ollama model." onClose={closeSheet} width={560} footer={foot}>{body}</Modal>;
}
