# PDF Editor website

Independent Astro marketing site plus a Node/Express payment service. Includes product and feature pages, three guides, searchable support, download configuration, pricing, Stripe and PayPal hosted checkout, order confirmation, signed offline licenses, email delivery, sitemap and metadata.

## Run locally

Requires Node 22.13+ (Node SQLite is used). From this folder:

```powershell
npm install
Copy-Item .env.example .env
npm run build
npm start
```

Open http://localhost:4321. `npm start` serves both the built website and payment APIs. For design-only hot reload, use `npm run dev`; checkout APIs require the Node server. Rebuild after changing public settings. `npm test` runs isolated payment tests with fake provider responses; it does not charge a card.

`npm run test:browser` checks routes, links, sample tools, checkout states, mobile widths and keyboard focus using installed Chrome. Build first. Browser screenshots are saved in ignored `test-results/`.

Checkout is disabled by default. Downloads remain unavailable until a real URL and published release version are configured. This repository's test AppX must not be linked publicly.

## Configuration

Use `.env.example` as the complete template. Never put private credentials in `PUBLIC_*` variables, commit `.env`, or send keys in chat. Keep `SITE_URL` and `PUBLIC_SITE_URL` identical. Public settings are embedded at build time; private settings are read by the server.

- `PUBLIC_SUPPORT_EMAIL`: actual monitored support email, needed before purchase launch.
- `PUBLIC_DOWNLOAD_URL` + `PUBLIC_RELEASE_VERSION`: tested public installer and its version.
- `PUBLIC_STORE_URL`: actual live Microsoft Store listing, optional.
- `PUBLIC_INDEXABLE=true`: only on the final production domain after content review.
- Price, currency, version coverage and device allowance: `src/product.json`, shared by site and server. This implementation charges a fixed $29 USD total and does not calculate regional taxes. Configure the commercial/tax approach before enabling public sales; changing the price requires a rebuild and server restart.
- Review and finalize the public terms, refund approach, privacy details, retention procedure and provider disclosures before launch. These initial pages describe the implemented behavior and are not a jurisdiction-specific legal review.

## Stripe

1. Set the test `STRIPE_SECRET_KEY` and webhook signing secret `STRIPE_WEBHOOK_SECRET`.
2. Register `https://YOUR-DOMAIN/api/webhooks/stripe` for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, and `charge.refunded`.
3. Local testing: `stripe listen --forward-to localhost:4321/api/webhooks/stripe`; use the signing secret printed by the CLI.
4. Use test checkout with a Stripe test card. Verify exactly one license appears and email arrives. Exercise cancellation, duplicate delivery and failed payment. The browser redirect never grants a license.
5. Switch to live keys and the live endpoint signing secret only after testing and reviewing the total charged.

The server uses Stripe-hosted Checkout with cards, a server-owned price and per-order idempotency keys. It retrieves current payment status and verifies webhook signatures using the raw request body.

## PayPal

1. Create a sandbox REST app. Set `PAYPAL_ENV=sandbox`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, and the receiving account's `PAYPAL_MERCHANT_ID`.
2. Register `https://YOUR-DOMAIN/api/webhooks/paypal` and set its `PAYPAL_WEBHOOK_ID`.
3. Subscribe to `CHECKOUT.ORDER.APPROVED`, `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.REFUNDED`, and `PAYMENT.CAPTURE.REVERSED`.
4. Test using a separate sandbox buyer. Verify approval/capture, cancellation, replay, license display and email. The approved-order webhook captures payment even if the buyer does not return to the website.
5. For live use, switch `PAYPAL_ENV=live` and use the matching live app credentials, merchant ID, and webhook ID.

The server creates and captures Orders v2 payments, checks the recipient merchant, reference, currency and amount, and verifies webhook signatures through PayPal. It does not trust a browser-provided price or treat approval as payment.

## License signing and email

Generate a production Ed25519 key pair using the existing parent app tool (`node ../scripts/license-tool.mjs genkey`) in a private terminal. Keep the raw private seed in `PDFEDITOR_LICENSE_PRIVATE_KEY`, set the corresponding `PDFEDITOR_LICENSE_PUBLIC_KEY`, and embed that public key in production Windows/macOS builds. The website refuses the app's known development key and mismatched key pairs. The private seed must never ship with the desktop app or browser assets.

Set SMTP credentials and `MAIL_FROM` to a verified sender. Paid orders and licenses are persisted atomically in SQLite; duplicate events reuse the existing license. A worker retries unsent license emails every minute and at startup. A mail send that succeeds immediately before a process crash can result in a duplicate email with the same license. Configure monitoring for pending delivery. No email is sent until the service is configured and a verified payment exists.

After configuration and sandbox verification, set `CHECKOUT_ENABLED=true`. Startup requires a valid signing key, email configuration, and at least one provider. Both providers can be enabled together.

## Deployment and operations

Deploy as **one persistent Node service** behind an HTTPS reverse proxy, with persistent disk for `DATABASE_PATH`. This is not a static-only deployment or an ephemeral/serverless SQLite design. The server listens on loopback by default; adjust `HOST` for a container if needed. Set `NODE_ENV=production`. Configure `TRUST_PROXY` to the actual trusted hop count, not an unrestricted value. Preserve raw webhook bodies and forward provider headers.

Back up SQLite using SQLite-aware backup tooling. Protect the database and backups: they contain purchase emails and licenses. Use a process manager, monitor request errors and queued mail, and test restoration. Multiple independent replicas with separate databases are not supported; migrate to a shared transactional database before horizontal scaling.

Build dependencies belong in the build stage; the runtime needs `dist/`, `server/`, `src/product.json`, and production dependencies (`npm ci --omit=dev`). At implementation time, the production dependency audit passes. The full development audit flags Astro's transitive `http-cache-semantics` dependency (GHSA-ch52-4w7c-c8xp); this site does not use remote image fetching or shared HTTP response caching. Keep the build toolchain current and isolated; do not expose Astro's development server publicly.

Refunds are initiated in provider dashboards. Recognized refund events mark the order refunded and hide the license on confirmation pages. Offline desktop keys cannot be remotely revoked; refunds therefore require an operational policy. Partial refunds are conservatively treated as refunded by this implementation. Periodically reconcile provider payments/refunds with local orders, especially after webhook outages. Keep provider webhook retries enabled. A durable browser cookie grants access to that browser's order for seven days; email is the long-term license delivery channel. Lost-license requests use support, not a public email lookup endpoint.

Launch verification: build/test, real sandbox purchases for both providers, verified email delivery, published download, real support contact, finalized policies/tax handling, mobile/keyboard checks, custom domain and HTTPS, sitemap/indexability, then live provider credentials. No live transaction has been performed by the implementation process.

## References

- https://docs.stripe.com/checkout/fulfillment
- https://docs.stripe.com/webhooks
- https://developer.paypal.com/api/orders/v2
- https://developer.paypal.com/api/rest/webhooks/rest/

The Stripe integration follows the `vercel:payments` skill, without requiring Vercel hosting.
