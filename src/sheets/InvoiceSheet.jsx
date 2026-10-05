import React, { useMemo, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Field, Input, TextArea, Icon, Select, Checkbox, Callout } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { invoiceHtml, facturXml, embedFacturX, totals } from '../core/invoice.js';
import { deliver, saveBytesAs } from './common.js';
import { todayISO } from '../core/util.js';

const load = () => { try { return JSON.parse(localStorage.getItem('pdfeditor.invoice.seller') || '{}'); } catch { return {}; } };

export default function InvoiceSheet() {
  const tab = useActive();
  const { closeSheet, toast, busy } = useActions('closeSheet', 'toast', 'busy');
  const seller = load();
  const [inv, setInv] = useState({ number: `INV-${new Date().getFullYear()}-001`, date: todayISO(), dueDate: '', currency: '$', taxRate: 0, notes: 'Thank you for your business.', sellerName: seller.name || '', sellerAddress: seller.address || '', buyerName: '', buyerAddress: '', accent: '#2563eb', items: [{ desc: 'Service', qty: 1, price: 100 }] });
  const [eInvoice, setEInvoice] = useState(false);
  const [preview, setPreview] = useState(true);
  const set = (k, v) => setInv((s) => ({ ...s, [k]: v }));
  const item = (i, k, v) => setInv((s) => ({ ...s, items: s.items.map((it, j) => (j === i ? { ...it, [k]: v } : it)) }));
  const t = totals(inv);
  const html = useMemo(() => invoiceHtml(inv), [inv]);
  const run = async (mode) => {
    try {
      localStorage.setItem('pdfeditor.invoice.seller', JSON.stringify({ name: inv.sellerName, address: inv.sellerAddress }));
      let bytes = await busy('Rendering invoice…', async () => new Uint8Array(await window.pdfEditor.htmlToPdf(html, { pageSize: 'A4', margin: 0.6 })));
      if (eInvoice) bytes = await embedFacturX(bytes, facturXml(inv), inv);
      closeSheet();
      await deliver(bytes, { tab, name: `${inv.number}.pdf`, mode, label: 'Invoice' });
      if (eInvoice) toast('Factur-X / ZUGFeRD XML embedded (BASIC profile)', { icon: 'check' });
    } catch (e) { toast(`Invoice failed: ${e.message}`, { error: true }); }
  };
  return (
    <Modal title="Create Invoice" icon="Receipt" onClose={closeSheet} width={1080} tall
      footer={<><Checkbox label="Embed Factur-X / ZUGFeRD e-invoice XML" checked={eInvoice} onChange={setEInvoice} /><Button size="sm" icon="Download" onClick={async () => { const p = await saveBytesAs(new TextEncoder().encode(facturXml(inv)), { defaultPath: `${inv.number}-factur-x.xml`, filters: [{ name: 'XML', extensions: ['xml'] }] }); if (p) toast('XML saved', { icon: 'check' }); }}>XML only</Button><span style={{ flex: 1 }} /><Button onClick={closeSheet}>Cancel</Button><Button icon="Download" onClick={() => run('save')}>Save PDF…</Button><Button variant="primary" icon="FileText" onClick={() => run('newTab')}>Create & open</Button></>}>
      <div className="split-pane" style={{ gridTemplateColumns: preview ? '1fr 1fr' : '1fr' }}>
        <div className="inv-form">
          <div className="grid-3"><Field label="Invoice #"><Input value={inv.number} onChange={(e) => set('number', e.target.value)} /></Field><Field label="Date"><Input type="date" value={inv.date} onChange={(e) => set('date', e.target.value)} /></Field><Field label="Due"><Input type="date" value={inv.dueDate} onChange={(e) => set('dueDate', e.target.value)} /></Field></div>
          <div className="grid-2"><Field label="From (your business)"><Input value={inv.sellerName} onChange={(e) => set('sellerName', e.target.value)} placeholder="Company name" /><TextArea rows={2} value={inv.sellerAddress} onChange={(e) => set('sellerAddress', e.target.value)} placeholder="Address" /></Field><Field label="Bill to"><Input value={inv.buyerName} onChange={(e) => set('buyerName', e.target.value)} placeholder="Client" /><TextArea rows={2} value={inv.buyerAddress} onChange={(e) => set('buyerAddress', e.target.value)} placeholder="Address" /></Field></div>
          <table className="inv-items"><thead><tr><th>Description</th><th>Qty</th><th>Price</th><th>Total</th><th /></tr></thead><tbody>
            {inv.items.map((it, i) => <tr key={i}><td><Input value={it.desc} onChange={(e) => item(i, 'desc', e.target.value)} /></td><td><Input type="number" value={it.qty} onChange={(e) => item(i, 'qty', Number(e.target.value))} /></td><td><Input type="number" value={it.price} onChange={(e) => item(i, 'price', Number(e.target.value))} /></td><td className="n">{inv.currency}{((Number(it.qty) || 0) * (Number(it.price) || 0)).toFixed(2)}</td><td><button className="icon-button" onClick={() => set('items', inv.items.filter((_, j) => j !== i))}><Icon name="X" size={13} /></button></td></tr>)}
          </tbody></table>
          <div className="row"><Button size="sm" icon="Plus" onClick={() => set('items', [...inv.items, { desc: '', qty: 1, price: 0 }])}>Add line</Button><span style={{ flex: 1 }} /><Field inline label="Currency"><Select value={inv.currency} onChange={(v) => set('currency', v)} options={['$', '€', '£', '¥', '₹', 'CHF', 'CAD', 'AUD']} /></Field><Field inline label="Tax %"><Input type="number" value={inv.taxRate} onChange={(e) => set('taxRate', Number(e.target.value))} style={{ width: 70 }} /></Field></div>
          <div className="inv-totals"><span>Subtotal {inv.currency}{t.subtotal.toFixed(2)}</span><span>Tax {inv.currency}{t.tax.toFixed(2)}</span><b>Total {inv.currency}{t.grandTotal.toFixed(2)}</b></div>
          <Field label="Notes"><TextArea rows={2} value={inv.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
          <div className="row"><Field inline label="Accent"><input type="color" value={inv.accent} onChange={(e) => set('accent', e.target.value)} /></Field><Checkbox label="Live preview" checked={preview} onChange={setPreview} /></div>
          {eInvoice && <Callout kind="info">Embeds a Factur-X BASIC CII XML as an associated file with PDF/A-3 XMP metadata — readable by ZUGFeRD-aware accounting software.</Callout>}
        </div>
        {preview && <iframe title="invoice preview" className="md-preview" sandbox="" srcDoc={html} />}
      </div>
    </Modal>
  );
}
