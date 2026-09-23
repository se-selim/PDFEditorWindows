// Form calculations and formats, without running any document script.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFHexString, decodePDFRawStream } from 'pdf-lib';
import {
  parseCalculation, parseFormat, parseExpression, recalculate, formatValue, toNumber,
  readCalculations, setCalculation, fillForm,
} from '../src/core/formCalc.js';
import { createFormFields } from '../src/core/formOps.js';

async function invoiceForm() {
  const d = await PDFDocument.create(); d.addPage([612, 792]);
  const specs = ['Qty', 'Price', 'Subtotal', 'Tax', 'Total', 'Due'].map((name, i) => ({ fieldType: 'text', name, page: 1, rect: [72, 700 - i * 40, 272, 724 - i * 40] }));
  return (await createFormFields(await d.save(), specs)).bytes;
}
/** The text a field's appearance draws (pdf-lib writes it as hex strings). */
const drawn = (doc, name) => {
  const ops = Buffer.from(decodePDFRawStream(doc.context.lookup(doc.getForm().getTextField(name).acroField.getWidgets()[0].getNormalAppearance())).decode()).toString('latin1');
  return [...ops.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)].map((m) => Buffer.from(m[1], 'hex').toString('latin1')).join(' ');
};

test('Acrobat built-in calculations are recognised', () => {
  assert.deepEqual(parseCalculation('AFSimple_Calculate("SUM", new Array ("Line 1", "Line 2"));'), { type: 'simple', op: 'SUM', fields: ['Line 1', 'Line 2'] });
  assert.deepEqual(parseCalculation('AFSimple_Calculate("AVG", "A, B, C");'), { type: 'simple', op: 'AVG', fields: ['A', 'B', 'C'] });
  assert.equal(parseCalculation('/** BVCALC Qty * Price EVCALC **/ event.value = AFMakeNumber(getField("Qty").value) * AFMakeNumber(getField("Price").value)').type, 'sfn');
  assert.equal(parseCalculation('event.value = this.getField("Subtotal").value * 0.2;').type, 'expr');
  assert.equal(parseCalculation('var f = this.getField("A"); if (f.value > 3) app.alert("hi");').type, 'unsupported');
});

test('formats are recognised', () => {
  assert.deepEqual(parseFormat('AFNumber_Format(2, 0, 0, 0, "$", true);'), { type: 'number', decimals: 2, sepStyle: 0, negStyle: 0, currency: '$', prepend: true });
  assert.deepEqual(parseFormat('AFPercent_Format(1, 0);'), { type: 'percent', decimals: 1, sepStyle: 0 });
  assert.deepEqual(parseFormat('AFDate_FormatEx("dd/mm/yyyy");'), { type: 'date', pattern: 'dd/mm/yyyy' });
  assert.deepEqual(parseFormat('AFSpecial_Format(2);'), { type: 'special', kind: 2 });
});

test('the expression language is arithmetic only; nothing else parses', () => {
  assert.doesNotThrow(() => parseExpression('(Qty * Price) - Discount + Math.round(Tax)', { sfn: true }));
  assert.throws(() => parseExpression('app.launchURL("http://x")', { sfn: false }));
  assert.throws(() => parseExpression('this.getField("A").value; while(1){}', { sfn: false }));
  assert.throws(() => parseExpression('require("fs")', { sfn: false }));
});

test('numbers are read the way Acrobat reads them', () => {
  assert.equal(toNumber('$1,234.50'), 1234.5);
  assert.equal(toNumber('1.234,50 €'), 1234.5);
  assert.equal(toNumber('(12.00)'), -12);
  assert.equal(toNumber(''), 0);
});

test('calculations run in the form order, so totals of totals are right', () => {
  const calcs = {
    Subtotal: { calc: { type: 'sfn', ast: parseExpression('Qty * Price', { sfn: true }) } },
    Tax: { calc: { type: 'expr', ast: parseExpression('this.getField("Subtotal").value * 0.2', { sfn: false }) } },
    Total: { calc: { type: 'simple', op: 'SUM', fields: ['Subtotal', 'Tax'] } },
  };
  const out = recalculate({ Qty: '3', Price: '$2.50' }, calcs, ['Subtotal', 'Tax', 'Total']);
  assert.deepEqual([out.Subtotal, out.Tax, out.Total], ['7.5', '1.5', '9']);
  assert.equal(recalculate({ A: '0.1', B: '0.2' }, { S: { calc: { type: 'simple', op: 'SUM', fields: ['A', 'B'] } } }).S, '0.3');
});

test('values are formatted like Acrobat', () => {
  assert.equal(formatValue('1234.5', { type: 'number', decimals: 2, sepStyle: 0, negStyle: 0, currency: '$', prepend: true }), '$1,234.50');
  assert.equal(formatValue('-1234.5', { type: 'number', decimals: 2, sepStyle: 2, negStyle: 2, currency: ' €', prepend: false }), '(1.234,50 €)');
  assert.equal(formatValue('0.075', { type: 'percent', decimals: 1, sepStyle: 0 }), '7.5%');
  assert.equal(formatValue('2026-03-09', { type: 'date', pattern: 'mmmm d, yyyy' }), 'March 9, 2026');
  assert.equal(formatValue('5551234567', { type: 'special', kind: 2 }), '(555) 123-4567');
  assert.equal(formatValue('123456789', { type: 'special', kind: 3 }), '123-45-6789');
  assert.equal(formatValue('not a date', { type: 'date', pattern: 'mm/dd/yyyy' }), 'not a date');
});

test('calculations written here are the scripts Acrobat writes, and read back', async () => {
  let bytes = await invoiceForm();
  bytes = await setCalculation(bytes, 'Subtotal', { calc: { type: 'sfn', expr: 'Qty * Price' }, format: { type: 'number', decimals: 2, currency: '$' }, readOnly: true });
  bytes = await setCalculation(bytes, 'Total', { calc: { type: 'simple', op: 'SUM', fields: ['Subtotal', 'Tax'] }, format: { type: 'number', decimals: 2, currency: '$' } });
  const { fields, order } = await readCalculations(bytes);
  assert.deepEqual(order, ['Subtotal', 'Total']);
  assert.equal(fields.Subtotal.calc.type, 'sfn');
  assert.equal(fields.Total.calc.op, 'SUM');
  assert.equal(fields.Total.format.currency, '$');
  const doc = await PDFDocument.load(bytes);
  const js = doc.getForm().getField('Subtotal').acroField.dict.lookup(PDFName.of('AA')).lookup(PDFName.of('C')).lookup(PDFName.of('JS'));
  assert.equal(js.decodeText(), '/** BVCALC Qty * Price EVCALC **/ event.value = (AFMakeNumber(getField("Qty").value) * AFMakeNumber(getField("Price").value));');
  assert.equal(doc.getForm().getField('Subtotal').isReadOnly(), true);
  bytes = await setCalculation(bytes, 'Total', { calc: null, format: null });
  assert.deepEqual((await readCalculations(bytes)).order, ['Subtotal'], 'clearing removes it from the order too');
});

test('bad formulas are refused with a clear reason', async () => {
  const bytes = await invoiceForm();
  await assert.rejects(setCalculation(bytes, 'Total', { calc: { type: 'sfn', expr: 'Qty * Nope' } }), /No field called “Nope”/);
  await assert.rejects(setCalculation(bytes, 'Total', { calc: { type: 'simple', op: 'SUM', fields: ['Total', 'Qty'] } }), /itself/);
});

test('filling a form calculates, draws formatted and stores plain values', async () => {
  let bytes = await invoiceForm();
  bytes = await setCalculation(bytes, 'Subtotal', { calc: { type: 'sfn', expr: 'Qty * Price' }, format: { type: 'number', decimals: 2, currency: '$' } });
  bytes = await setCalculation(bytes, 'Due', { format: { type: 'date', pattern: 'mmm d, yyyy' } });
  const res = await fillForm(bytes, { Qty: '4', Price: '12.5', Due: '2026-10-01' });
  assert.equal(res.values.Subtotal, '50');
  const doc = await PDFDocument.load(res.bytes);
  assert.equal(doc.getForm().getTextField('Subtotal').acroField.dict.lookup(PDFName.of('V')).decodeText(), '50', 'stored plain for recalculation');
  assert.match(drawn(doc, 'Subtotal'), /\$50\.00/, 'drawn formatted');
  assert.match(drawn(doc, 'Due'), /Oct 1, 2026/);
});

test('an unsupported script is reported and its field left alone', async () => {
  let bytes = await invoiceForm();
  const doc = await PDFDocument.load(bytes);
  const f = doc.getForm().getTextField('Total');
  f.acroField.dict.set(PDFName.of('AA'), doc.context.obj({ C: { S: 'JavaScript', JS: PDFHexString.fromText('if (this.getField("Qty").value > 10) event.value = "bulk";') } }));
  f.setText('keep me');
  bytes = await doc.save();
  const res = await fillForm(bytes, { Qty: '20' });
  assert.deepEqual(res.unsupported, ['Total']);
  assert.equal(res.values.Total, 'keep me');
});
