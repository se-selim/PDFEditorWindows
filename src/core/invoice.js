// Invoice HTML (rendered to PDF by the main process) and Factur-X / ZUGFeRD
// BASIC-profile CII XML embedded as an associated file with XMP metadata.
import { escapeHtml } from './util.js';
import { load, save } from './pdfOps.js';
import { AFRelationship } from 'pdf-lib';
import { buildXmp, setXmp, addOutputIntent, ensureFileId } from './pdfa.js';

/** Factur-X XMP properties, and the PDF/A extension schema that declares them. */
const FX_PROPS = [
  ['DocumentFileName', 'name of the embedded XML invoice file'],
  ['DocumentType', 'INVOICE'],
  ['Version', 'the actual version of the Factur-X XML schema'],
  ['ConformanceLevel', 'the conformance level of the embedded Factur-X data'],
];
const FACTURX_XMP = `  <rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#">
   <fx:DocumentType>INVOICE</fx:DocumentType>
   <fx:DocumentFileName>factur-x.xml</fx:DocumentFileName>
   <fx:Version>1.0</fx:Version>
   <fx:ConformanceLevel>BASIC</fx:ConformanceLevel>
  </rdf:Description>
  <rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">
   <pdfaExtension:schemas><rdf:Bag><rdf:li rdf:parseType="Resource">
    <pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema>
    <pdfaSchema:namespaceURI>urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#</pdfaSchema:namespaceURI>
    <pdfaSchema:prefix>fx</pdfaSchema:prefix>
    <pdfaSchema:property><rdf:Seq>
${FX_PROPS.map(([name, desc]) => `     <rdf:li rdf:parseType="Resource"><pdfaProperty:name>${name}</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>${desc}</pdfaProperty:description></rdf:li>`).join('\n')}
    </rdf:Seq></pdfaSchema:property>
   </rdf:li></rdf:Bag></pdfaExtension:schemas>
  </rdf:Description>`;

/** Parse a yyyy-mm-dd value as a LOCAL date. `new Date('2026-03-01')` is parsed as
 *  UTC midnight, which is the previous day in every negative-offset timezone — and an
 *  invoice dated a day early is a real accounting problem. */
export function parseDateInput(value) {
  if (!value) return new Date();
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value);
}

export function currencyCode(symbol) {
  switch (symbol) { case '$': return 'USD'; case '€': return 'EUR'; case '£': return 'GBP'; case '¥': return 'JPY'; case '₹': return 'INR'; default: return symbol.length === 3 ? symbol.toUpperCase() : 'EUR'; }
}

export function totals(inv) {
  const subtotal = inv.items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.price) || 0), 0);
  const tax = subtotal * (Number(inv.taxRate) || 0) / 100;
  return { subtotal, tax, grandTotal: subtotal + tax };
}

const money = (v) => (Math.round(v * 100) / 100).toFixed(2);

export function invoiceHtml(inv) {
  const { subtotal, tax, grandTotal } = totals(inv);
  const cur = inv.currency || '$';
  const rows = inv.items.map((it) => `<tr><td>${escapeHtml(it.desc || '')}</td><td class="n">${escapeHtml(String(it.qty))}</td><td class="n">${cur}${money(Number(it.price) || 0)}</td><td class="n">${cur}${money((Number(it.qty) || 0) * (Number(it.price) || 0))}</td></tr>`).join('');
  const date = parseDateInput(inv.date);
  const due = inv.dueDate ? parseDateInput(inv.dueDate) : null;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Invoice ${escapeHtml(inv.number)}</title>
<style>
  @page { size: A4; margin: 18mm; }
  body { font-family: 'Segoe UI', Helvetica, Arial, sans-serif; color: #1f2937; font-size: 12.5px; margin: 0; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid ${escapeHtml(inv.accent || '#2563eb')}; padding-bottom: 16px; }
  h1 { margin: 0; font-size: 30px; letter-spacing: 2px; color: ${escapeHtml(inv.accent || '#2563eb')}; }
  .meta { text-align: right; font-size: 12px; color: #4b5563; }
  .meta b { color: #111827; }
  .parties { display: flex; gap: 40px; margin: 26px 0; }
  .party { flex: 1; }
  .party h3 { margin: 0 0 6px; font-size: 11px; text-transform: uppercase; letter-spacing: 1px; color: #6b7280; }
  .party div { white-space: pre-line; line-height: 1.45; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; }
  th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: .6px; color: #6b7280; border-bottom: 1px solid #d1d5db; padding: 8px 6px; }
  td { padding: 9px 6px; border-bottom: 1px solid #f0f1f3; }
  td.n, th.n { text-align: right; white-space: nowrap; }
  .totals { margin-left: auto; width: 260px; margin-top: 14px; }
  .totals div { display: flex; justify-content: space-between; padding: 6px 6px; }
  .totals .grand { border-top: 2px solid #111827; font-weight: 700; font-size: 15px; margin-top: 4px; }
  .notes { margin-top: 34px; color: #4b5563; white-space: pre-line; font-size: 12px; border-top: 1px solid #e5e7eb; padding-top: 12px; }
  .foot { margin-top: 40px; font-size: 10.5px; color: #9ca3af; }
</style></head><body>
<div class="top"><div><h1>INVOICE</h1><div style="margin-top:6px;color:#374151;font-weight:600">${escapeHtml(inv.sellerName || '')}</div></div>
<div class="meta"><div>Invoice <b>${escapeHtml(inv.number)}</b></div><div>Date <b>${date.toLocaleDateString()}</b></div>${due ? `<div>Due <b>${due.toLocaleDateString()}</b></div>` : ''}</div></div>
<div class="parties"><div class="party"><h3>From</h3><div><b>${escapeHtml(inv.sellerName || '')}</b>\n${escapeHtml(inv.sellerAddress || '')}</div></div>
<div class="party"><h3>Bill to</h3><div><b>${escapeHtml(inv.buyerName || '')}</b>\n${escapeHtml(inv.buyerAddress || '')}</div></div></div>
<table><thead><tr><th>Description</th><th class="n">Qty</th><th class="n">Unit price</th><th class="n">Amount</th></tr></thead><tbody>${rows}</tbody></table>
<div class="totals"><div><span>Subtotal</span><span>${cur}${money(subtotal)}</span></div><div><span>Tax (${escapeHtml(String(inv.taxRate || 0))}%)</span><span>${cur}${money(tax)}</span></div><div class="grand"><span>Total</span><span>${cur}${money(grandTotal)}</span></div></div>
${inv.notes ? `<div class="notes">${escapeHtml(inv.notes)}</div>` : ''}
<div class="foot">Generated with SKPdfEditor</div>
</body></html>`;
}

export function facturXml(inv) {
  const { subtotal, tax, grandTotal } = totals(inv);
  const cur = currencyCode(inv.currency || '$');
  const d = parseDateInput(inv.date);
  const issue = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const rate = money(Number(inv.taxRate) || 0);
  const lines = inv.items.map((it, i) => `    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument><ram:LineID>${i + 1}</ram:LineID></ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct><ram:Name>${esc(it.desc || `Item ${i + 1}`)}</ram:Name></ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>${money(Number(it.price) || 0)}</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="C62">${money(Number(it.qty) || 0)}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement>
        <ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>${rate}</ram:RateApplicablePercent></ram:ApplicableTradeTax>
        <ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>${money((Number(it.qty) || 0) * (Number(it.price) || 0))}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation>
      </ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument><ram:ID>${esc(inv.number)}</ram:ID><ram:TypeCode>380</ram:TypeCode><ram:IssueDateTime><udt:DateTimeString format="102">${issue}</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
${lines}
    <ram:ApplicableHeaderTradeAgreement>
      <ram:SellerTradeParty><ram:Name>${esc(inv.sellerName)}</ram:Name><ram:PostalTradeAddress><ram:LineOne>${esc(inv.sellerAddress)}</ram:LineOne></ram:PostalTradeAddress></ram:SellerTradeParty>
      <ram:BuyerTradeParty><ram:Name>${esc(inv.buyerName)}</ram:Name><ram:PostalTradeAddress><ram:LineOne>${esc(inv.buyerAddress)}</ram:LineOne></ram:PostalTradeAddress></ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery/>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>${cur}</ram:InvoiceCurrencyCode>
      <ram:ApplicableTradeTax><ram:CalculatedAmount>${money(tax)}</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode><ram:BasisAmount>${money(subtotal)}</ram:BasisAmount><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>${rate}</ram:RateApplicablePercent></ram:ApplicableTradeTax>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:LineTotalAmount>${money(subtotal)}</ram:LineTotalAmount><ram:TaxBasisTotalAmount>${money(subtotal)}</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount currencyID="${cur}">${money(tax)}</ram:TaxTotalAmount><ram:GrandTotalAmount>${money(grandTotal)}</ram:GrandTotalAmount><ram:DuePayableAmount>${money(grandTotal)}</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>
`;
}

/** Embed Factur-X XML into a PDF (associated file + XMP), no qpdf required. */
export async function embedFacturX(pdfBytes, xml, inv) {
  const doc = await load(pdfBytes);
  const xmlBytes = new TextEncoder().encode(xml);
  await doc.attach(xmlBytes, 'factur-x.xml', { mimeType: 'text/xml', description: 'Factur-X invoice (ZUGFeRD)', creationDate: new Date(), modificationDate: new Date(), afRelationship: AFRelationship.Alternative });
  // PDF/A-3b needs Info and XMP to agree, an output intent and a file ID; the
  // fx: properties Factur-X adds must also be declared in an extension schema,
  // or validators reject them as unknown XMP.
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  const title = `Invoice ${inv.number}`;
  const subject = 'Factur-X / ZUGFeRD electronic invoice';
  const producer = 'SKPdfEditor';
  doc.setTitle(title);
  doc.setSubject(subject);
  doc.setProducer(producer);
  doc.setCreationDate(now);
  doc.setModificationDate(now);
  const creator = doc.getCreator() || '';
  setXmp(doc, buildXmp({
    part: 3, conformance: 'B', title, subject, producer, creator, created: now, modified: now,
    extra: FACTURX_XMP,
  }));
  addOutputIntent(doc);
  ensureFileId(doc);
  return save(doc, { useObjectStreams: false });
}
