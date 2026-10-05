import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import Stripe from 'stripe';
import { openStore, signingKey } from '../server/store.mjs';
import { paypalPayment } from '../server/providers.mjs';
import { createApp, product } from '../server/index.mjs';

function environment() {
  const { privateKey, publicKey }=crypto.generateKeyPairSync('ed25519');
  return { SITE_URL:'http://localhost:4321',CHECKOUT_ENABLED:'true',PUBLIC_SUPPORT_EMAIL:'support@example.com',PDFEDITOR_LICENSE_PRIVATE_KEY:privateKey.export({format:'der',type:'pkcs8'}).subarray(-32).toString('base64'),PDFEDITOR_LICENSE_PUBLIC_KEY:publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('base64'),SMTP_HOST:'test.invalid',MAIL_FROM:'test@example.com',STRIPE_WEBHOOK_SECRET:'whsec_test',PAYPAL_CLIENT_ID:'test',PAYPAL_CLIENT_SECRET:'test',PAYPAL_WEBHOOK_ID:'WH-TEST',PAYPAL_MERCHANT_ID:'MERCHANT' };
}
async function fixture(t, options={}) {
  const env=environment(), store=openStore(':memory:');
  let session;
  const stripe = { webhooks: new Stripe('sk_test_not_real').webhooks, checkout:{sessions:{
    create:async data=>{session={id:'cs_test_1',metadata:data.metadata,amount_total:2900,currency:'usd',mode:'payment',payment_status:'paid',url:'https://checkout.stripe.com/test'}; return session;},
    retrieve:async()=>session,
    list:async()=>({data:[session]})
  }}};
  const {app,deliverMail}=createApp(env,{store,stripe,mail:{sendMail:async()=>({})},...options});
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));store.db.close();});
  const base=`http://127.0.0.1:${server.address().port}`;
  const request=(path,body,headers={})=>fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',Origin:env.SITE_URL,...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const webhook=async(event)=>{const payload=JSON.stringify(event),signature=stripe.webhooks.generateTestHeaderString({payload,secret:env.STRIPE_WEBHOOK_SECRET});return fetch(base+'/api/webhooks/stripe',{method:'POST',headers:{'Content-Type':'application/json','stripe-signature':signature},body:payload});};
  return {env,store,request,webhook,deliverMail,getSession:()=>session};
}
test('license fulfillment checks amount, currency and completion, and signs a compatible key only once',()=>{
  const env=environment(),store=openStore(':memory:'),key=signingKey(env);
  try {
    const order=store.create('stripe','buyer@example.com',product);store.attach(order.id,'cs_1');
    const payment={provider:'stripe',id:'cs_1',amount:2900,currency:'USD',status:'paid'};
    for(const invalid of [{amount:1},{currency:'EUR'},{status:'pending'},{id:'other'},{provider:'paypal'}]) assert.throws(()=>store.fulfill(order.id,{...payment,...invalid},key,product));
    const result=store.fulfill(order.id,payment,key,product),again=store.fulfill(order.id,payment,key,product);
    assert.equal(result.license,again.license);
    const [prefix,payload,signature]=result.license.split('.');assert.equal(prefix,'PDFED1');
    assert.ok(crypto.verify(null,Buffer.from(payload,'base64url'),crypto.createPublicKey(key),Buffer.from(signature,'base64url')));
    assert.equal(JSON.parse(Buffer.from(payload,'base64url')).email,'buyer@example.com');
    store.refund('cs_1');assert.throws(()=>store.fulfill(order.id,payment,key,product),/Refunded/);
  }finally{store.db.close();}
});
test('signing setup rejects mismatched public keys',()=>{const env=environment();env.PDFEDITOR_LICENSE_PUBLIC_KEY='wrong';assert.throws(()=>signingKey(env));});
test('checkout rejects foreign origins, invalid emails and missing agreement',async t=>{
  const f=await fixture(t);
  assert.equal((await f.request('/api/checkout/stripe',{email:'buyer@example.com',acceptTerms:true},{Origin:'https://evil.invalid'})).status,403);
  assert.equal((await f.request('/api/checkout/stripe',{email:'wrong',acceptTerms:true})).status,400);
  assert.equal((await f.request('/api/checkout/stripe',{email:'buyer@example.com'})).status,400);
});
test('Stripe checkout uses server amount, authenticated confirmation, verified webhook and duplicate handling',async t=>{
  const f=await fixture(t);
  const checkout=await f.request('/api/checkout/stripe',{email:'buyer@example.com',acceptTerms:true,amount:1});
  assert.equal(checkout.status,200);const cookie=checkout.headers.get('set-cookie').split(';')[0];
  assert.equal(f.getSession().amount_total,2900);
  assert.equal((await f.request('/api/order')).status,404);
  let order=await (await f.request('/api/order',undefined,{Cookie:cookie})).json();assert.equal(order.license,null);
  assert.equal((await f.request('/api/webhooks/stripe',{type:'checkout.session.completed'})).status,400);
  const event={id:'evt_paid',type:'checkout.session.completed',data:{object:{id:'cs_test_1'}}};
  assert.equal((await f.webhook(event)).status,200);
  assert.equal((await f.webhook(event)).status,200);
  order=await (await f.request('/api/order',undefined,{Cookie:cookie})).json();assert.equal(order.status,'paid');assert.match(order.license,/^PDFED1\./);
  assert.equal(f.store.db.prepare('SELECT count(*) n FROM events').get().n,1);
  assert.equal((await f.webhook({id:'evt_refund',type:'charge.refunded',data:{object:{payment_intent:'pi_1'}}})).status,200);
  order=await (await f.request('/api/order',undefined,{Cookie:cookie})).json();assert.equal(order.status,'refunded');assert.equal(order.license,null);
});
test('unpaid Stripe session cannot issue a license',async t=>{
  const f=await fixture(t);await f.request('/api/checkout/stripe',{email:'buyer@example.com',acceptTerms:true});f.getSession().payment_status='unpaid';
  assert.equal((await f.webhook({id:'evt_pending',type:'checkout.session.completed',data:{object:{id:'cs_test_1'}}})).status,200);
  assert.equal(f.store.byProvider('cs_test_1').license,null);
});
test('PayPal verifies merchant, exact capture and completion',()=>{
  const order={id:'PP-1',status:'COMPLETED',purchase_units:[{payee:{merchant_id:'MERCHANT'},payments:{captures:[{status:'COMPLETED',amount:{currency_code:'USD',value:'29.00'}}]}}]};
  assert.equal(paypalPayment(order,'MERCHANT').amount,2900);
  assert.throws(()=>paypalPayment(order,'OTHER'));
  assert.throws(()=>paypalPayment({...order,status:'APPROVED'},'MERCHANT'));
});
test('PayPal approval capture belongs to browser order; replay issues only one license',async t=>{
  let localId, status='APPROVED',captures=0;
  const paypal=async(path,options)=>{
    if(path==='/v2/checkout/orders'){localId=options.body.purchase_units[0].custom_id;assert.equal(options.body.purchase_units[0].amount.value,'29.00');return{id:'PP-1',links:[{rel:'payer-action',href:'https://www.sandbox.paypal.com/checkoutnow?token=PP-1'}]};}
    if(path.endsWith('/capture')){captures++;status='COMPLETED';return{};}
    return{id:'PP-1',status,purchase_units:[{custom_id:localId,payee:{merchant_id:'MERCHANT'},payments:{captures:[{status:'COMPLETED',amount:{value:'29.00',currency_code:'USD'}}]}}]};
  };
  const f=await fixture(t,{paypal});const response=await f.request('/api/checkout/paypal',{email:'buyer@example.com',acceptTerms:true});const cookie=response.headers.get('set-cookie').split(';')[0];
  assert.equal((await f.request('/api/paypal/capture',{token:'PP-1'})).status,400);
  assert.equal((await f.request('/api/paypal/capture',{token:'PP-other'},{Cookie:cookie})).status,400);
  for(let i=0;i<2;i++)assert.equal((await f.request('/api/paypal/capture',{token:'PP-1'},{Cookie:cookie})).status,200);
  assert.equal(captures,1);assert.match(f.store.byProvider('PP-1').license,/^PDFED1\./);
});
test('PayPal rejects unverifiable webhook signatures',async t=>{
  const f=await fixture(t,{paypal:async()=>({verification_status:'FAILURE'})});
  const headers=Object.fromEntries(['auth-algo','cert-url','transmission-id','transmission-sig','transmission-time'].map(s=>[`paypal-${s}`,'invalid']));
  assert.equal((await f.request('/api/webhooks/paypal',{id:'WH-1',event_type:'PAYMENT.CAPTURE.COMPLETED'},headers)).status,400);
  assert.equal(f.store.seen('paypal:WH-1'),false);
});
test('email failures remain queued and retry without reissuing the license',async t=>{
  let attempts=0;const f=await fixture(t,{mail:{sendMail:async()=>{attempts++;if(attempts===1)throw Error('SMTP unavailable');}}});
  const order=f.store.create('stripe','buyer@example.com',product);f.store.attach(order.id,'cs_mail');
  const paid=f.store.fulfill(order.id,{provider:'stripe',id:'cs_mail',amount:2900,currency:'USD',status:'paid'},signingKey(f.env),product);
  await f.deliverMail();assert.equal(f.store.pendingMail().length,1);
  await f.deliverMail();assert.equal(f.store.pendingMail().length,0);assert.equal(f.store.get(order.id).license,paid.license);
});
test('verified PayPal webhooks capture without a browser return, deduplicate and track refunds',async t=>{
  let localId, status='APPROVED', captures=0;
  const paypal=async(path,options)=>{
    if(path.endsWith('verify-webhook-signature'))return{verification_status:'SUCCESS'};
    if(path==='/v2/checkout/orders'){localId=options.body.purchase_units[0].custom_id;return{id:'PP-WEB',links:[{rel:'payer-action',href:'https://www.sandbox.paypal.com/checkoutnow?token=PP-WEB'}]};}
    if(path.endsWith('/capture')){captures++;status='COMPLETED';return{};}
    return{id:'PP-WEB',status,purchase_units:[{custom_id:localId,payee:{merchant_id:'MERCHANT'},payments:{captures:[{id:'CAPTURE1',status:'COMPLETED',amount:{value:'29.00',currency_code:'USD'}}]}}]};
  };
  const f=await fixture(t,{paypal});await f.request('/api/checkout/paypal',{email:'buyer@example.com',acceptTerms:true});
  const headers=Object.fromEntries(['auth-algo','cert-url','transmission-id','transmission-sig','transmission-time'].map(s=>[`paypal-${s}`,'verified-by-mock']));
  const event={id:'WH-APPROVED',event_type:'CHECKOUT.ORDER.APPROVED',resource:{id:'PP-WEB'}};
  assert.equal((await f.request('/api/webhooks/paypal',event,headers)).status,200);
  assert.equal((await f.request('/api/webhooks/paypal',event,headers)).status,200);
  assert.equal(captures,1);assert.equal(f.store.byProvider('PP-WEB').status,'paid');
  // A later approved notification with a different event ID must not capture twice.
  assert.equal((await f.request('/api/webhooks/paypal',{...event,id:'WH-APPROVED-2'},headers)).status,200);assert.equal(captures,1);
  const refund={id:'WH-REFUND',event_type:'PAYMENT.CAPTURE.REFUNDED',resource:{id:'REFUND1',links:[{rel:'up',href:'https://api.sandbox.paypal.com/v2/payments/captures/CAPTURE1'}]}};
  assert.equal((await f.request('/api/webhooks/paypal',refund,headers)).status,200);assert.equal(f.store.byProvider('PP-WEB').status,'refunded');
});
