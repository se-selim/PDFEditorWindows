export function abortError() {
  return new DOMException('Operation cancelled', 'AbortError');
}

export function checkpoint(signal) {
  if (signal?.aborted) throw abortError();
}

export async function abortable(work, signal, onAbort = () => {}) {
  checkpoint(signal);
  if (!signal) return work;
  let cancel;
  const aborted = new Promise((_resolve, reject) => {
    cancel = () => { onAbort(); reject(abortError()); };
    signal.addEventListener('abort', cancel, { once: true });
  });
  try { return await Promise.race([work, aborted]); }
  finally { signal.removeEventListener('abort', cancel); }
}

// Signals stay in the renderer; only an opaque operation ID crosses IPC.
export async function runHelper(api, name, args, opts = {}, signal) {
  checkpoint(signal);
  const operationId = crypto.randomUUID();
  const cancel = () => api.cancelHelper(operationId).catch(() => {});
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const result = await api.runHelper(name, args, { ...opts, operationId });
    checkpoint(signal);
    return result;
  } catch (error) {
    checkpoint(signal);
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}
