# Microsoft Store release

The Store edition uses the stable electron-builder AppX target. Microsoft
accepts `.appx` for full-trust desktop apps alongside `.msix`; switching to the
beta MSIX target is unnecessary. The website's NSIS installer remains available.
The Store edition is free to download, with optional externally purchased Pro
licenses. It does not implement Microsoft Store purchases or entitlements.

## Configure the reserved product

In Partner Center, reserve an app name and open **Product identity**. Copy
`build/store-identity.example.json` to `build/store-identity.json` and replace:

| JSON field | Partner Center field |
| --- | --- |
| `identityName` | Package/Identity/Name |
| `publisher` | Package/Identity/Publisher (the entire `CN=…` value) |
| `publisherDisplayName` | Package/Properties/PublisherDisplayName |
| `displayName` | Your reserved display name |
| `supportUrl` | Your public support form/contact page, capable of receiving AI reports |
| `privacyPolicyUrl` | Your published privacy-policy HTTPS URL |

The local identity file is ignored by Git. Never guess these values. Exact
identity matches are necessary for submission and for later upgrades.

Replace the development public license key in `electron/ipc/license.cjs` with
your production Ed25519 public key. Use the same public key on macOS. If you have
already issued production licenses, reuse that key pair. Otherwise run
`npm run license:genkey` once in a private terminal and save the private key in
your password manager or fulfillment backend secrets. Never put the private key
in this repository, build configuration, app package or certification notes.
License signing is separate from Windows package/code signing.

## Build

Run on Windows with Node.js and npm dependencies installed:

```powershell
.\scripts\fetch-helpers.ps1
npm run store:check
npm run dist:store
```

The build emits `release/store/PDF-Editor-Store-<version>-x64.appx` and
`store-build.json`. It generates app-branded tile images, bundles qpdf and
LibreOffice, excludes downloaded installer archives, and requires a production
license key. Windows 10 version 2004 or newer and Windows 11 are declared; x64
is the only native build provided. Do not advertise native ARM64 support.

The submission package is unsigned. Microsoft signs it after certification;
you do not need to buy a signing certificate for this Store-only package. The
Store build ignores website code-signing credentials so a different certificate
subject cannot replace your Partner Center publisher identity. Website EXE
distribution has its own trusted code-signing requirements.

For packaging verification before the identity and production key are ready:

```powershell
npm run dist:store:test
npm run store:verify
```

This emits a clearly named `TEST` package in `release/store-test` using a test
identity and your current license key. **Never submit this package.** Unsigned
packages cannot be installed normally. For sideloaded testing, use your own test
certificate, sign the package with a matching publisher subject, and follow
Microsoft’s documented sideloading process on a dedicated test machine.

`store:verify` runs the unpacked Store-marked executable with an isolated test
profile, checks seven runtime behaviors, and converts a fixture using bundled
LibreOffice and validates its PDF with bundled qpdf. Reports and screenshots are
under `release/store-runtime-check`. This checks the packaged application folder;
it does not replace testing an installed package under Windows package identity.

## Store-specific behavior

- Windows owns PDF file association registration through the manifest. Users
  can select PDF Editor in Open with / Default apps; the app does not force a
  default-handler change.
- The Store edition does not write the website edition's Explorer Combine or
  Convert registry commands. Those would contain versioned WindowsApps paths.
  The existing in-app Combine and Convert tools remain available.
- Store data uses a separate `PDF Editor Store` profile. Website settings and
  activation are not automatically migrated. Existing valid license keys can
  be pasted into the Store edition.
- Windows supplies the packaged app identity. There is no self-updater or
  startup task; Store package updates are delivered by Microsoft.
- Full trust is required for Electron and bundled conversion engines. Outbound
  internet, local-network access (including user-configured AI), and webcam
  scanning are declared. No microphone capability is requested.
- Packaged builds ignore `PDFEDITOR_DEBUG_ENTITLEMENT`; reviewers need a real
  signed Pro license to test Pro tools.

## Listing and certification

Prepare the screenshots, icon, support contact/URL, product description, age
rating answers, license terms and a public HTTPS privacy-policy URL. The in-app
policy is `resources/PRIVACY.txt` (About → Privacy). Review it against your actual
checkout and support practices, add a direct privacy contact to your published
copy, and host that copy on the product website. A bundled policy alone is not
the public URL required by the listing.

Describe the free/Pro split clearly; mark the Pro upgrade as an additional
purchase. AI is optional, requires a user-selected provider, and may incur that
provider's charges. English OCR is bundled; other languages download data.
Independent veraPDF validation requires separately installed veraPDF and Java;
do not imply that it is bundled. Do not advertise Explorer context menu verbs
for the Store edition.

Disclose live generative AI in the listing and Partner Center submission. AI
Assistant and AI Tools include report actions that let users redact a response,
copy a report, and open your configured support page. That page must actually
accept reports, and you must review and respond to them. This prepares for the
published Store policy 11.16 (version 7.20, effective October 22, 2026):
https://learn.microsoft.com/en-us/windows/apps/publish/store-policies#1116-live-generative-ai-content

Before submission, verify on a clean machine:

1. Package installation, first launch, update from an earlier Store build, and
   uninstall; free tools work before activation.
2. Open with and second-instance PDF activation, save/save-as, print and export.
3. Offline English OCR, qpdf tools and LibreOffice conversions from the package.
4. A real Pro license activates and survives restart/update; invalid keys fail.
5. Camera access, optional AI and local endpoints, protected API credentials,
   encrypted recovery and recovery after a crash.
6. Privacy policy opens with no document loaded; Explorer registry controls
   are absent; no writes are attempted inside the installed package directory.
7. Run the Windows App Certification Kit and retain its results. Review any
   findings against the requirements for full-trust desktop packages.

Use the following starting point for **Notes for certification**, replacing
the bracketed fields before submission:

> PDF Editor is a full-trust local desktop PDF editor. runFullTrust is required
> for Electron and bundled qpdf/LibreOffice conversion processes. Documents are
> processed locally except when the user explicitly requests optional AI or
> network operations. Free features work without registration. Pro is a one-time
> external purchase; use the following review license: [SIGNED REVIEW LICENSE].
> Activate through Help → Licence. Camera scanning uses webcam permission.
> AI testing requires a configured provider/key or local endpoint; instructions:
> [TEST SETUP]. qpdf and LibreOffice are bundled and require no separate install.

Increase `package.json` version for every update, keep the product identity
unchanged, and keep the fourth Store version component at zero.

References:

- https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-package-requirements
- https://learn.microsoft.com/en-us/windows/apps/publish/get-started
- https://learn.microsoft.com/en-us/windows/apps/distribute-through-store/how-to-distribute-your-win32-app-through-microsoft-store
