import React, { useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Checkbox, Slider, Icon } from '../components/ui.jsx';
import { useActions } from '../state/store.js';
import { api } from './common.js';

function generate({ length, upper, lower, digits, symbols, ambiguous }) {
  let set = '';
  const U = 'ABCDEFGHJKLMNPQRSTUVWXYZ' + (ambiguous ? '' : 'IO'), L = 'abcdefghjkmnpqrstuvwxyz' + (ambiguous ? '' : 'ilo'), D = '23456789' + (ambiguous ? '' : '01'), S = '!@#$%^&*()-_=+[]{};:,.?/~';
  if (upper) set += U; if (lower) set += L; if (digits) set += D; if (symbols) set += S;
  if (!set) set = L;
  const out = []; const rnd = new Uint32Array(length); crypto.getRandomValues(rnd);
  for (let i = 0; i < length; i++) out.push(set[rnd[i] % set.length]);
  return out.join('');
}
function strength(pw) { let classes = 0; if (/[a-z]/.test(pw)) classes++; if (/[A-Z]/.test(pw)) classes++; if (/\d/.test(pw)) classes++; if (/[^\w]/.test(pw)) classes++; const bits = pw.length * Math.log2(Math.max(2, classes * 24)); return bits < 40 ? [1, 'Weak'] : bits < 64 ? [2, 'Fair'] : bits < 90 ? [3, 'Strong'] : [4, 'Very strong']; }

export default function PasswordGenSheet() {
  const { closeSheet, toast } = useActions('closeSheet', 'toast');
  const [o, setO] = useState({ length: 16, upper: true, lower: true, digits: true, symbols: true, ambiguous: true });
  const [pw, setPw] = useState('');
  useEffect(() => setPw(generate(o)), [o]);
  const [lvl, label] = strength(pw);
  return (
    <Modal title="Password Generator" icon="KeyRound" subtitle="Cryptographically secure (crypto.getRandomValues). Nothing is stored." onClose={closeSheet} width={520}
      footer={<><Button onClick={closeSheet}>Close</Button><Button icon="RefreshCw" onClick={() => setPw(generate(o))}>Regenerate</Button><Button variant="primary" icon="Copy" onClick={async () => { await api().clipboardWriteText(pw); toast('Password copied', { icon: 'check' }); }}>Copy</Button></>}>
      <div className="pw-box"><code>{pw}</code></div>
      <div className={`strength s${lvl}`}><span /><span /><span /><span /><b>{label}</b></div>
      <Slider label="Length" min={8} max={64} step={1} value={o.length} onChange={(v) => setO({ ...o, length: v })} format={(v) => `${v} characters`} />
      <div className="grid-2">
        <Checkbox label="Uppercase (A–Z)" checked={o.upper} onChange={(v) => setO({ ...o, upper: v })} /><Checkbox label="Lowercase (a–z)" checked={o.lower} onChange={(v) => setO({ ...o, lower: v })} />
        <Checkbox label="Digits (0–9)" checked={o.digits} onChange={(v) => setO({ ...o, digits: v })} /><Checkbox label="Symbols (!@#…)" checked={o.symbols} onChange={(v) => setO({ ...o, symbols: v })} />
      </div>
      <Checkbox label="Avoid ambiguous characters (0/O, 1/l/I)" checked={o.ambiguous} onChange={(v) => setO({ ...o, ambiguous: v })} />
    </Modal>
  );
}
