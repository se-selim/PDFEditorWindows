import React, { useCallback, useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { Button, Callout, Checkbox, Empty, Field, Icon, Input, Select, Tabs } from '../components/ui.jsx';
import { useActive, useActions } from '../state/store.js';
import { api, deliver, st, suggestName } from './common.js';

// Where the visible signature sits on the page, as [x, y] fractions of the page box.
const ANCHORS = [
  ['bottom-left', 'Bottom left'], ['bottom-center', 'Bottom centre'], ['bottom-right', 'Bottom right'],
  ['middle-left', 'Middle left'], ['middle-center', 'Middle centre'], ['middle-right', 'Middle right'],
  ['top-left', 'Top left'], ['top-center', 'Top centre'], ['top-right', 'Top right'],
];

// Public RFC 3161 timestamp authorities. Only a hash of the signature is sent.
const TSAS = [
  ['http://timestamp.digicert.com', 'DigiCert'],
  ['http://timestamp.sectigo.com', 'Sectigo'],
  ['http://timestamp.globalsign.com/tsa/r6advanced1', 'GlobalSign'],
  ['custom', 'Other…'],
];

const loadSavedSignatures = () => { try { return JSON.parse(localStorage.getItem('pdfeditor.signatures') || '[]'); } catch { return []; } };
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString() : '—');

/** Turn an anchor + size into a PDF-space rect on a page of the given size. */
function anchorRect(anchor, pageW, pageH, w, h, margin) {
  const [vert, horiz] = anchor.split('-');
  const x = horiz === 'left' ? margin : horiz === 'right' ? pageW - margin - w : (pageW - w) / 2;
  const y = vert === 'bottom' ? margin : vert === 'top' ? pageH - margin - h : (pageH - h) / 2;
  return [x, y, x + w, y + h].map((n) => Math.round(n * 100) / 100);
}

const dataUrlToBytes = (dataUrl) => {
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

function StatusRow({ ok, warn, children }) {
  const icon = ok ? 'CircleCheck' : warn ? 'TriangleAlert' : 'CircleX';
  const cls = ok ? 'ok' : warn ? 'warn' : 'bad';
  return <div className={`sig-status ${cls}`}><Icon name={icon} size={14} />{children}</div>;
}

const REVOCATION_TEXT = {
  good: 'Not revoked — confirmed online by the certificate authority',
  revoked: 'A certificate in the chain was REVOKED before this signature was made',
  revokedLater: 'A certificate was revoked after this document was signed',
  incomplete: 'Revocation could not be fully confirmed',
};

function RevocationCheck({ bytes, index }) {
  const [state, setState] = useState(null);   // null | 'checking' | result
  const run = async () => {
    setState('checking');
    try { setState(await api().signRevocation(bytes, index)); }
    catch (e) { setState({ status: 'incomplete', checks: [{ name: 'Check', status: 'error', detail: String(e.message || e).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '') }] }); }
  };
  if (!state || state === 'checking') {
    return (
      <div className="sig-revoke">
        <Button size="sm" icon="Globe" onClick={run} loading={state === 'checking'}>Check revocation online</Button>
        <small>Asks the certificate authority’s server whether the certificate was revoked. That server learns which certificate is being checked.</small>
      </div>
    );
  }
  return (
    <>
      <StatusRow ok={state.status === 'good'} warn={state.status === 'incomplete' || state.status === 'revokedLater'}>{REVOCATION_TEXT[state.status] || state.status}</StatusRow>
      <ul className="sig-checks">
        {state.checks.map((c, i) => (
          <li key={i}><b>{c.name}</b>: {c.status}{c.revokedAt ? ` on ${fmtDate(c.revokedAt)}` : ''}{c.detail ? ` — ${c.detail}` : ''}</li>
        ))}
      </ul>
    </>
  );
}

function SignatureCard({ s, bytes }) {
  const cert = s.certificate;
  const trust = s.trust;
  const trusted = s.documentUnmodified && s.signatureValid && s.coversWholeDocument && trust?.status === 'trusted';
  return (
    <div className="sig-card">
      <div className="sig-card-head">
        <Icon name={trusted ? 'ShieldCheck' : 'ShieldAlert'} size={18} />
        <div>
          <strong>{s.name || cert?.commonName || 'Unknown signer'}</strong>
          <small>{fmtDate(s.signingTime)}{s.timeSource === 'timestamp' ? ' (trusted timestamp)' : ''}{s.subFilter ? ` · ${s.subFilter}` : ''}</small>
        </div>
      </div>
      {s.kind === 'timestamp'
        ? <StatusRow ok={s.signatureValid}>{s.signatureValid ? 'Document timestamp is valid — the document existed in this form at the time shown' : `Document timestamp is not valid — ${s.error}`}</StatusRow>
        : <StatusRow ok={s.signatureValid}>{s.signatureValid ? 'Signature is cryptographically valid' : 'Signature could not be validated'}</StatusRow>}
      {s.kind !== 'timestamp' && (s.timestamp
        ? <StatusRow ok={s.timestamp.valid && s.timestamp.trusted} warn={s.timestamp.valid && !s.timestamp.trusted}>
          {s.timestamp.valid
            ? `Timestamped by ${s.timestamp.tsa} on ${fmtDate(s.timestamp.time)}${s.timestamp.trusted ? '' : ` — authority not trusted: ${s.timestamp.trustReason}`}`
            : `Timestamp is not valid — ${s.timestamp.reason}`}
        </StatusRow>
        : <StatusRow warn>No trusted timestamp — the signing time is the one the signer’s computer claimed</StatusRow>)}
      <StatusRow ok={s.documentUnmodified}>{s.documentUnmodified ? 'Document has not been modified since signing' : 'Document HAS been modified since it was signed'}</StatusRow>
      <StatusRow ok={s.coversWholeDocument} warn={!s.coversWholeDocument}>
        {s.coversWholeDocument ? 'Signature covers the whole file' : `Signature covers only ${s.bytesSigned} of ${s.bytesTotal} bytes — content was added afterwards`}
      </StatusRow>
      {cert && <StatusRow ok={!s.certExpiredAtCheck} warn={s.certExpiredAtCheck}>
        {s.certExpiredAtCheck ? 'Certificate has expired since' : 'Certificate is within its validity period'} ({fmtDate(cert.validFrom)} → {fmtDate(cert.validTo)})
      </StatusRow>}
      {trust && <StatusRow ok={trust.status === 'trusted'} warn={trust.status !== 'trusted'}>
        {trust.status === 'trusted' ? 'Signer’s identity is vouched for by a trusted authority' : 'Signer’s identity is not verified'} — {trust.reason}
      </StatusRow>}
      {trust?.chain?.length > 1 && (
        <ol className="sig-chain">{trust.chain.map((c, i) => <li key={i}>{c.commonName}{i === trust.chain.length - 1 && trust.anchor ? ' (trusted root)' : ''}</li>)}</ol>
      )}
      {trust?.chain?.length > 1 && <RevocationCheck bytes={bytes} index={s.index} />}
      {cert && <dl className="sig-meta">
        <dt>Subject</dt><dd>{cert.subject}</dd>
        <dt>Issuer</dt><dd>{cert.issuer}{cert.selfSigned ? ' (self-signed)' : ''}</dd>
        {s.reason && <><dt>Reason</dt><dd>{s.reason}</dd></>}
        {s.location && <><dt>Location</dt><dd>{s.location}</dd></>}
        <dt>Digest</dt><dd>{s.digestAlgorithm}</dd>
      </dl>}
      {s.error && <Callout kind="error">{s.error}</Callout>}
    </div>
  );
}

export default function DigitalSignSheet({ mode: initialMode = 'sign' }) {
  const tab = useActive();
  const { closeSheet, toast, busy } = useActions('closeSheet', 'toast', 'busy');
  const [mode, setMode] = useState(initialMode);

  // certificate
  const [p12Path, setP12Path] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [cert, setCert] = useState(null);
  const [certError, setCertError] = useState('');
  const [unlocking, setUnlocking] = useState(false);

  // signature details
  const [reason, setReason] = useState('I approve this document');
  const [location, setLocation] = useState('');
  const [contact, setContact] = useState('');
  const [pades, setPades] = useState(true);
  const [useTsa, setUseTsa] = useState(false);
  const [tsa, setTsa] = useState(TSAS[0][0]);
  const [customTsa, setCustomTsa] = useState('');
  const [visible, setVisible] = useState(true);
  const [page, setPage] = useState(tab?.page || 1);
  const [anchor, setAnchor] = useState('bottom-right');
  const [width, setWidth] = useState(220);
  const [height, setHeight] = useState(80);
  const [useSavedImage, setUseSavedImage] = useState(true);
  const [target, setTarget] = useState('save');

  // verification
  const [sigs, setSigs] = useState(null);
  const [checking, setChecking] = useState(false);

  const saved = loadSavedSignatures();
  const savedImage = saved[0] || null;

  const runVerify = useCallback(async () => {
    if (!tab?.bytes) return;
    setChecking(true);
    try { setSigs(await api().signVerify(tab.bytes)); }
    catch (e) { toast(`Could not read signatures: ${e.message}`, { error: true }); setSigs([]); }
    finally { setChecking(false); }
  }, [tab?.bytes, toast]);

  useEffect(() => { if (mode === 'verify' && sigs === null) runVerify(); }, [mode, sigs, runVerify]);

  const pickCert = async () => {
    const [p] = (await api().openFiles({ kind: 'certificate', title: 'Choose a digital ID (.pfx / .p12)' })) || [];
    if (!p) return;
    setP12Path(p); setCert(null); setCertError('');
  };

  const unlock = async () => {
    if (!p12Path) return;
    setUnlocking(true); setCertError('');
    try {
      const info = await api().signCertInfo(p12Path, passphrase);
      setCert(info);
      if (!location && info.organization) setLocation(info.organization);
      if (!contact && info.email) setContact(info.email);
    } catch (e) {
      setCert(null);
      setCertError(String(e.message || e).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, ''));
    } finally { setUnlocking(false); }
  };

  const doSign = async (replaceExisting = false) => {
    if (!cert || !tab?.pdf) return;
    const s = st();
    try {
      const result = await busy('Signing…', async () => {
        // pending annotations are burnt in first, so they are inside what gets signed
        const base = await s.exportBytes(tab.id);
        const pg = await tab.pdf.getPage(Math.min(Math.max(1, page), tab.numPages));
        const vp = pg.getViewport({ scale: 1, rotation: 0 });
        const rect = visible ? anchorRect(anchor, vp.width, vp.height, Number(width), Number(height), 24) : [0, 0, 0, 0];
        const lines = [
          `Digitally signed by ${cert.commonName}`,
          `Date: ${new Date().toLocaleString()}`,
          ...(reason ? [`Reason: ${reason}`] : []),
          ...(location ? [`Location: ${location}`] : []),
        ];
        return api().signApply(base, {
          p12Path, passphrase, page: Number(page), rect, reason, location, contactInfo: contact,
          name: cert.commonName, pades, replaceExisting,
          tsaUrl: useTsa ? (tsa === 'custom' ? customTsa.trim() : tsa) : null,
          appearance: visible ? {
            lines,
            fontSize: 8,
            ...(useSavedImage && savedImage ? { imageBytes: dataUrlToBytes(savedImage.dataUrl), imageType: 'png' } : {}),
          } : null,
        });
      });

      if (!result.ok) {
        if (result.code === 'ALREADY_SIGNED') {
          const r = await api().message({
            type: 'warning',
            message: 'This document is already signed',
            detail: `${result.message}\n\nContinue only if you meant to replace the existing signature.`,
            buttons: ['Sign anyway', 'Cancel'], defaultId: 1, cancelId: 1,
          });
          if (r === 0) return doSign(true);
          return;
        }
        toast(result.message, { error: true });
        return;
      }

      const bytes = new Uint8Array(result.bytes);
      await deliver(bytes, { tab, name: suggestName(tab, 'signed'), mode: target, label: 'Digital signature' });
      closeSheet();
      toast('Signed. Do not edit the document further — any change breaks the signature.', { icon: 'check', ms: 6000 });
    } catch (e) {
      toast(`Signing failed: ${e.message}`, { error: true });
    }
  };

  const certPanel = (
    <>
      <Field label="Digital ID (.pfx / .p12)">
        <div className="row">
          <Input className="grow" readOnly value={p12Path} placeholder="No certificate chosen" title={p12Path} />
          <Button icon="FolderOpen" onClick={pickCert}>Choose…</Button>
        </div>
      </Field>
      <Field label="Certificate password">
        <div className="row">
          <Input className="grow" type="password" value={passphrase} autoComplete="off"
            onChange={(e) => { setPassphrase(e.target.value); setCert(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter') unlock(); }}
            placeholder="Password protecting the private key" disabled={!p12Path} />
          <Button icon="KeyRound" onClick={unlock} disabled={!p12Path} loading={unlocking}>Unlock</Button>
        </div>
      </Field>
      {certError && <Callout kind="error">{certError}</Callout>}
      {cert && <>
        <dl className="sig-meta">
          <dt>Signer</dt><dd>{cert.commonName}{cert.organization ? ` — ${cert.organization}` : ''}</dd>
          <dt>Issuer</dt><dd>{cert.issuer}</dd>
          <dt>Valid</dt><dd>{fmtDate(cert.validFrom)} → {fmtDate(cert.validTo)}</dd>
        </dl>
        {cert.expired && <Callout kind="error">This certificate expired on {fmtDate(cert.validTo)}. Signing with it will produce a signature most readers reject.</Callout>}
        {cert.notYetValid && <Callout kind="warn">This certificate is not valid until {fmtDate(cert.validFrom)}.</Callout>}
        {cert.selfSigned && !cert.expired && <Callout kind="warn">This is a self-signed certificate. The signature will be cryptographically valid, but readers will not trust it automatically unless the recipient adds it to their trust list.</Callout>}
      </>}
    </>
  );

  return (
    <Modal title="Digital Signature" icon="ShieldCheck" width={680}
      subtitle="Sign with a certificate so recipients can verify who signed and that nothing changed since."
      onClose={closeSheet}
      footer={mode === 'sign'
        ? <>
          <Field label="After signing" inline><Select value={target} onChange={setTarget} options={[['save', 'Save as a new file'], ['replace', 'Replace the open document'], ['newTab', 'Open in a new tab']]} /></Field>
          <span style={{ flex: 1 }} />
          <Button onClick={closeSheet}>Cancel</Button>
          <Button variant="primary" icon="ShieldCheck" onClick={() => doSign(false)} disabled={!cert || !tab?.pdf}>Sign document</Button>
        </>
        : <><span style={{ flex: 1 }} /><Button onClick={closeSheet}>Close</Button><Button icon="RefreshCw" onClick={runVerify} loading={checking}>Re-check</Button></>}>

      <Tabs value={mode} onChange={setMode} tabs={[['sign', 'Sign', 'PenLine'], ['verify', 'Signatures in this file', 'ShieldCheck']]} />

      {mode === 'sign' ? <>
        {certPanel}
        <div className="sheet-sep" />
        <Field label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why you are signing" /></Field>
        <div className="row">
          <Field label="Location" className="grow"><Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="City, country" /></Field>
          <Field label="Contact" className="grow"><Input value={contact} onChange={(e) => setContact(e.target.value)} placeholder="Email or phone" /></Field>
        </div>
        <Checkbox label="PAdES (ETSI.CAdES.detached) — required in the EU; uncheck for classic Adobe PKCS#7" checked={pades} onChange={setPades} />
        <Checkbox label="Add a trusted timestamp — proves when you signed, even after your certificate expires" checked={useTsa} onChange={setUseTsa} />
        {useTsa && <div className="row">
          <Field label="Timestamp authority" className="grow"><Select value={tsa} onChange={setTsa} options={TSAS} /></Field>
          {tsa === 'custom' && <Field label="Authority URL" className="grow"><Input value={customTsa} onChange={(e) => setCustomTsa(e.target.value)} placeholder="http://tsa.example.com" /></Field>}
        </div>}
        {useTsa && <small className="muted">Only a fingerprint (hash) of your signature is sent to the authority — never the document.</small>}
        <div className="sheet-sep" />
        <Checkbox label="Show a visible signature on the page" checked={visible} onChange={setVisible} />
        {visible && <>
          <div className="row">
            <Field label="Page" className="grow"><Input type="number" min={1} max={tab?.numPages || 1} value={page} onChange={(e) => setPage(Number(e.target.value))} /></Field>
            <Field label="Position" className="grow"><Select value={anchor} onChange={setAnchor} options={ANCHORS} /></Field>
            <Field label="Width (pt)" className="grow"><Input type="number" min={80} max={500} value={width} onChange={(e) => setWidth(Number(e.target.value))} /></Field>
            <Field label="Height (pt)" className="grow"><Input type="number" min={40} max={300} value={height} onChange={(e) => setHeight(Number(e.target.value))} /></Field>
          </div>
          {savedImage
            ? <Checkbox label="Include my saved handwritten signature image" checked={useSavedImage} onChange={setUseSavedImage} />
            : <Callout kind="info">Draw a signature in the Signature tool first and tick “Save to my signatures” to have it appear inside the signature box.</Callout>}
        </>}
        {tab?.annots?.length > 0 && <Callout kind="info">{tab.annots.length} unsaved annotation{tab.annots.length === 1 ? '' : 's'} will be written into the document before it is signed.</Callout>}
      </> : <>
        {checking && sigs === null && <Empty icon="Loader2" title="Checking signatures…" />}
        {sigs !== null && sigs.length === 0 && <Empty icon="ShieldOff" title="This document is not signed" hint="Digital signatures added by any application would be listed and verified here." />}
        {sigs?.map((s) => <SignatureCard key={s.index} s={s} bytes={tab.bytes} />)}
        {sigs?.length > 0 && <Callout kind="info">
          Integrity, cryptographic validity and the certificate chain are checked on this computer, against the Windows certificate store and the standard public roots. A trusted timestamp, when present, fixes the signing time; otherwise the time is the one the signer’s computer claimed.
        </Callout>}
      </>}
    </Modal>
  );
}
