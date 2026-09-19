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
