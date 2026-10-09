// Invoice arithmetic and Factur-X XML shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import { totals, currencyCode, facturXml, invoiceHtml } from '../src/core/invoice.js';

const inv = {
  number: 'INV-7', date: '2026-03-01', currency: '€', taxRate: 19, notes: '',
  sellerName: 'ACME & Co', sellerAddress: 'Street 1', buyerName: 'Buyer <Ltd>', buyerAddress: 'Road 2',
  items: [{ desc: 'Design', qty: 2, price: 100 }, { desc: 'Hosting', qty: 12, price: 9.5 }],
};

test('totals add lines then apply tax', () => {
  const t = totals(inv);
  assert.equal(t.subtotal, 314);
  assert.equal(Math.round(t.tax * 100) / 100, 59.66);
  assert.equal(Math.round(t.grandTotal * 100) / 100, 373.66);
});

test('currency symbols map to ISO codes', () => {
  assert.equal(currencyCode('€'), 'EUR');
  assert.equal(currencyCode('$'), 'USD');
  assert.equal(currencyCode('£'), 'GBP');
  assert.equal(currencyCode('SEK'), 'SEK', 'a three-letter code passes through');
  assert.equal(currencyCode('?'), 'EUR', 'unknown symbols fall back to EUR');
});

test('Factur-X XML carries the BASIC profile, totals and one line per item', () => {
  const xml = facturXml(inv);
  assert.match(xml, /urn:factur-x\.eu:1p0:basic/);
  assert.match(xml, /<ram:ID>INV-7<\/ram:ID>/);
  assert.match(xml, /<udt:DateTimeString format="102">20260301<\/udt:DateTimeString>/);
  assert.match(xml, /<ram:GrandTotalAmount>373\.66<\/ram:GrandTotalAmount>/);
  assert.match(xml, /<ram:InvoiceCurrencyCode>EUR<\/ram:InvoiceCurrencyCode>/);
  assert.equal(xml.match(/<ram:IncludedSupplyChainTradeLineItem>/g).length, 2);
  assert.match(xml, /ACME &amp; Co/, 'XML special characters are escaped');
});

test('invoice HTML escapes user content', () => {
  const html = invoiceHtml(inv);
  assert.match(html, /Buyer &lt;Ltd&gt;/);
  assert.doesNotMatch(html, /Buyer <Ltd>/);
});

// ── the Factur-X PDF is a PDF/A-3b document ─────────────────────────────────

async function facturXPdf() {
  const { PDFDocument, rgb } = await import('pdf-lib');
  const { embedFacturX } = await import('../src/core/invoice.js');
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]).drawRectangle({ x: 40, y: 700, width: 200, height: 40, color: rgb(0, 0, 0) });
  return embedFacturX(Buffer.from(await doc.save()), facturXml(inv), inv);
}

test('the Factur-X invoice passes the PDF/A-3 structural checks', async () => {
  const { inventory, judge, STATUS } = await import('../src/core/preflight.js');
  const report = judge(await inventory(await facturXPdf()), 'pdfa');
  const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
  for (const id of ['outputIntent', 'pdfaId', 'xmpFilter', 'fileId', 'javascript', 'encryption']) {
    assert.equal(byId[id].status, STATUS.pass, `${id}: ${byId[id].detail}`);
  }
  assert.match(byId.pdfaId.detail, /PDF\/A-3b/);
});

test('the Factur-X XMP declares its fx: properties in an extension schema', async () => {
  const { PDFDocument, PDFName } = await import('pdf-lib');
  const doc = await PDFDocument.load(await facturXPdf(), { updateMetadata: false });
  const xmp = new TextDecoder().decode(doc.catalog.lookup(PDFName.of('Metadata')).getContents());
  assert.match(xmp, /<fx:DocumentFileName>factur-x\.xml<\/fx:DocumentFileName>/);
  assert.match(xmp, /<pdfaSchema:namespaceURI>urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#<\/pdfaSchema:namespaceURI>/);
  for (const name of ['DocumentFileName', 'DocumentType', 'Version', 'ConformanceLevel']) {
    assert.match(xmp, new RegExp(`<pdfaProperty:name>${name}</pdfaProperty:name>`), `${name} is declared`);
  }
  // Info and XMP must agree
  assert.equal(doc.getSubject(), 'Factur-X / ZUGFeRD electronic invoice');
  assert.match(xmp, /<dc:description><rdf:Alt><rdf:li xml:lang="x-default">Factur-X \/ ZUGFeRD electronic invoice<\/rdf:li>/);
  assert.equal(doc.getProducer(), 'SKPdfEditor');
  assert.match(xmp, /<pdf:Producer>SKPdfEditor<\/pdf:Producer>/);
  assert.match(xmp, /<rdf:li xml:lang="x-default">Invoice INV-7<\/rdf:li>/);
});

test('the invoice XML travels as an associated file', async () => {
  const { PDFDocument, PDFName, PDFArray, PDFDict } = await import('pdf-lib');
  const doc = await PDFDocument.load(await facturXPdf());
  const af = doc.catalog.lookup(PDFName.of('AF'), PDFArray);
  assert.ok(af && af.size() === 1, 'the catalog lists the associated file');
  const spec = doc.context.lookup(af.get(0), PDFDict);
  assert.equal(spec.get(PDFName.of('AFRelationship')).asString(), '/Alternative');
});
