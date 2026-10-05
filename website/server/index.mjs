import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import Stripe from 'stripe';
import nodemailer from 'nodemailer';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { openStore, signingKey } from './store.mjs';
import { paypalClient, stripePayment, paypalPayment } from './providers.mjs';

export const product = JSON.parse(readFileSync(new URL('../src/product.json', import.meta.url)));
export function createApp(env = process.env, overrides = {}) {
  const app = express(), origin = new URL(env.SITE_URL || 'http://localhost:4321').origin;
  const enabled = env.CHECKOUT_ENABLED === 'true';
  if (enabled && env.NODE_ENV === 'production' && !origin.startsWith('https://')) throw new Error('Production checkout requires HTTPS');
  const store = overrides.store || openStore(env.DATABASE_PATH || './data/orders.sqlite');
  const key = enabled ? signingKey(env) : null;
  if (enabled && (!env.SMTP_HOST || !env.MAIL_FROM || !env.PUBLIC_SUPPORT_EMAIL)) throw new Error('Configure license email delivery and public support before enabling checkout');
  const stripe = overrides.stripe || (env.STRIPE_SECRET_KEY ? new Stripe(env.STRIPE_SECRET_KEY) : null);
  const paypal = overrides.paypal || paypalClient(env);
  const ready = { stripe: !!(enabled && stripe && env.STRIPE_WEBHOOK_SECRET), paypal: !!(enabled && env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET && env.PAYPAL_WEBHOOK_ID && env.PAYPAL_MERCHANT_ID) };
  if (enabled && !ready.stripe && !ready.paypal) throw new Error('Configure at least one payment provider');
  const transport = overrides.mail || (env.SMTP_HOST ? nodemailer.createTransport({ host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 587), secure: env.SMTP_SECURE === 'true', ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } } : {}), connectionTimeout: 15000, socketTimeout: 20000 }) : null);
  let sending = false;
  async function deliverMail() {
    if (!transport || sending) return;
    sending = true;
    try { for (const order of store.pendingMail()) {
      try { await transport.sendMail({ from: env.MAIL_FROM, to: order.email, subject: 'Your PDF Editor Pro license', messageId: `<${order.id}@${new URL(origin).hostname}>`, text: `Thanks for purchasing PDF Editor Pro.\n\n${order.license}\n\nIn PDF Editor, open Help > Licence and paste the complete key. Your license covers major version ${product.majorVersion} on ${product.seats} devices.\nOrder: ${order.id}\nSupport: ${origin}/support/` }); store.mailed(order.id); }
      catch { console.error(`License delivery pending for order ${order.id}`); }
    }} finally { sending = false; }
  }
  app.disable('x-powered-by');
  app.set('trust proxy', Number(env.TRUST_PROXY || 0));
  app.use(helmet({ contentSecurityPolicy: { directives: { 'script-src': ["'self'", "'unsafe-inline'"], 'img-src': ["'self'", 'data:'], 'upgrade-insecure-requests': origin.startsWith('https:') ? [] : null } }, strictTransportSecurity: origin.startsWith('https:') ? undefined : false, referrerPolicy: { policy: 'no-referrer' } }));
  app.use('/api', (_req,res,next) => { res.set('Cache-Control','no-store'); next(); });
  app.post('/api/webhooks/stripe', express.raw({ type: 'application/json', limit: '256kb' }), async (req,res) => {
    if (!ready.stripe) return res.sendStatus(503);
    let event;
    try { event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], env.STRIPE_WEBHOOK_SECRET); } catch { return res.sendStatus(400); }
    const eventId = `stripe:${event.id}`;
    if (store.seen(eventId)) return res.json({ received: true });
    if (['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)) {
      const session = await stripe.checkout.sessions.retrieve(event.data.object.id);
      const order = store.get(session.metadata?.order_id || '');
      if (order && session.payment_status === 'paid') {
        store.attach(order.id, session.id);
        store.fulfill(order.id, stripePayment(session), key, product);
      }
    } else if (event.type === 'charge.refunded') {
      const sessions = await stripe.checkout.sessions.list({ payment_intent: event.data.object.payment_intent, limit: 1 });
      if (sessions.data[0]) store.refund(sessions.data[0].id);
    }
    store.record(eventId); res.json({ received: true }); void deliverMail();
  });
  app.use(express.json({ limit: '256kb' }));
  async function fulfillPaypal(providerId) {
    const order = store.byProvider(providerId);
    if (!order) return;
    const remote = await paypal(`/v2/checkout/orders/${encodeURIComponent(providerId)}`);
    if (remote.purchase_units?.[0]?.custom_id !== order.id) throw new Error('PayPal order reference mismatch');
    const payment = paypalPayment(remote, env.PAYPAL_MERCHANT_ID);
    const captureId = remote.purchase_units[0].payments.captures[0].id;
    if (captureId) store.capture(captureId, providerId);
    return store.fulfill(order.id, payment, key, product);
  }
  app.post('/api/webhooks/paypal', async (req,res) => {
    if (!ready.paypal) return res.sendStatus(503);
    const fields = ['auth-algo','cert-url','transmission-id','transmission-sig','transmission-time'];
    if (fields.some(field => !req.headers[`paypal-${field}`])) return res.sendStatus(400);
    const verification = await paypal('/v1/notifications/verify-webhook-signature', { method: 'POST', body: { auth_algo: req.headers['paypal-auth-algo'], cert_url: req.headers['paypal-cert-url'], transmission_id: req.headers['paypal-transmission-id'], transmission_sig: req.headers['paypal-transmission-sig'], transmission_time: req.headers['paypal-transmission-time'], webhook_id: env.PAYPAL_WEBHOOK_ID, webhook_event: req.body } });
    if (verification.verification_status !== 'SUCCESS') return res.sendStatus(400);
    const event = req.body, eventId = `paypal:${event.id}`;
    if (!event.id) return res.sendStatus(400);
    if (store.seen(eventId)) return res.json({ received: true });
    let providerId = event.resource?.supplementary_data?.related_ids?.order_id;
    if (!providerId && ['PAYMENT.CAPTURE.REFUNDED','PAYMENT.CAPTURE.REVERSED'].includes(event.event_type)) {
      const up = event.resource?.links?.find(link => link.rel === 'up')?.href;
      const captureId = event.resource?.supplementary_data?.related_ids?.capture_id || (event.event_type === 'PAYMENT.CAPTURE.REVERSED' ? event.resource?.id : up?.match(/\/v2\/payments\/captures\/([A-Za-z0-9]+)(?:[/?#]|$)/)?.[1]);
      if (!captureId) throw new Error('Refund event lacks capture reference');
      providerId = store.captureOrder(captureId);
      if (!providerId) {
        const capture = await paypal(`/v2/payments/captures/${encodeURIComponent(captureId)}`);
        providerId = capture.supplementary_data?.related_ids?.order_id;
        if (!providerId) throw new Error('Cannot resolve refunded capture');
      }
    }
    if (event.event_type === 'CHECKOUT.ORDER.APPROVED' && store.byProvider(event.resource.id)) {
      const current = await paypal(`/v2/checkout/orders/${encodeURIComponent(event.resource.id)}`);
      if (current.status === 'APPROVED') await paypal(`/v2/checkout/orders/${encodeURIComponent(event.resource.id)}/capture`, { method: 'POST', body: {}, requestId: `capture-${event.resource.id}` });
      await fulfillPaypal(event.resource.id);
    } else if (event.event_type === 'PAYMENT.CAPTURE.COMPLETED' && providerId) await fulfillPaypal(providerId);
    else if (['PAYMENT.CAPTURE.REFUNDED','PAYMENT.CAPTURE.REVERSED'].includes(event.event_type) && providerId) store.refund(providerId);
    store.record(eventId); res.json({ received: true }); void deliverMail();
  });
  app.use('/api', rateLimit({ windowMs: 60000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false }));
  app.use('/api', (req,res,next) => {
    if (req.method === 'POST' && req.headers.origin !== origin) return res.status(403).json({ error: 'Please return to the website and try again.' });
    next();
  });
  const currentOrder = req => {
    const token = (req.headers.cookie || '').split(';').map(s=>s.trim()).find(s=>s.startsWith('pdf_order='))?.slice(10);
    return /^[a-f0-9]{64}$/.test(token || '') ? store.byToken(token) : undefined;
  };
  app.get('/api/config', (_req,res) => res.json({ ...ready, priceCents: product.priceCents, currency: product.currency }));
  app.post('/api/checkout/:provider', rateLimit({ windowMs: 3600000, limit: 15 }), async (req,res) => {
    const provider = req.params.provider;
    if (!['stripe','paypal'].includes(provider) || !ready[provider]) return res.status(503).json({ error: 'Purchases are not available yet. Please check back soon.' });
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/i.test(email) || req.body.acceptTerms !== true) return res.status(400).json({ error: 'Enter your email and accept the purchase terms.' });
    const order = store.create(provider, email, product);
    let redirect;
    if (provider === 'stripe') {
      const session = await stripe.checkout.sessions.create({ mode: 'payment', payment_method_types: ['card'], customer_email: email, client_reference_id: order.id, metadata: { order_id: order.id }, line_items: [{ quantity: 1, price_data: { currency: product.currency.toLowerCase(), unit_amount: product.priceCents, product_data: { name: 'PDF Editor Pro', description: `One-time license, major version ${product.majorVersion}, ${product.seats} devices` } } }], success_url: `${origin}/checkout/success/`, cancel_url: `${origin}/checkout/cancel/` }, { idempotencyKey: order.id });
      store.attach(order.id, session.id); redirect = session.url;
    } else {
      const remote = await paypal('/v2/checkout/orders', { method: 'POST', requestId: order.id, body: { intent: 'CAPTURE', purchase_units: [{ custom_id: order.id, description: 'PDF Editor Pro', payee: { merchant_id: env.PAYPAL_MERCHANT_ID }, amount: { currency_code: product.currency, value: (product.priceCents/100).toFixed(2) } }], payment_source: { paypal: { experience_context: { brand_name: 'PDF Editor', user_action: 'PAY_NOW', return_url: `${origin}/checkout/success/?provider=paypal`, cancel_url: `${origin}/checkout/cancel/` } } } } });
      store.attach(order.id, remote.id); redirect = remote.links?.find(l=>['payer-action','approve'].includes(l.rel))?.href;
    }
    if (!redirect || !/^https:\/\//.test(redirect)) throw new Error('Missing checkout URL');
    res.cookie('pdf_order', order.token, { httpOnly: true, secure: origin.startsWith('https:'), sameSite: 'lax', path: '/api', maxAge: 7*86400000 });
    res.json({ url: redirect });
  });
  app.post('/api/paypal/capture', async (req,res) => {
    const order = currentOrder(req);
    if (!ready.paypal || !order || order.provider !== 'paypal' || order.provider_id !== req.body.token) return res.status(400).json({ error: 'Order could not be verified. Check your license email or contact support.' });
    if (order.status === 'pending') {
      const remote = await paypal(`/v2/checkout/orders/${encodeURIComponent(order.provider_id)}`);
      if (remote.status === 'APPROVED') await paypal(`/v2/checkout/orders/${encodeURIComponent(order.provider_id)}/capture`, { method: 'POST', body: {}, requestId: `capture-${order.provider_id}` });
      await fulfillPaypal(order.provider_id);
    }
    res.json({ received: true }); void deliverMail();
  });
  app.get('/api/order', (req,res) => {
    const order = currentOrder(req);
    if (!order) return res.status(404).json({ error: 'No order found in this browser. Check your license email or contact support.' });
    res.json({ status: order.status, license: order.status === 'paid' ? order.license : null, emailSent: !!order.emailed, reference: order.id });
  });
  app.use('/api', (_req,res) => res.status(404).json({ error: 'Not found' }));
  const dist = fileURLToPath(new URL('../dist', import.meta.url));
  app.use(express.static(dist, { extensions: ['html'] }));
  app.use((_req,res) => res.status(404).sendFile(resolve(dist,'404.html')));
  app.use((error,_req,res,_next) => { console.error('Website request failed:', error.type || error.code || error.name); res.status(error.status === 400 ? 400 : 500).json({ error: 'We could not complete this request. Please try again or contact support.' }); });
  return { app, store, deliverMail };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { app, deliverMail } = createApp();
  app.listen(Number(process.env.PORT || 4321), process.env.HOST || '127.0.0.1', () => console.log(`PDF Editor website: http://localhost:${process.env.PORT || 4321}`));
  setInterval(()=>void deliverMail(), 60000).unref(); void deliverMail();
}
