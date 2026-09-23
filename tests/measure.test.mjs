// Measuring: unit conversion, geometry, scale calibration and formatting.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  POINTS_PER, DEFAULT_SCALE, PRESET_SCALES, UNITS,
  unitsPerPoint, distancePoints, pathLengthPoints, polygonAreaPoints,
  toRealLength, toRealArea, formatLength, formatArea, measurementOf,
  calibrate, scaleLabel, measureDict,
} from '../src/core/measure.js';

const near = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg ?? ''} expected ~${expected}, got ${actual}`);

test('the PDF unit really is 1/72 inch', () => {
  assert.equal(POINTS_PER.in, 72);
  assert.equal(POINTS_PER.pt, 1);
  near(POINTS_PER.mm, 2.8346, 0.001, 'a millimetre');
  assert.equal(POINTS_PER.ft, 864);
  near(POINTS_PER.m, 2834.6, 0.1, 'a metre');
});

test('every listed unit has a conversion, and every preset uses listed units', () => {
  for (const [id] of UNITS) assert.ok(POINTS_PER[id], `${id} has no points-per-unit`);
  for (const [name, s] of PRESET_SCALES) {
    assert.ok(POINTS_PER[s.pageUnit], `${name}: unknown page unit ${s.pageUnit}`);
    assert.ok(POINTS_PER[s.realUnit], `${name}: unknown real unit ${s.realUnit}`);
  }
});

test('at 1:1 a length in points converts straight back to inches', () => {
  const scale = { pageValue: 1, pageUnit: 'in', realValue: 1, realUnit: 'in', precision: 2 };
  near(toRealLength(72, scale), 1, 1e-9, '72 points is one inch');
  near(toRealLength(144, scale), 2, 1e-9);
});

test('an architectural scale converts page inches to real feet', () => {
  // 1" on the page = 50' in the world
  const scale = { pageValue: 1, pageUnit: 'in', realValue: 50, realUnit: 'ft', precision: 2 };
  near(unitsPerPoint(scale), 50 / 72, 1e-9, 'feet per point');
  near(toRealLength(72, scale), 50, 1e-9, 'one page inch');
  near(toRealLength(36, scale), 25, 1e-9, 'half a page inch');
});

test('a quarter-inch-equals-a-foot scale works', () => {
  const scale = { pageValue: 0.25, pageUnit: 'in', realValue: 1, realUnit: 'ft', precision: 2 };
  near(toRealLength(18, scale), 1, 1e-9, '1/4 inch is 18 points, and reads as one foot');
  near(toRealLength(180, scale), 10, 1e-9);
});

test('a nonsense scale is refused rather than producing infinity', () => {
  assert.throws(() => unitsPerPoint({ pageValue: 0, pageUnit: 'in', realValue: 1, realUnit: 'ft' }), /greater than zero/i);
  assert.throws(() => unitsPerPoint({ pageValue: -3, pageUnit: 'in', realValue: 1, realUnit: 'ft' }), /greater than zero/i);
});

test('distance and path length are plain geometry', () => {
  near(distancePoints([0, 0], [3, 4]), 5, 1e-9, '3-4-5 triangle');
  near(pathLengthPoints([[0, 0], [3, 4], [3, 14]]), 15, 1e-9, 'two legs');
  assert.equal(pathLengthPoints([[5, 5]]), 0, 'a single point has no length');
});

test('area uses the shoelace formula and ignores winding direction', () => {
  const square = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.equal(polygonAreaPoints(square), 100);
  assert.equal(polygonAreaPoints([...square].reverse()), 100, 'drawn the other way round, same area');

  const triangle = [[0, 0], [10, 0], [0, 10]];
  assert.equal(polygonAreaPoints(triangle), 50);
  assert.equal(polygonAreaPoints([[0, 0], [1, 1]]), 0, 'two points enclose nothing');
});

test('area scales with the square of the linear factor', () => {
  const scale = { pageValue: 1, pageUnit: 'in', realValue: 50, realUnit: 'ft', precision: 2 };
  // a 72x72 point square is 1 page inch square, so 50ft x 50ft = 2500 sq ft
  near(toRealArea(72 * 72, scale), 2500, 1e-6, 'one page inch squared');
});

test('formatting trims trailing zeros and names the unit', () => {
  const scale = { pageValue: 1, pageUnit: 'in', realValue: 50, realUnit: 'ft', precision: 2 };
  assert.equal(formatLength(72, scale), '50 ft');
  assert.equal(formatLength(36, scale), '25 ft');
  assert.equal(formatArea(72 * 72, scale), '2500 ft²', 'areas are squared units');
  assert.equal(formatLength(72, { ...scale, precision: 0 }), '50 ft');
});

test('precision is respected', () => {
  const scale = { pageValue: 1, pageUnit: 'in', realValue: 1, realUnit: 'in', precision: 3 };
  assert.equal(formatLength(100, scale), '1.389 in');
  assert.equal(formatLength(100, { ...scale, precision: 1 }), '1.4 in');
  assert.equal(formatLength(100, { ...scale, precision: 0 }), '1 in');
});

test('a shape reports the measurement its tool is for', () => {
  const scale = { pageValue: 1, pageUnit: 'in', realValue: 50, realUnit: 'ft', precision: 2 };
  const square = [[0, 0], [72, 0], [72, 72], [0, 72]];

  const dist = measurementOf('measureDistance', [[0, 0], [72, 0]], scale);
  assert.equal(dist.kind, 'distance');
  assert.equal(dist.label, '50 ft');

  const perim = measurementOf('measurePerimeter', [[0, 0], [72, 0], [72, 72]], scale);
  assert.equal(perim.kind, 'perimeter');
  assert.equal(perim.label, '100 ft', 'two 50ft legs');

  const area = measurementOf('measureArea', square, scale);
  assert.equal(area.kind, 'area');
  assert.equal(area.label, '2500 ft²');
});

test('calibration turns a drawn line of known length into a scale', () => {
  // the user drew 144 points along something that is really 20 metres
  const scale = calibrate(144, 20, 'm');
  near(toRealLength(144, scale), 20, 1e-9, 'the calibration line now reads its known length');
  near(toRealLength(72, scale), 10, 1e-9, 'and half of it reads half');
});

test('calibration refuses input it cannot use', () => {
  assert.throws(() => calibrate(0, 20, 'm'), /known length first/i);
  assert.throws(() => calibrate(144, 0, 'm'), /real length/i);
});

test('a calibrated scale still reads sensibly', () => {
  const scale = calibrate(72, 50, 'ft');
  assert.equal(scaleLabel(scale), '1 in = 50 ft');
  assert.equal(scaleLabel({ pageValue: 1, pageUnit: 'in', realValue: 50, realUnit: 'ft', precision: 2 }), '1 in = 50 ft');
  assert.equal(scaleLabel({ pageValue: 1, pageUnit: 'mm', realValue: 100, realUnit: 'mm', precision: 2 }), '1 mm = 100 mm');
});

test('the /Measure dictionary matches what we display', () => {
  const scale = { pageValue: 1, pageUnit: 'in', realValue: 50, realUnit: 'ft', precision: 2 };
  const d = measureDict(scale);
  assert.equal(d.Type, 'Measure');
  assert.equal(d.R, '1 in = 50 ft');
  near(d.X[0].C, 50 / 72, 1e-12, 'feet per point');
  assert.equal(d.X[0].U, 'ft');
  assert.equal(d.A[0].U, 'ft²');
  near(d.A[0].C, (50 / 72) ** 2, 1e-12, 'square feet per square point');
  assert.equal(d.D[0].D, 100, 'two decimal places');
});

test('the default scale is life size', () => {
  near(toRealLength(72, DEFAULT_SCALE), 1, 1e-9, 'one page inch is one real inch');
});
