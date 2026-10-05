import React, { useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Icon, Input, Callout } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { setOutline } from '../core/pdfOps.js';
import { pageOp } from '../state/menuActions.js';

const flat = (items, depth = 0) => items.flatMap((it) => [{ title: it.title, page: it.page || 1, depth }, ...flat(it.items || [], depth + 1)]);
const nest = (rows) => { const root = []; const stack = [{ depth: -1, items: root }]; for (const r of rows) { const node = { title: r.title, page: r.page, items: [] }; while (stack.length > 1 && stack.at(-1).depth >= r.depth) stack.pop(); stack.at(-1).items.push(node); stack.push({ depth: r.depth, items: node.items }); } return root; };

export default function BookmarksSheet({ initial }) {
  const tab = useActive();
  const { closeSheet } = useActions('closeSheet');
  const [rows, setRows] = useState(() => initial ? initial.map((b) => ({ ...b, depth: 0 })) : flat(tab.outline || []));
  const upd = (i, p) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const move = (i, d) => setRows((r) => { const c = [...r]; const [x] = c.splice(i, 1); c.splice(Math.max(0, Math.min(c.length, i + d)), 0, x); return c; });
  return (
    <Modal title="Edit Bookmarks (Outline)" icon="ListTree" subtitle="Build the table of contents shown in the Outline panel of every PDF reader." onClose={closeSheet} width={640} tall
      footer={<><Button icon="Plus" onClick={() => setRows((r) => [...r, { title: `Section ${r.length + 1}`, page: tab.page, depth: 0 }])}>Add entry</Button><span style={{ flex: 1 }} /><Button onClick={closeSheet}>Cancel</Button><Button variant="primary" onClick={async () => { closeSheet(); await pageOp('Edit bookmarks', (b) => setOutline(b, nest(rows.filter((r) => r.title.trim())))); }}>Save outline</Button></>}>
      {!rows.length && <Callout kind="info">No bookmarks yet. Add entries, indent them with the arrow buttons, and point each at a page.</Callout>}
      <div className="bm-editor">
        {rows.map((r, i) => (
          <div key={i} className="bm-edit-row" style={{ paddingLeft: r.depth * 18 }}>
            <button onClick={() => upd(i, { depth: Math.max(0, r.depth - 1) })} disabled={!r.depth} title="Outdent"><Icon name="ChevronLeft" size={13} /></button>
            <button onClick={() => upd(i, { depth: Math.min(4, r.depth + 1) })} disabled={i === 0} title="Indent"><Icon name="ChevronRight" size={13} /></button>
            <Input value={r.title} onChange={(e) => upd(i, { title: e.target.value })} />
            <span className="bm-page">p.</span><Input type="number" min={1} max={tab.numPages} value={r.page} onChange={(e) => upd(i, { page: Math.max(1, Math.min(tab.numPages, Number(e.target.value) || 1)) })} style={{ width: 64 }} />
            <button onClick={() => move(i, -1)} disabled={i === 0}><Icon name="ArrowUp" size={13} /></button>
            <button onClick={() => move(i, 1)} disabled={i === rows.length - 1}><Icon name="ArrowDown" size={13} /></button>
            <button onClick={() => setRows((x) => x.filter((_, j) => j !== i))}><Icon name="Trash2" size={13} /></button>
          </div>
        ))}
      </div>
    </Modal>
  );
}
