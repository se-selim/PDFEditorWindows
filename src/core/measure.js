// Measuring: distance, perimeter and area on a scaled drawing.
//
// Everything on a PDF page is in points (1/72"). A drawing also has a *scale* —
// "1 in on the page = 50 ft in the world" — so a measurement is the geometric
// length in points converted through that scale into real-world units.

/** Points per unit. The PDF user space unit is 1/72 inch. */
export const POINTS_PER = {
  pt: 1,
  mm: 72 / 25.4,
  cm: 72 / 2.54,
  m: (72 / 2.54) * 100,
  km: (72 / 2.54) * 100000,
  in: 72,
  ft: 72 * 12,
  yd: 72 * 36,
  mi: 72 * 12 * 5280,
};

export const UNITS = [
  ['mm', 'Millimetres'], ['cm', 'Centimetres'], ['m', 'Metres'], ['km', 'Kilometres'],
  ['in', 'Inches'], ['ft', 'Feet'], ['yd', 'Yards'], ['mi', 'Miles'], ['pt', 'Points'],
];

/** 1:1 — the page is life size, measured in millimetres. */
export const DEFAULT_SCALE = { pageValue: 1, pageUnit: 'in', realValue: 1, realUnit: 'in', precision: 2 };

export const PRESET_SCALES = [
  ['1:1', { pageValue: 1, pageUnit: 'in', realValue: 1, realUnit: 'in' }],
  ['1:50 (metric)', { pageValue: 1, pageUnit: 'mm', realValue: 50, realUnit: 'mm' }],
  ['1:100 (metric)', { pageValue: 1, pageUnit: 'mm', realValue: 100, realUnit: 'mm' }],
  ['1:200 (metric)', { pageValue: 1, pageUnit: 'mm', realValue: 200, realUnit: 'mm' }],
  ['1/4" = 1\'', { pageValue: 0.25, pageUnit: 'in', realValue: 1, realUnit: 'ft' }],
  ['1/8" = 1\'', { pageValue: 0.125, pageUnit: 'in', realValue: 1, realUnit: 'ft' }],
  ['1" = 50\'', { pageValue: 1, pageUnit: 'in', realValue: 50, realUnit: 'ft' }],
  ['1" = 100\'', { pageValue: 1, pageUnit: 'in', realValue: 100, realUnit: 'ft' }],
];

const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

/**
 * How many real-world units one PDF point represents.
 * Throws rather than returning Infinity on a nonsense scale.
 */
export function unitsPerPoint(scale = DEFAULT_SCALE) {
  const pageValue = num(scale.pageValue, 1);
  const realValue = num(scale.realValue, 1);
  const pagePoints = POINTS_PER[scale.pageUnit] ?? 1;
  if (pageValue <= 0 || pagePoints <= 0) throw new Error('The page side of the scale must be greater than zero.');
  return realValue / (pageValue * pagePoints);
}

export const distancePoints = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

export function pathLengthPoints(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distancePoints(points[i - 1], points[i]);
  return total;
}

/** Shoelace formula; always positive, so winding direction does not matter. */
export function polygonAreaPoints(points) {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

export const toRealLength = (points, scale) => points * unitsPerPoint(scale);
/** Area scales with the square of the linear factor. */
export const toRealArea = (squarePoints, scale) => squarePoints * unitsPerPoint(scale) ** 2;

/** Trim trailing zeros so 12.50 reads as 12.5 but 12.00 reads as 12. */
function trim(n, precision) {
  const fixed = n.toFixed(Math.max(0, Math.min(6, precision)));
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
}

export function formatLength(points, scale = DEFAULT_SCALE) {
  const value = toRealLength(points, scale);
  return `${trim(value, scale.precision ?? 2)} ${scale.realUnit}`;
}

export function formatArea(squarePoints, scale = DEFAULT_SCALE) {
  const value = toRealArea(squarePoints, scale);
  return `${trim(value, scale.precision ?? 2)} ${scale.realUnit}²`;
}

/** The measurement a shape reads, given its points and what is being measured. */
export function measurementOf(kind, points, scale = DEFAULT_SCALE) {
  if (kind === 'measureArea') {
    return { value: toRealArea(polygonAreaPoints(points), scale), label: formatArea(polygonAreaPoints(points), scale), kind: 'area' };
  }
  const closed = kind === 'measureArea';
  const length = pathLengthPoints(closed ? [...points, points[0]] : points);
  return { value: toRealLength(length, scale), label: formatLength(length, scale), kind: kind === 'measurePerimeter' ? 'perimeter' : 'distance' };
}

/**
 * Work a scale out backwards: the user draws a line along something whose real
 * length they know, and that fixes the scale for the whole page.
 */
export function calibrate(points, knownValue, knownUnit, base = DEFAULT_SCALE) {
  const value = num(knownValue, 0);
  if (points <= 0) throw new Error('Draw a line along something of known length first.');
  if (value <= 0) throw new Error('Enter the real length of that line.');
  return {
    ...base,
    pageValue: points,
    pageUnit: 'pt',
    realValue: value,
    realUnit: knownUnit,
  };
}

/** Human-readable scale, e.g. `1 in = 50 ft`. */
export function scaleLabel(scale = DEFAULT_SCALE) {
  const pv = num(scale.pageValue, 1), rv = num(scale.realValue, 1);
  if (scale.pageUnit === 'pt') {
    // a calibrated scale reads better normalised to one inch of page
    const perInch = (rv / pv) * 72;
    return `1 in = ${trim(perInch, scale.precision ?? 2)} ${scale.realUnit}`;
  }
  return `${trim(pv, 4)} ${scale.pageUnit} = ${trim(rv, 4)} ${scale.realUnit}`;
}

/**
 * The /Measure dictionary a viewer reads to show the same numbers we do.
 * `C` is how many real units one page unit is; `D` is the denominator used for
 * rounding. Acrobat and PDF-XChange both honour this.
 */
export function measureDict(scale = DEFAULT_SCALE) {
  const perPoint = unitsPerPoint(scale);
  const precision = Math.max(0, Math.min(6, scale.precision ?? 2));
  const denominator = 10 ** precision;
  const numberFormat = (unit, conversion) => ({
    Type: 'NumberFormat', U: unit, C: conversion, F: 'D', D: denominator, RD: '.', RT: '', SS: ' ',
  });
  return {
    Type: 'Measure', Subtype: 'RL',
    R: scaleLabel(scale),
    X: [numberFormat(scale.realUnit, perPoint)],
    D: [numberFormat(scale.realUnit, perPoint)],
    A: [numberFormat(`${scale.realUnit}²`, perPoint ** 2)],
  };
}
