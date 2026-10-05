import React, { useMemo, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout, Checkbox, Field, FileDrop, Icon, Input, Select } from '../components/ui.jsx';
import { useStore, useActive, useActions } from '../state/store.js';
import { STEPS, BUILT_IN_RECIPES, newStep, validateRecipe, runRecipe, outputName } from '../core/recipes.js';
import { api, readPathBytes, baseName } from './common.js';
import { checkpoint } from '../core/tasks.js';

const STEP_OPTIONS = Object.entries(STEPS).map(([id, s]) => [id, s.label]);
const uid = () => `recipe-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
const clone = (r) => JSON.parse(JSON.stringify(r));

/** What the recipe engine needs from the app: OCR, qpdf, bundled fonts. */
function appServices(helpers) {
  return {
    async ocr(bytes, { lang, skipText, onProgress, signal }) {
      const { loadDocument, pageText } = await import('../core/pdfEngine.js');
      const { recognizePage } = await import('../core/ocr.js');
      const { addTextLayer } = await import('../core/pdfOps.js');
      const pdf = await loadDocument(bytes);
      let out = bytes, pages = 0;
      try {
        for (let p = 1; p <= pdf.numPages; p++) {
          checkpoint(signal);
          if (skipText && (await pageText(await pdf.getPage(p))).trim().length > 20) continue;
          onProgress?.(`OCR page ${p} of ${pdf.numPages}`);
          const r = await recognizePage(pdf, p, { lang, signal });
          out = await addTextLayer(out, p - 1, r.words, r.scale, r.height);
          pages++;
        }
      } finally { pdf.destroy(); }
      return { bytes: out, pages };
    },
    ...(helpers?.qpdf ? {
      compress: async (bytes, opts) => (await import('../core/qpdf.js')).compressLossless(bytes, opts),
      linearize: async (bytes, opts) => (await import('../core/qpdf.js')).linearize(bytes, opts),
    } : {}),
  };
}

function ParamField({ param, value, onChange }) {
  if (param.type === 'checkbox') return <Checkbox label={param.label} checked={!!value} onChange={onChange} />;
  return (
    <Field label={param.label} hint={param.hint}>
      {param.type === 'select'
        ? <Select value={value} onChange={onChange} options={param.options} />
        : <Input type={param.type === 'number' ? 'number' : 'text'} value={value ?? ''} min={param.min} max={param.max}
          onChange={(e) => onChange(param.type === 'number' ? Number(e.target.value) : e.target.value)} />}
    </Field>
  );
}

export default function RecipesSheet() {
  const tab = useActive();
  const helpers = useStore((s) => s.helpers);
  const saved = useStore((s) => s.settings.recipes) || [];
  const { closeSheet, toast, busy, saveSettings, replaceBytes } = useActions('closeSheet', 'toast', 'busy', 'saveSettings', 'replaceBytes');

  const all = useMemo(() => [...BUILT_IN_RECIPES, ...saved], [saved]);
  const [selectedId, setSelectedId] = useState(all[0].id);
  const [draft, setDraft] = useState(() => clone(all[0]));
  const [dirty, setDirty] = useState(false);
  const [files, setFiles] = useState([]);
  const [log, setLog] = useState([]);

  const check = validateRecipe(draft);
  const readOnly = !!draft.builtIn;
  const needsQpdf = draft.steps.some((s) => STEPS[s.type]?.needs === 'qpdf') && !helpers?.qpdf;

  const select = (r) => {
    if (dirty && !window.confirm('Discard the changes to this recipe?')) return;
    setSelectedId(r.id); setDraft(clone(r)); setDirty(false); setLog([]);
  };
  const change = (fn) => { setDraft((d) => { const n = clone(d); fn(n); return n; }); setDirty(true); };
  const persist = (list) => saveSettings({ recipes: list });

  const createNew = () => {
    const r = { id: uid(), name: 'New recipe', suffix: '-processed', description: '', steps: [newStep('stripMeta')] };
    persist([...saved, r]); setSelectedId(r.id); setDraft(clone(r)); setDirty(false);
  };
  const duplicate = () => {
    const { builtIn, ...rest } = clone(draft);
    const r = { ...rest, id: uid(), name: `${draft.name} (copy)` };
    persist([...saved, r]); setSelectedId(r.id); setDraft(clone(r)); setDirty(false);
    toast('Copied — edit it freely.', { icon: 'check' });
  };
  const save = () => {
    if (check.errors.length) return;
    persist(saved.map((r) => (r.id === draft.id ? clone(draft) : r))); setDirty(false);
    toast('Recipe saved', { icon: 'check' });
  };
  const remove = () => {
    if (!window.confirm(`Delete the recipe “${draft.name}”?`)) return;
    const rest = saved.filter((r) => r.id !== draft.id);
    persist(rest); setSelectedId(BUILT_IN_RECIPES[0].id); setDraft(clone(BUILT_IN_RECIPES[0])); setDirty(false);
  };

  const services = appServices(helpers);

  const runOnDocument = () => useStore.getState().requirePro('batch', async () => {
    let result;
    try {
      await busy(`Running “${draft.name}”…`, (update) => replaceBytes(tab.id, async (b) => {
        result = await runRecipe(b, draft, {
          fileName: tab.name, services, signal: update.signal,
          onStep: (i, label) => update(`${label} (step ${i + 1} of ${draft.steps.length})`, i / draft.steps.length),
          onProgress: (msg) => update(msg),
        });
        return result.bytes;
      }, { label: draft.name, signal: update.signal }), { cancellable: true });
      setLog([{ file: tab.name, ok: true, notes: result.notes, warnings: result.warnings }]);
      toast(`“${draft.name}” finished — undo with Ctrl+Z`, { icon: 'check' });
    } catch (e) {
      setLog([{ file: tab.name, ok: false, error: e.message }]);
      toast(e.message, { error: true, ms: 6000 });
    }
  });

  const runOnFiles = () => useStore.getState().requirePro('batch', async () => {
    const dir = await api().chooseFolder({ title: 'Choose an output folder' });
    if (!dir) return;
    const results = [];
    const state = {};                 // shared across files: Bates numbering continues
    try {
      await busy(`Running “${draft.name}”…`, async (update) => {
        for (let i = 0; i < files.length; i++) {
          update.checkpoint();
          const f = files[i], name = baseName(f);
          try {
            const r = await runRecipe(await readPathBytes(f), draft, {
              fileName: name, state, services, signal: update.signal,
              onStep: (s, label) => update(`${name} — ${label} (${i + 1}/${files.length})`, (i + s / draft.steps.length) / files.length),
              onProgress: (msg) => update(`${name} — ${msg}`),
            });
            const out = await api().pathJoin(dir, outputName(name, draft));
            update.checkpoint();
            await api().writeFile(out, r.bytes);
            results.push({ file: name, ok: true, notes: r.notes, warnings: r.warnings, out: baseName(out) });
          } catch (e) {
            update.checkpoint();
            results.push({ file: name, ok: false, error: e.message });
          }
        }
      }, { cancellable: true });
      setLog(results);
      const ok = results.filter((r) => r.ok).length;
      toast(`${ok} of ${results.length} file${results.length === 1 ? '' : 's'} processed`, { icon: ok === results.length ? 'check' : undefined, error: ok < results.length });
      if (ok) api().openPath(dir);
    } catch (error) { setLog(results); toast(error.message, { error: error.name !== 'AbortError' }); }
  });

  return (
    <Modal title="Action Recipes" icon="ListChecks" width={960} tall onClose={closeSheet}
      subtitle="Save a sequence of steps and run it on the open document or on many files at once."
      footer={<>
        {readOnly
          ? <Button icon="Copy" onClick={duplicate}>Duplicate to edit</Button>
          : <><Button icon="Trash2" onClick={remove}>Delete</Button><Button icon="Save" onClick={save} disabled={!dirty || check.errors.length > 0}>Save</Button></>}
        <span style={{ flex: 1 }} />
        <Button icon="FileCheck" onClick={runOnDocument} disabled={!tab?.pdf || check.errors.length > 0 || needsQpdf}>Run on open document</Button>
        <Button variant="primary" icon="Play" onClick={runOnFiles} disabled={!files.length || check.errors.length > 0 || needsQpdf}>
          {files.length ? `Run on ${files.length} file${files.length === 1 ? '' : 's'}` : 'Run on files'}
        </Button>
      </>}>
      <div className="recipes">
        <div className="recipe-list">
          {all.map((r) => (
            <button key={r.id} className={`recipe-item ${r.id === selectedId ? 'on' : ''}`} onClick={() => select(r)}>
              <b>{r.name}{r.id === selectedId && dirty ? ' •' : ''}</b>
              <small>{r.steps.length} step{r.steps.length === 1 ? '' : 's'}{r.builtIn ? ' · built in' : ''}</small>
            </button>
          ))}
          <Button size="sm" icon="Plus" onClick={createNew}>New recipe</Button>
        </div>

        <div className="recipe-body">
          <div className="row">
            <Field label="Name" className="grow"><Input value={draft.name} disabled={readOnly} onChange={(e) => change((d) => { d.name = e.target.value; })} /></Field>
            <Field label="Add to file names"><Input value={draft.suffix ?? ''} disabled={readOnly} placeholder="-processed" onChange={(e) => change((d) => { d.suffix = e.target.value; })} style={{ width: 140 }} /></Field>
          </div>
          {draft.description && <p className="muted small">{draft.description}</p>}
          {readOnly && <Callout kind="info">Built-in recipes can be run as they are. Duplicate one to change its steps.</Callout>}

          <ol className="recipe-steps">
            {draft.steps.map((s, i) => {
              const def = STEPS[s.type];
              return (
                <li key={i} className="recipe-step">
                  <div className="recipe-step-head">
                    <span className="recipe-num">{i + 1}</span>
                    <Icon name={def?.icon || 'Circle'} size={15} />
                    <b className="grow">{def?.label || s.type}</b>
                    {def?.needs === 'qpdf' && !helpers?.qpdf && <span className="form-flag">needs qpdf</span>}
                    {!readOnly && <>
                      <button className="icon-button" title="Move up" disabled={i === 0} onClick={() => change((d) => { [d.steps[i - 1], d.steps[i]] = [d.steps[i], d.steps[i - 1]]; })}><Icon name="ArrowUp" size={14} /></button>
                      <button className="icon-button" title="Move down" disabled={i === draft.steps.length - 1} onClick={() => change((d) => { [d.steps[i + 1], d.steps[i]] = [d.steps[i], d.steps[i + 1]]; })}><Icon name="ArrowDown" size={14} /></button>
                      <button className="icon-button" title="Remove step" onClick={() => change((d) => { d.steps.splice(i, 1); })}><Icon name="X" size={14} /></button>
                    </>}
                  </div>
                  {def?.params.length > 0 && (
                    <fieldset className="recipe-params" disabled={readOnly}>
                      {def.params.map((p) => (
                        <ParamField key={p.key} param={p} value={s.params?.[p.key] ?? p.default}
                          onChange={(v) => change((d) => { d.steps[i].params = { ...d.steps[i].params, [p.key]: v }; })} />
                      ))}
                    </fieldset>
                  )}
                </li>
              );
            })}
          </ol>
          {!readOnly && (
            <div className="row">
              <Field label="Add a step" inline>
                <Select value="" onChange={(v) => v && change((d) => { d.steps.push(newStep(v)); })} options={[['', 'Choose…'], ...STEP_OPTIONS]} />
              </Field>
            </div>
          )}

          {check.errors.map((e) => <Callout key={e} kind="error">{e}</Callout>)}
          {check.warnings.map((w) => <Callout key={w} kind="warn">{w}</Callout>)}
          {needsQpdf && <Callout kind="warn">This recipe compresses or web-optimizes, which needs qpdf. {helpers?.qpdfHint}</Callout>}

          <h4 className="form-heading">Run on files</h4>
          <FileDrop kind="pdf" label="Add PDF files" onFiles={(p) => setFiles((f) => [...new Set([...f, ...p.filter((x) => /\.pdf$/i.test(x))])])} />
          {files.length > 0 && <div className="file-list">{files.map((f, i) => (
            <div key={f} className="file-row"><Icon name="FileText" size={15} /><span className="file-name">{baseName(f)}</span>
              <small className="muted">→ {outputName(baseName(f), draft)}</small>
              <button onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}><Icon name="X" size={13} /></button></div>
          ))}</div>}
          <small className="muted">Originals are never changed; results are written to a folder you choose.</small>

          {log.length > 0 && (
            <div className="log recipe-log">
              {log.map((r, i) => (
                <div key={i} className={r.ok ? (r.warnings?.length ? 'warn' : 'ok') : 'err'}>
                  <Icon name={r.ok ? (r.warnings?.length ? 'TriangleAlert' : 'CircleCheck') : 'CircleX'} size={13} />
                  <b>{r.file}</b>{r.out ? ` → ${r.out}` : ''}
                  {r.error && <div className="recipe-log-detail">{r.error}</div>}
                  {[...(r.warnings || []), ...(r.notes || [])].map((n, k) => <div key={k} className="recipe-log-detail">{n}</div>)}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
