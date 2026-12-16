# Signing the Windows builds

The installers this repository produces are unsigned unless they are built
with a certificate present. This file is how that is done, and why it is set
up the way it is.

Nothing here is secret. A certificate thumbprint is public, it is part of
every signature. What is not in this repository is the certificate itself,
which lives on a hardware token, and cannot be copied off it by design.

## What signing does and does not fix

Signing puts a verified publisher name in front of the person installing the
app, in place of "Unknown publisher". That is the whole of the immediate
benefit on Windows.

It does **not** make the SmartScreen warning disappear on the day the first
signed build ships. SmartScreen reputation is tied to the certificate's
thumbprint and accrues from real installs over time. Microsoft removed the
instant-reputation advantage that EV certificates used to carry in 2024, so
an EV certificate does not shortcut this either, and is not worth its price
for that reason alone. The warning fades as installs accumulate, and a new
certificate starts that count again from zero.

macOS is a different story: a Developer ID signature plus notarisation does
remove the Gatekeeper refusal outright, with no reputation period.

## The certificate

An individual-validation code signing certificate. The subject's common name
is the holder's legal name, as validated against government ID, and that name
is what Windows shows at install time, permanently and publicly.

Since June 2023 the private key for any publicly trusted code signing
certificate must sit on hardware certified to FIPS 140-2 Level 2 or better.
In practice that is one of:

- a USB token the certificate authority ships, which means signing happens on
  a machine with the token physically plugged in, or
- a cloud HSM the authority hosts, which can be driven from CI over an API,
  for a subscription on top of the certificate.

This project uses the token. The desktop build is run by hand from the
Actions tab anyway, so there is no pipeline that needs to sign unattended,
and the token costs nothing per month.

Do not use a certificate sold for open source signing. Those are licensed for
non-commercial use and write "Open Source Developer" into the subject, which
is not what a paid application should be claiming.

## Prerequisites, once

1. **The token's middleware.** Whatever driver the certificate authority
   ships with the token, usually SafeNet Authentication Client. Once it is
   installed and the token is plugged in, the certificate appears in the
   current user's `My` certificate store and `signtool` can find it.

2. **Windows SDK signing tools.** `signtool.exe` is not on this machine by
   default. Install the Windows SDK and select only *Windows SDK Signing
   Tools for Desktop Apps*; the rest is not needed.

3. **The thumbprint.** Read it off the installed certificate:

   ```powershell
   Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert |
     Select-Object Thumbprint, Subject, NotAfter
   ```

4. **The name.** `author` in `desktop/package.json` sets the MSI's
   `Manufacturer` field, and nothing makes that agree with the certificate
   except setting it. Put the certificate's common name there, exactly as the
   authority issued it. `productName` stays `Rev2Rev`, so the Start menu, the
   window title and the installer UI are unaffected; only the publisher field
   changes.

## Building a signed installer

Signing is passed in on the command line rather than committed to
`desktop/package.json`, so that anyone building from source under the AGPL
gets a working unsigned build instead of a failure about a missing
certificate.

```bash
npm run build:desktop
cd desktop
npx electron-builder --win \
  -c.win.signtoolOptions.certificateSha1=<thumbprint> \
  -c.win.signtoolOptions.signingHashAlgorithms=sha256
```

The token will ask for its PIN. It asks once per file signed unless the
middleware is set to keep a single logon for the session, which is worth
turning on: electron-builder signs the application executable, the NSIS
installer and the MSI separately.

Timestamping is on by default, against DigiCert's server. Leave it on. A
signature without a timestamp stops verifying the day the certificate
expires, which breaks installers already in circulation, years later, with
nothing to show why.

## Checking before it goes out

```bash
node tools/check-signature.js --all
```

It reads each `.exe` and `.msi` in `desktop/dist` and fails on anything that
would embarrass you later: not signed, signed but not timestamped, a chain
Windows will not trust, a certificate close to expiry, or an MSI whose
`Manufacturer` does not match the name on the certificate.

Run it on the files you are about to send, not on the files you built an hour
ago, and never skip it because the build printed no errors. electron-builder
will happily produce an unsigned installer if the token was not plugged in.
