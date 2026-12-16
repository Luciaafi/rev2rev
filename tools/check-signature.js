/**
 * Check what a built Windows installer actually says about who made it.
 *
 *   node tools/check-signature.js [file ...]
 *   node tools/check-signature.js --all      # everything in desktop/dist
 *
 * Run it on every installer before it goes to a customer. Four things go
 * wrong quietly here, and none of them are visible by looking at the file:
 *
 *  - Not signed at all, because no signing session was open and the build
 *    carried on without one.
 *  - Signed but not timestamped. A signature without a timestamp stops
 *    verifying the day the certificate expires, so installers already in
 *    circulation start warning again, years later, for no visible reason.
 *  - Signed by a certificate Windows does not chain to a trusted root, which
 *    looks fine on the machine that signed it and fails everywhere else.
 *  - Signed correctly, but the MSI's Manufacturer field says something else.
 *    Windows then shows one name in the install prompt and another in Add or
 *    Remove Programs, which is what IT departments notice first.
 *
 * Windows only: it reads the Authenticode signature through PowerShell and
 * the MSI property table through the Windows Installer COM object.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "desktop", "dist");

const args = process.argv.slice(2);
let files = args.filter((a) => !a.startsWith("--"));
if (args.includes("--all") || !files.length) {
  if (!fs.existsSync(DIST)) {
    process.stderr.write(
      `no desktop/dist — run the desktop build first, or name a file\n`,
    );
    process.exit(1);
  }
  files = fs
    .readdirSync(DIST)
    .filter((f) => /\.(exe|msi)$/i.test(f))
    .map((f) => path.join(DIST, f));
}
if (!files.length) {
  process.stderr.write(`no .exe or .msi found in ${DIST}\n`);
  process.exit(1);
}

if (process.platform !== "win32") {
  process.stderr.write(
    "check-signature only runs on Windows: it reads the Authenticode\n" +
      "signature and the MSI property table through Windows itself.\n",
  );
  process.exit(1);
}

const ok = (s) => `  ok    ${s}`;
const bad = (s) => `  FAIL  ${s}`;
const warn = (s) => `  warn  ${s}`;

/** Run a PowerShell snippet and parse the single JSON object it prints. */
function ps(script) {
  const out = execFileSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf8", maxBuffer: 8 << 20 },
  );
  const text = out.trim();
  if (!text) return null;
  return JSON.parse(text);
}

/** The Authenticode signature, as Windows sees it. */
function signature(file) {
  return ps(
    `$ErrorActionPreference='Stop';` +
      `$s = Get-AuthenticodeSignature -LiteralPath ${JSON.stringify(file)};` +
      `[pscustomobject]@{` +
      ` status = [string]$s.Status;` +
      ` message = [string]$s.StatusMessage;` +
      ` subject = [string]$s.SignerCertificate.Subject;` +
      ` issuer = [string]$s.SignerCertificate.Issuer;` +
      ` notAfter = [string]$s.SignerCertificate.NotAfter;` +
      ` thumbprint = [string]$s.SignerCertificate.Thumbprint;` +
      ` timestamped = [bool]$s.TimeStamperCertificate` +
      `} | ConvertTo-Json -Compress`,
  );
}

/** One property out of an MSI's Property table. */
function msiProperty(file, name) {
  const got = ps(
    `$ErrorActionPreference='Stop';` +
      `$i = New-Object -ComObject WindowsInstaller.Installer;` +
      `$db = $i.GetType().InvokeMember('OpenDatabase','InvokeMethod',$null,$i,@(${JSON.stringify(file)},0));` +
      `$q = "SELECT Value FROM Property WHERE Property='${name}'";` +
      `$v = $db.GetType().InvokeMember('OpenView','InvokeMethod',$null,$db,@($q));` +
      `$v.GetType().InvokeMember('Execute','InvokeMethod',$null,$v,$null) | Out-Null;` +
      `$r = $v.GetType().InvokeMember('Fetch','InvokeMethod',$null,$v,$null);` +
      `$out = if ($r) { [string]$r.GetType().InvokeMember('StringData','GetProperty',$null,$r,@(1)) } else { '' };` +
      `[pscustomobject]@{ value = $out } | ConvertTo-Json -Compress`,
  );
  return got ? got.value : "";
}

/** "CN=Some Name, O=..., C=GB" -> "Some Name" */
function commonName(subject) {
  if (!subject) return "";
  const m = subject.match(/(?:^|,\s*)CN=("([^"]*)"|[^,]*)/);
  if (!m) return "";
  return (m[2] !== undefined ? m[2] : m[1]).trim();
}

let failures = 0;
let warnings = 0;
const say = (line) => process.stdout.write(line + "\n");

for (const file of files) {
  if (!fs.existsSync(file)) {
    say(`\n${file}`);
    say(bad("no such file"));
    failures++;
    continue;
  }
  const size = (fs.statSync(file).size / (1024 * 1024)).toFixed(1);
  say(`\n${path.basename(file)}  ${size} MB`);

  let sig;
  try {
    sig = signature(file);
  } catch (e) {
    say(bad(`could not read the signature: ${e.message.split("\n")[0]}`));
    failures++;
    continue;
  }

  const cn = commonName(sig.subject);

  if (sig.status === "NotSigned") {
    say(bad("not signed — Windows will call this an unrecognised app"));
    failures++;
  } else if (sig.status === "Valid") {
    say(ok(`signed by ${cn || sig.subject}`));
    say(`        issuer ${commonName(sig.issuer) || sig.issuer}`);
    const left = Math.round(
      (new Date(sig.notAfter) - Date.now()) / 86400000,
    );
    if (Number.isFinite(left)) {
      const when = `certificate expires ${new Date(sig.notAfter).toISOString().slice(0, 10)} (${left} days)`;
      if (left < 30) {
        say(warn(when));
        warnings++;
      } else {
        say(ok(when));
      }
    }
  } else {
    say(bad(`signature status ${sig.status}: ${sig.message}`));
    failures++;
  }

  if (sig.status !== "NotSigned") {
    if (sig.timestamped) {
      say(ok("timestamped, so it keeps verifying after the certificate expires"));
    } else {
      say(
        bad(
          "no timestamp — this signature dies with the certificate; re-sign with /tr",
        ),
      );
      failures++;
    }
  }

  // The MSI carries its own idea of who published it, and nothing makes it
  // agree with the certificate except checking.
  if (/\.msi$/i.test(file)) {
    let manufacturer = "";
    try {
      manufacturer = msiProperty(file, "Manufacturer");
    } catch (e) {
      say(warn(`could not read the MSI Manufacturer: ${e.message.split("\n")[0]}`));
      warnings++;
    }
    if (manufacturer) {
      if (!cn) {
        say(`        MSI Manufacturer ${manufacturer}`);
      } else if (manufacturer === cn) {
        say(ok(`MSI Manufacturer matches the certificate (${manufacturer})`));
      } else {
        say(
          bad(
            `MSI Manufacturer is "${manufacturer}" but the certificate says ` +
              `"${cn}" — set "author" in desktop/package.json to the ` +
              `certificate's common name`,
          ),
        );
        failures++;
      }
    }
  }
}

process.stdout.write(
  `\n${failures} failure(s), ${warnings} warning(s)\n` +
    (failures ? "Do not send these to a customer.\n" : ""),
);
process.exit(failures ? 1 : 0);
