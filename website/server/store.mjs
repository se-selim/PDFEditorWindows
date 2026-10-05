import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import crypto from 'node:crypto';

export function signingKey(env) {
  const seed = Buffer.from(env.PDFEDITOR_LICENSE_PRIVATE_KEY || '', 'base64');
  if (seed.length !== 32) throw new Error('A 32-byte license signing seed is required');
  const key = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  const pub = crypto.createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
  if (pub !== env.PDFEDITOR_LICENSE_PUBLIC_KEY || pub === '2Yc47vi4Siks7yBYJgOga84QkQVbZXPUmeZa7qYBq14=') throw new Error('License public key mismatch or development key');
  return key;
}
export function signLicense(key, order, product) {
  const payload = Buffer.from(JSON.stringify({ email: order.email, order_id: `${order.provider}-${order.provider_id}`, tier: 'pro', issued_at: Math.floor(Date.now()/1000), max_major_version: product.majorVersion, seats: product.seats }));
  return `PDFED1.${payload.toString('base64url')}.${crypto.sign(null, payload, key).toString('base64url')}`;
}
export function openStore(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, provider TEXT NOT NULL, provider_id TEXT UNIQUE, email TEXT NOT NULL, amount INTEGER NOT NULL, currency TEXT NOT NULL, license TEXT, status TEXT NOT NULL DEFAULT 'pending', emailed INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS captures (capture_id TEXT PRIMARY KEY, provider_id TEXT NOT NULL);`);
  return {
    db,
    create(provider, email, product) {
      const order = { id: crypto.randomUUID(), token: crypto.randomBytes(32).toString('hex'), provider, email, amount: product.priceCents, currency: product.currency, created: Date.now() };
      db.prepare('INSERT INTO orders (id,token,provider,email,amount,currency,created) VALUES (?,?,?,?,?,?,?)').run(order.id, order.token, provider, email, order.amount, order.currency, order.created);
      return order;
    },
    get(id) { return db.prepare('SELECT * FROM orders WHERE id=?').get(id); },
    byToken(token) { return db.prepare('SELECT * FROM orders WHERE token=? AND created>?').get(token, Date.now()-7*86400000); },
    byProvider(id) { return db.prepare('SELECT * FROM orders WHERE provider_id=?').get(id); },
    attach(id, providerId) { db.prepare('UPDATE orders SET provider_id=? WHERE id=? AND provider_id IS NULL').run(providerId, id); },
    capture(captureId, providerId) { db.prepare('INSERT OR IGNORE INTO captures VALUES (?,?)').run(captureId, providerId); },
    captureOrder(captureId) { return db.prepare('SELECT provider_id FROM captures WHERE capture_id=?').get(captureId)?.provider_id; },
    fulfill(id, payment, key, product) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const order = this.get(id);
        if (!order || order.provider !== payment.provider || order.provider_id !== payment.id || order.amount !== payment.amount || order.currency !== payment.currency || payment.status !== 'paid') throw new Error('Payment does not match order');
        if (order.status === 'refunded') throw new Error('Refunded order');
        if (!order.license) db.prepare("UPDATE orders SET license=?,status='paid' WHERE id=?").run(signLicense(key, order, product), id);
        db.exec('COMMIT'); return this.get(id);
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    seen(id) { return !!db.prepare('SELECT id FROM events WHERE id=?').get(id); },
    record(id) { db.prepare('INSERT OR IGNORE INTO events VALUES (?,?)').run(id, Date.now()); },
    refund(providerId) { db.prepare("UPDATE orders SET status='refunded' WHERE provider_id=?").run(providerId); },
    pendingMail() { return db.prepare("SELECT * FROM orders WHERE status='paid' AND emailed=0 LIMIT 20").all(); },
    mailed(id) { db.prepare('UPDATE orders SET emailed=1 WHERE id=?').run(id); }
  };
}
