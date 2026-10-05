export function paypalClient(env, fetcher = fetch) {
  const base = env.PAYPAL_ENV === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
  return async (path, { method = 'GET', body, requestId } = {}) => {
    const auth = await fetcher(`${base}/v1/oauth2/token`, { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_CLIENT_SECRET}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials', signal: AbortSignal.timeout(20000) });
    if (!auth.ok) throw new Error('PayPal authentication failed');
    const { access_token } = await auth.json();
    const response = await fetcher(`${base}${path}`, { method, headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json', ...(requestId ? { 'PayPal-Request-Id': requestId } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000) });
    const data = await response.json();
    if (!response.ok) throw new Error('PayPal request failed');
    return data;
  };
}
export function stripePayment(session) {
  return { provider: 'stripe', id: session.id, amount: session.amount_total, currency: session.currency?.toUpperCase(), status: session.mode === 'payment' && session.payment_status === 'paid' ? 'paid' : 'pending' };
}
export function paypalPayment(order, merchant) {
  const units = order.purchase_units;
  const unit = units?.[0], captures = unit?.payments?.captures, capture = captures?.[0];
  if (units?.length !== 1 || captures?.length !== 1 || unit.payee?.merchant_id !== merchant || capture.status !== 'COMPLETED' || order.status !== 'COMPLETED' || !/^\d+\.\d{2}$/.test(capture.amount?.value || '')) throw new Error('PayPal payment is not complete or merchant does not match');
  return { provider: 'paypal', id: order.id, amount: Math.round(Number(capture.amount.value)*100), currency: capture.amount.currency_code, status: 'paid' };
}
