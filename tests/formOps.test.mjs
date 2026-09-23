// Form authoring: creating fields, editing them and setting tab order.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFArray, PDFDict, PDFString, PDFHexString, StandardFonts, decodePDFRawStream } from 'pdf-lib';
import {
  createFormFields, listFieldsDetailed, deleteFormFields, renameFormField,
  updateFormField, setTabOrder, detectFieldCandidates, uniqueFieldName, FIELD_TYPES, parseDA, withDA,
} from '../src/core/formOps.js';
import { listFormFields, setFormFields } from '../src/core/pdfOps.js';

async function blankPdf(pages = 1) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([612, 792]);
    p.drawText(`Page ${i + 1}`, { x: 50, y: 750, size: 12, font });
  }
  return doc.save();
}

const at = (y, name, fieldType = 'text', extra = {}) => ({ fieldType, name, page: 1, rect: [60, y, 300, y + 22], ...extra });

test('every declared field type can be created and read back', async () => {
  const base = await blankPdf();
  const { bytes, created, skipped } = await createFormFields(base, [
    at(700, 'FullName', 'text'),
    at(660, 'Subscribe', 'checkbox'),
    at(620, 'Country', 'dropdown', { options: ['UK', 'US', 'BD'] }),
    at(580, 'Languages', 'list', { options: ['EN', 'BN'], multi: true }),
    at(540, 'SignHere', 'signature'),
    at(500, 'Submit', 'button', { label: 'Send' }),
  ]);
  assert.deepEqual(skipped, []);
  assert.equal(created, 6);

  const fields = await listFieldsDetailed(bytes);
  const byName = Object.fromEntries(fields.map((f) => [f.name, f]));
  assert.equal(byName.FullName.type, 'text');
  assert.equal(byName.Subscribe.type, 'checkbox');
  assert.equal(byName.Country.type, 'dropdown');
  assert.deepEqual(byName.Country.options, ['UK', 'US', 'BD']);
  assert.equal(byName.Languages.type, 'list');
  assert.equal(byName.SignHere.type, 'signature');
  assert.equal(byName.Submit.type, 'button');

  // the declared type list and what we can actually build stay in step
  for (const [id] of FIELD_TYPES) {
    assert.ok(id === 'radio' || fields.some((f) => f.type === id), `${id} was not created`);
  }
});

test('a field records the page and rectangle it was drawn on', async () => {
  const base = await blankPdf(3);
  const { bytes } = await createFormFields(base, [
    { fieldType: 'text', name: 'OnPageThree', page: 3, rect: [100, 200, 320, 224] },
  ]);
  const [f] = await listFieldsDetailed(bytes);
  assert.equal(f.page, 3);
  assert.deepEqual(f.rect.map(Math.round), [100, 200, 320, 224]);
});

test('radio buttons sharing a name become one group with one option each', async () => {
  const base = await blankPdf();
  const { bytes, skipped } = await createFormFields(base, [
    { fieldType: 'radio', name: 'Size', exportValue: 'Small', page: 1, rect: [60, 700, 76, 716] },
    { fieldType: 'radio', name: 'Size', exportValue: 'Large', page: 1, rect: [60, 670, 76, 686] },
  ]);
  assert.deepEqual(skipped, []);
  const fields = await listFieldsDetailed(bytes);
  const group = fields.filter((f) => f.type === 'radio');
  assert.equal(group.length, 1, 'one group, not two fields');
  assert.deepEqual(group[0].options, ['Small', 'Large']);
  assert.equal(group[0].widgets.length, 2, 'two buttons on the page');
});

test('a duplicate name is reported rather than silently dropped or overwritten', async () => {
  const base = await blankPdf();
  const first = await createFormFields(base, [at(700, 'Email')]);
  const second = await createFormFields(first.bytes, [at(600, 'Email')]);
  assert.equal(second.created, 0);
  assert.equal(second.skipped.length, 1);
  assert.match(second.skipped[0].reason, /already exists/i);
  assert.equal((await listFieldsDetailed(second.bytes)).length, 1);
});

test('required, read-only and tooltip survive a round trip', async () => {
  const base = await blankPdf();
  const { bytes } = await createFormFields(base, [
    at(700, 'Mandatory', 'text', { required: true, tooltip: 'You must fill this in' }),
    at(660, 'Locked', 'text', { readOnly: true }),
  ]);
  const byName = Object.fromEntries((await listFieldsDetailed(bytes)).map((f) => [f.name, f]));
  assert.equal(byName.Mandatory.required, true);
  assert.equal(byName.Mandatory.tooltip, 'You must fill this in');
  assert.equal(byName.Locked.readOnly, true);
  assert.equal(byName.Locked.required, false);
});

test('fields we author can then be filled by the existing form filler', async () => {
  const base = await blankPdf();
  const { bytes } = await createFormFields(base, [
    at(700, 'FullName', 'text'),
    at(660, 'Subscribe', 'checkbox'),
    at(620, 'Country', 'dropdown', { options: ['UK', 'US'] }),
  ]);
  const filled = await setFormFields(bytes, { FullName: 'Ada Lovelace', Subscribe: true, Country: 'UK' });
  const byName = Object.fromEntries((await listFormFields(filled)).map((f) => [f.name, f]));
  assert.equal(byName.FullName.value, 'Ada Lovelace');
  assert.equal(byName.Subscribe.value, true);
  assert.equal(byName.Country.value, 'UK');
});

test('fields can be renamed, and a clash is refused', async () => {
  const base = await blankPdf();
  const { bytes } = await createFormFields(base, [at(700, 'Old'), at(660, 'Other')]);
  const renamed = await renameFormField(bytes, 'Old', 'New');
  const names = (await listFieldsDetailed(renamed)).map((f) => f.name).sort();
  assert.deepEqual(names, ['New', 'Other']);
  await assert.rejects(() => renameFormField(renamed, 'New', 'Other'), /already exists/i);
});

test('field properties can be changed after the fact', async () => {
  const base = await blankPdf();
  const { bytes } = await createFormFields(base, [at(700, 'Notes', 'text')]);
  const updated = await updateFormField(bytes, 'Notes', { required: true, multiline: true, tooltip: 'Any extra detail' });
  const [f] = await listFieldsDetailed(updated);
  assert.equal(f.required, true);
  assert.equal(f.tooltip, 'Any extra detail');
  const [filler] = await listFormFields(updated);
  assert.equal(filler.multiline, true);
});

test('deleting a field removes it', async () => {
  const base = await blankPdf();
  const { bytes } = await createFormFields(base, [at(700, 'Keep'), at(660, 'Remove')]);
  const { bytes: out, removed } = await deleteFormFields(bytes, ['Remove']);
  assert.equal(removed, 1);
  assert.deepEqual((await listFieldsDetailed(out)).map((f) => f.name), ['Keep']);
});

test('tab order rewrites the page annotation order readers walk', async () => {
  const base = await blankPdf();
  const { bytes } = await createFormFields(base, [at(700, 'Third'), at(660, 'First'), at(620, 'Second')]);

  // pdf-lib keeps the field name on a parent dict, so walk up from each widget
  const annotNames = async (b) => {
    const doc = await PDFDocument.load(b);
    const page = doc.getPages()[0];
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    return annots.asArray().map((ref) => {
      let d = doc.context.lookup(ref);
      for (let i = 0; d && i < 8; i++) {
        const t = d.lookupMaybe?.(PDFName.of('T'), PDFString, PDFHexString);
        if (t) return t.decodeText();
        d = d.lookupMaybe?.(PDFName.of('Parent'), PDFDict);
      }
      return null;
    });
  };

  assert.deepEqual(await annotNames(bytes), ['Third', 'First', 'Second'], 'drawing order to begin with');

  const reordered = await setTabOrder(bytes, 0, ['First', 'Second', 'Third']);
  assert.deepEqual(await annotNames(reordered), ['First', 'Second', 'Third']);

  const doc = await PDFDocument.load(reordered);
  assert.equal(doc.getPages()[0].node.get(PDFName.of('Tabs'))?.asString?.(), '/S', 'the page opts into annotation-order tabbing');
});

test('unique names skip the ones already taken', () => {
  assert.equal(uniqueFieldName('text', []), 'Text1');
  assert.equal(uniqueFieldName('text', ['Text1', 'Text2']), 'Text3');
  assert.equal(uniqueFieldName('checkbox', new Set(['Check1'])), 'Check2');
});

test('auto-detect finds underscore fill-in lines and keeps their label', () => {
  const found = detectFieldCandidates([
    { text: 'Full name: ____________________', x: 50, y: 700, width: 300, height: 11 },
    { text: 'No fields on this line at all', x: 50, y: 660, width: 300, height: 11 },
    // two fields on one row, separated by a single space
    { text: 'City: __________ Postcode: ________', x: 50, y: 620, width: 340, height: 11 },
  ]);
  assert.equal(found.length, 3);
  assert.equal(found[0].label, 'Full name');
  assert.ok(found[0].rect[0] > 50, 'the box starts after the label, not at the line start');
  assert.deepEqual(found.slice(1).map((f) => f.label), ['City', 'Postcode'],
    'the second label starts after the first fill-in line, not at the start of the row');
  for (const f of found) assert.equal(f.fieldType, 'text');
});

test('auto-detect ignores runs too short to be a field', () => {
  const found = detectFieldCandidates([{ text: 'a ____ b', x: 0, y: 0, width: 40, height: 10 }], { minWidth: 40 });
  assert.deepEqual(found, []);
});

test('default appearance strings are parsed and rewritten without losing the font', () => {
  assert.deepEqual(parseDA('/Helv 12 Tf 0 0 1 rg'), { fontSize: 12, textColor: '#0000ff' });
  assert.deepEqual(parseDA('/TiRo 0 Tf 0.5 g'), { fontSize: 0, textColor: '#808080' });
  assert.equal(withDA('/TiRo 10 Tf 0 g', { fontSize: 14 }), '/TiRo 14 Tf 0 g');
  assert.equal(withDA('/TiRo 10 Tf 0 g', { textColor: '#ff0000' }), '/TiRo 10 Tf 1 0 0 rg');
  assert.equal(withDA('/Helv 9 Tf 0 0 0 rg', { fontSize: 0, textColor: '#00ff00' }), '/Helv 0 Tf 0 1 0 rg');
});

test('field appearance is read back and can be changed', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  const base = await doc.save();
  const made = await createFormFields(base, [{ fieldType: 'text', name: 'Styled', page: 1, rect: [72, 600, 272, 624], borderColor: '#ff0000', backgroundColor: '#ffffcc', fontSize: 11 }]);
  let [f] = await listFieldsDetailed(made.bytes);
  assert.equal(f.appearance.borderColor, '#ff0000');
  assert.equal(f.appearance.backgroundColor, '#ffffcc');
  assert.equal(f.appearance.fontSize, 11);
  assert.equal(f.multiline, false);
  assert.equal(f.align, 'left');

  const changed = await updateFormField(made.bytes, 'Styled', { appearance: { borderColor: '#0000ff', backgroundColor: null, borderWidth: 2, fontSize: 16, textColor: '#008000' } });
  [f] = await listFieldsDetailed(changed);
  assert.equal(f.appearance.borderColor, '#0000ff');
  assert.equal(f.appearance.backgroundColor, null);
  assert.equal(f.appearance.borderWidth, 2);
  assert.equal(f.appearance.fontSize, 16);
  assert.equal(f.appearance.textColor, '#008000');

  // the drawn appearance follows: blue stroke, no yellow fill
  const out = await PDFDocument.load(changed);
  const widget = out.getForm().getTextField('Styled').acroField.getWidgets()[0];
  const ap = out.context.lookup(widget.getNormalAppearance());
  const stream = new TextDecoder('latin1').decode(decodePDFRawStream(ap).decode());
  assert.match(stream, /0 0 1 RG/);
  assert.doesNotMatch(stream, /1 1 0\.8\d* rg/);
});
