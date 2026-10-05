import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout, Field, Input, Select } from '../components/ui.jsx';
import { useStore, useActive, useActions } from '../state/store.js';
import { DEFAULT_SCALE, PRESET_SCALES, UNITS, calibrate, scaleLabel, formatLength } from '../core/measure.js';

const PRECISIONS = [[0, '1'], [1, '0.1'], [2, '0.01'], [3, '0.001'], [4, '0.0001']];

export default function MeasureScaleSheet({ calibrating = false }) {
  const tab = useActive();
  const { closeSheet, toast, setMeasureScale, setUi, setTool } = useActions('closeSheet', 'toast', 'setMeasureScale', 'setUi', 'setTool');
  const current = tab?.measureScale || DEFAULT_SCALE;
  const calibration = useStore((s) => s.ui.calibration);

  const [pageValue, setPageValue] = useState(current.pageValue);
  const [pageUnit, setPageUnit] = useState(current.pageUnit);
  const [realValue, setRealValue] = useState(current.realValue);
  const [realUnit, setRealUnit] = useState(current.realUnit);
  const [precision, setPrecision] = useState(current.precision ?? 2);
  const [knownValue, setKnownValue] = useState('');
  const [knownUnit, setKnownUnit] = useState(current.realUnit);
  const [error, setError] = useState('');

  const draft = { pageValue: Number(pageValue), pageUnit, realValue: Number(realValue), realUnit, precision: Number(precision) };
  const preview = (() => { try { return scaleLabel(draft); } catch { return '—'; } })();

  const applyPreset = (name) => {
    const found = PRESET_SCALES.find(([n]) => n === name);
    if (!found) return;
    const [, s] = found;
    setPageValue(s.pageValue); setPageUnit(s.pageUnit);
    setRealValue(s.realValue); setRealUnit(s.realUnit);
  };

  const save = () => {
    try {
      scaleLabel(draft);
      setMeasureScale({ ...draft });
      closeSheet();
      toast(`Scale set to ${scaleLabel(draft)}`, { icon: 'check' });
    } catch (e) { setError(e.message); }
  };

  const applyCalibration = () => {
    try {
      const next = calibrate(calibration.points, Number(knownValue), knownUnit, { precision: Number(precision) });
      setMeasureScale(next);
      setUi({ calibration: null });
      closeSheet();
      toast(`Scale calibrated: ${scaleLabel(next)}`, { icon: 'check' });
    } catch (e) { setError(e.message); }
  };

  const startCalibration = () => {
    setUi({ calibration: null, ribbonTab: 'tools' });
    setTool('measureCalibrate');
    closeSheet();
    toast('Click the two ends of something whose real length you know.', { icon: 'check', ms: 6000 });
  };

  if (calibrating && calibration) {
    return (
      <Modal title="Calibrate Scale" icon="Ruler" width={520} onClose={() => { setUi({ calibration: null }); closeSheet(); }}
        footer={<><Button onClick={() => { setUi({ calibration: null }); closeSheet(); }}>Cancel</Button>
          <span style={{ flex: 1 }} />
          <Button variant="primary" icon="Check" onClick={applyCalibration} disabled={!knownValue}>Set scale</Button></>}>
        <Callout kind="info">
          You drew a line {formatLength(calibration.points, { ...DEFAULT_SCALE, precision: 2 })} long on the page.
          Tell us what that distance is in the real world.
        </Callout>
        <div className="row">
          <Field label="That line is really" className="grow">
            <Input type="number" min="0" step="any" autoFocus value={knownValue}
              onChange={(e) => { setKnownValue(e.target.value); setError(''); }}
              onKeyDown={(e) => { if (e.key === 'Enter' && knownValue) applyCalibration(); }} placeholder="e.g. 20" />
          </Field>
          <Field label="Units" className="grow"><Select value={knownUnit} onChange={setKnownUnit} options={UNITS} /></Field>
        </div>
        {error && <Callout kind="error">{error}</Callout>}
      </Modal>
    );
  }

  return (
    <Modal title="Measurement Scale" icon="Ruler" width={560}
      subtitle="Tell the app how distances on the page relate to the real world."
      onClose={closeSheet}
      footer={<>
        <Button icon="Ruler" onClick={startCalibration} disabled={!tab?.pdf}>Calibrate by drawing…</Button>
        <span style={{ flex: 1 }} />
        <Button onClick={closeSheet}>Cancel</Button>
        <Button variant="primary" icon="Check" onClick={save}>Set scale</Button>
      </>}>

      <Field label="Preset"><Select value="" onChange={applyPreset}
        options={[['', 'Choose a common scale…'], ...PRESET_SCALES.map(([n]) => [n, n])]} /></Field>

      <div className="row">
        <Field label="On the page" className="grow"><Input type="number" min="0" step="any" value={pageValue} onChange={(e) => { setPageValue(e.target.value); setError(''); }} /></Field>
        <Field label="" className="grow"><Select value={pageUnit} onChange={setPageUnit} options={UNITS} /></Field>
        <span className="scale-equals">=</span>
        <Field label="In the real world" className="grow"><Input type="number" min="0" step="any" value={realValue} onChange={(e) => { setRealValue(e.target.value); setError(''); }} /></Field>
        <Field label="" className="grow"><Select value={realUnit} onChange={setRealUnit} options={UNITS} /></Field>
      </div>

      <Field label="Round to" className="grow" hint="How many decimal places measurements show.">
        <Select value={precision} onChange={(v) => setPrecision(Number(v))} options={PRECISIONS} />
      </Field>

      {error ? <Callout kind="error">{error}</Callout>
        : <Callout kind="info">Scale: <b>{preview}</b>. Existing measurements keep the scale they were drawn with.</Callout>}
    </Modal>
  );
}
