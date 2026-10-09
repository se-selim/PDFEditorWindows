import React, { useState } from 'react';
import Modal from './Modal.jsx';
import { Button, Field, Callout } from './ui.jsx';
import { useStore, useActions } from '../state/store.js';

export default function AIContentReport({ content, provider, model, onClose }) {
  const appInfo = useStore((s) => s.appInfo);
  const { toast } = useActions('toast');
  const [response, setResponse] = useState(content);
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const submit = async () => {
    setSending(true);
    try {
      const info = appInfo || await window.pdfEditor.appInfo();
      const report = `AI content report\nSKPdfEditor ${info.version}\nProvider: ${provider}\nModel: ${model}\n\nConcern:\n${reason.trim()}\n\nResponse:\n${response.trim()}`;
      await window.pdfEditor.clipboardWriteText(report);
      await window.pdfEditor.openExternal(info.supportUrl);
      toast('Report copied. Paste it into the support form to send it.');
      onClose();
    } catch (error) { toast(error.message || 'Could not open support.', { kind: 'error' }); }
    finally { setSending(false); }
  };
  return <Modal title="Report AI response" icon="Flag" onClose={onClose} width={680}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit} loading={sending} disabled={!reason.trim() || !response.trim()}>Copy report and open support</Button></>}>
    <Callout kind="info">Review the response and remove sensitive document content before sharing. Nothing is sent until you submit the report on the support page.</Callout>
    <Field label="What is the concern?"><textarea rows={3} value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
    <Field label="Response to include"><textarea rows={8} value={response} onChange={(event) => setResponse(event.target.value)} /></Field>
  </Modal>;
}
