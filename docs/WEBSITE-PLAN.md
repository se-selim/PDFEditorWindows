# SKPdfEditor website plan

Planning date: October 3, 2026. Scope: design, content, implementation, and launch plan; no website has been deployed.

## 1. Positioning and audience

Build a premium, approachable product website for Windows users who want to annotate, organize, and convert PDFs locally, with useful free tools and a one-time Pro upgrade. Start with students, independent professionals, and small businesses doing everyday document work.

Suggested hero:

> Your PDFs. Your PC. Your rules.
>
> A private PDF editor for Windows, with powerful free tools and a one-time Pro upgrade.

Use a descriptive H1 containing “PDF editor for Windows”; the slogan can be supporting display text. Primary action: **Download free for Windows**. Secondary action: **Explore Pro**. Show actual system requirements and release information near the download.

Choose a memorable brand and custom domain before production launch. Check availability and naming conflicts before committing. A shared brand website can later serve Windows and macOS, with distinct platform pages and verified downloads.

## 2. Visual concept: the document workbench

- Warm paper background, dark ink typography, cobalt actions, and restrained yellow annotation accents. Use generous spacing, oversized editorial type, and crisp document edges.
- Make a real Windows app screenshot the main visual. Use readable close-ups of actual workflows rather than tiny screenshots of every toolbar.
- Add a small interactive sample document: visitors can highlight text, reorder sample pages, or switch between a scanned page and its OCR result. Label it a website preview and use bundled sample content; it does not require customer uploads.
- Animate page stacks and highlights subtly. Keep content usable without motion and respect reduced-motion preferences. Avoid heavy autoplay backgrounds.
- Provide a complete mobile layout, visible keyboard focus, accessible contrast, descriptive controls, and touch-friendly targets.

Homepage sequence: hero and screenshot → sample interaction → three everyday workflows → local-processing explanation → Free/Pro comparison → price and trial → FAQs → support and download footer. Add genuine customer feedback when available.

## 3. Pages and search intent

| Page | Purpose |
| --- | --- |
| `/` | Brand introduction, core benefits, and download conversion |
| `/windows/` | Windows-specific features, requirements, installation, screenshots |
| `/pricing/` | Free/Pro comparison, one-time price, trial, upgrade scope, purchase FAQs |
| `/download/` | Verified release, version, size, installation help, Store link when live |
| `/features/ocr/` | Searchable scanned PDFs, languages, example, Pro label |
| `/features/merge-pdf/` | Offline merging and page organization, real example, Free label |
| `/features/convert-pdf/` | Supported conversions, workflow, limitations, Free/Pro distinctions |
| `/guides/` | Original task tutorials with app screenshots |
| `/support/` | Installation, activation, troubleshooting, contact and AI-output reporting |
| `/privacy/` and `/terms/` | Actual data handling, purchase and license terms |
| `/changelog/` | Published release history and update information |

Give the homepage a brand/product overview and the Windows page substantive platform details so they do not become duplicate landing pages. Add `/mac/` only after verifying that product's release and claims.

Initial keyword hypotheses: “offline PDF editor for Windows,” “PDF editor without subscription,” “merge PDF files offline,” and “OCR scanned PDF Windows.” These are starting ideas, not measured search-volume or ranking claims. Review search intent and competing pages before finalizing copy.

Launch with three useful guides: merging PDFs offline, making scanned PDFs searchable, and annotating/signing a PDF. Each guide should answer the task directly, show actual steps, state whether Pro is needed, and link to the relevant feature and download. Expand based on real search queries and support questions, not mass-produced keyword pages.

## 4. Technical approach

Use **Astro with static HTML, MDX guides, and small React islands** for the sample interaction. This fits a content-focused product site and allows selective interaction without making all content depend on JavaScript. See [Astro's architecture guidance](https://docs.astro.build/en/concepts/why-astro/).

Keep the site in a separate `website/` package with its own scripts and dependencies so desktop builds remain independent. Deploy to a static CDN host with HTTPS, custom-domain support, preview deployments, and redirects. Select the provider during implementation based on the user's existing hosting accounts.

Maintain a central content configuration for product name, price, trial terms, published version, download URLs, Store URL, and support destinations. Published version must reflect an available artifact rather than automatically copying the desktop development version. Keep payment fulfillment in a separate server-side service; private license-signing keys never belong in website code.

## 5. SEO and performance

- Deliver crawlable HTML, unique titles/descriptions, one clear primary heading per page, canonical URLs, internal links, descriptive image alternatives, and social preview images.
- Generate an XML sitemap and production robots.txt. Keep preview deployments out of search; verify production is indexable. Provide real 404 responses and redirects for changed URLs.
- Preserve existing purchase links, including the current `/#pricing` entry point. Plan migration from the GitHub Pages site using permanent redirects where hosting supports them; otherwise retain a useful migration page and update owned links.
- Add accurate SoftwareApplication, Organization, and applicable BreadcrumbList structured data. Keep offers consistent with visible pricing and never invent ratings. Validate applicable markup against [Google's software app guidance](https://developers.google.com/search/docs/appearance/structured-data/software-app); rich results are not guaranteed.
- Optimize responsive screenshots, reserve media dimensions, minimize font downloads and JavaScript, and lazy-load below-the-fold media. Target field Core Web Vitals at the 75th percentile: LCP at most 2.5 seconds, INP at most 200 milliseconds, CLS at most 0.1. Use lab testing before traffic exists and field measurements afterward. See [Core Web Vitals](https://web.dev/articles/vitals).
- Verify the production domain in Google Search Console and Bing Webmaster Tools. Submit the sitemap and inspect key URLs. Link the site from the app, Store listing when live, and relevant owned profiles.

Discovery and ranking are different outcomes. Google says crawling can take days to weeks, and requesting indexing does not guarantee inclusion. Set launch goals around discoverability and useful content rather than promises of immediate first-page rankings. See [Google's indexing guidance](https://developers.google.com/search/docs/crawling-indexing/ask-google-to-recrawl).

## 6. Pricing, trust, and release dependencies

- Start from the current product offer: free tools, a seven-day Pro trial beginning with first Pro use, and the current $29 launch / $39 regular one-time Pro price. Confirm the public offer before launch and explain taxes, refund terms, device allowance, and covered major versions clearly. Do not promise all future major upgrades.
- Explain that core document operations run locally. Optional cloud AI sends selected content to the configured provider; some features need network access or downloads. Avoid blanket “nothing ever leaves your PC” claims. Explain bring-your-own-key AI and separate provider charges.
- Show real screenshots and demonstrations. Publish measured results only when methodology and sample files support them. Do not fabricate testimonials, download counts, or certification badges.
- The repository version is 1.1.0, but the previous test AppX is not a public 1.1.0 release. Build and verify a distributable before enabling its download. Show a Microsoft Store badge only after the listing is live.
- Checkout and automatic license delivery still need implementation and end-to-end verification. Connect the chosen hosted checkout to server-side fulfillment, verify webhook signatures, deduplicate events, and test successful, failed, and repeated payment notifications. Publish purchase terms consistent with the actual offline-license behavior.
- Publish real support and privacy URLs for the app and Store configuration. Verify that support and AI-output reports reach the intended destination. Never automatically include a user's document in a report.

## 7. Delivery phases and acceptance

| Phase | Deliverable | Completion criteria |
| --- | --- | --- |
| 1. Brand and content | Brand/domain shortlist, final offer, page copy, screenshot list | Claims checked against the app; missing launch inputs recorded |
| 2. Visual prototype | Responsive homepage and sample interaction | Clear download action, readable product visuals, keyboard and reduced-motion support |
| 3. Site implementation | Core pages, three guides, content config, SEO metadata | Static build passes; internal links, canonical URLs, sitemap and page titles validated |
| 4. Integrations | Downloads, checkout/fulfillment, support, public policies | Available release verified; purchase and support flows tested end to end |
| 5. Launch | Production domain, indexing setup, analytics | HTTPS and production crawlability verified; no broken or test purchase/download links |
| 6. Improve monthly | Query/content review and conversion improvements | Changes based on search impressions, useful traffic, download clicks and confirmed purchases |

Before launch, test on mobile and desktop, check keyboard navigation and contrast, review performance, validate structured data, and run link checks. Measure website download clicks, checkout starts, and backend-confirmed purchases without collecting document content or API keys. Keep site analytics separate from desktop-app telemetry.

Inputs needed before production: final brand/domain, approved downloadable release or live Store listing, configured checkout and fulfillment, working support destination, and finalized purchase/privacy terms. Design and local implementation can proceed while those inputs are prepared.
