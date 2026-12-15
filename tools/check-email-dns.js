/**
 * Check the domain's mail DNS, and that the website's records survived it.
 *
 *   node tools/check-email-dns.js [--domain rev2rev.com]
 *
 * Run it after each change at the registrar. Two mistakes here are silent and
 * expensive: leaving the old SPF record in place beside the new one, which
 * makes SPF fail outright rather than merge, and editing the apex records in a
 * way that takes the website down while you are thinking about mail.
 *
 * DNS changes are not instant. A result here reflects what a resolver can see
 * now; if you have just saved a record, wait and run it again.
 */
import { promises as dns } from "node:dns";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const DOMAIN = flag("--domain", "rev2rev.com");

// The four addresses GitHub Pages serves apex domains from. If these stop
// being what the apex resolves to, the website is down.
const PAGES_IPS = [
  "185.199.108.153",
  "185.199.109.153",
  "185.199.110.153",
  "185.199.111.153",
];

const resolver = new dns.Resolver();
resolver.setServers(["8.8.8.8", "1.1.1.1"]);

const ok = (s) => `  ok    ${s}`;
const warn = (s) => `  warn  ${s}`;
const bad = (s) => `  FAIL  ${s}`;

let failures = 0;
let warnings = 0;
const say = (line) => {
  if (line.startsWith("  FAIL")) failures++;
  if (line.startsWith("  warn")) warnings++;
  process.stdout.write(line + "\n");
};

const tryResolve = async (fn, ...a) => {
  try {
    return await fn.apply(resolver, a);
  } catch {
    return null;
  }
};

process.stdout.write(`\n${DOMAIN}\n\n`);

// --- the website, first, because mail work is where it gets broken ---------
process.stdout.write("Website (must not change)\n");
const a = await tryResolve(resolver.resolve4, DOMAIN);
if (!a) {
  say(bad("the apex has no A records at all — the website is down"));
} else {
  const missing = PAGES_IPS.filter((ip) => !a.includes(ip));
  const extra = a.filter((ip) => !PAGES_IPS.includes(ip));
  if (missing.length)
    say(bad(`missing GitHub Pages address(es): ${missing.join(", ")}`));
  if (extra.length) say(warn(`unexpected A record(s): ${extra.join(", ")}`));
  if (!missing.length && !extra.length)
    say(ok(`all four GitHub Pages addresses present`));
}
const wwwCname = await tryResolve(resolver.resolveCname, "www." + DOMAIN);
if (wwwCname?.length) say(ok(`www points to ${wwwCname[0]}`));
else say(warn("www has no CNAME"));

// --- mail ------------------------------------------------------------------
process.stdout.write("\nMail\n");
const mx = await tryResolve(resolver.resolveMx, DOMAIN);
if (!mx?.length) {
  say(bad("no MX records — this domain cannot receive mail"));
} else {
  const hosts = mx.map((m) => m.exchange.toLowerCase());
  const google = hosts.some((h) => h.endsWith("google.com"));
  const namecheap = hosts.some((h) => h.includes("registrar-servers.com"));
  if (google && namecheap) {
    say(
      bad(
        "both Google and Namecheap MX records are present — mail will split unpredictably",
      ),
    );
    say(
      bad(
        "remove the eforward* records, and turn off Email Forwarding in the Namecheap dashboard",
      ),
    );
  } else if (google) {
    say(ok(`mail goes to Google: ${hosts.join(", ")}`));
  } else if (namecheap) {
    say(warn(`still on Namecheap forwarding: ${hosts.join(", ")}`));
  } else {
    say(warn(`mail goes to: ${hosts.join(", ")}`));
  }
}

const txt =
  (await tryResolve(resolver.resolveTxt, DOMAIN))?.map((r) => r.join("")) ?? [];
const spf = txt.filter((t) => t.toLowerCase().startsWith("v=spf1"));
if (spf.length === 0) {
  say(
    bad("no SPF record — your mail is far more likely to be filtered as spam"),
  );
} else if (spf.length > 1) {
  // RFC 7208: more than one SPF record is a permanent error. Receivers do not
  // pick the better one; they fail the check entirely.
  say(
    bad(
      `${spf.length} SPF records — this is a permanent error, and SPF fails completely`,
    ),
  );
  spf.forEach((s) => say(bad(`  ${s}`)));
} else {
  const one = spf[0];
  const hasGoogle = one.includes("_spf.google.com");
  const hasOld = one.includes("registrar-servers.com");
  if (hasGoogle && !hasOld) say(ok(`SPF authorises Google: ${one}`));
  else if (hasGoogle && hasOld)
    say(warn(`SPF still lists the old forwarder too: ${one}`));
  else say(warn(`SPF does not mention Google: ${one}`));
}

const verification = txt.filter((t) =>
  t.startsWith("google-site-verification="),
);
say(
  verification.length
    ? ok("Google's domain verification record is present")
    : warn(
        "no google-site-verification record (fine once the domain is verified)",
      ),
);

const dkim = await tryResolve(
  resolver.resolveTxt,
  `google._domainkey.${DOMAIN}`,
);
if (dkim?.length) {
  const joined = dkim.map((r) => r.join("")).join("");
  say(
    joined.includes("p=")
      ? ok(`DKIM published (${joined.length} characters)`)
      : bad("a DKIM record exists but carries no key"),
  );
} else {
  say(
    warn(
      "no DKIM record at google._domainkey — generate it in the Admin console",
    ),
  );
}

const dmarc = (await tryResolve(resolver.resolveTxt, `_dmarc.${DOMAIN}`))?.map(
  (r) => r.join(""),
);
if (dmarc?.length) {
  const d = dmarc.find((t) => t.toLowerCase().startsWith("v=dmarc1"));
  if (!d) say(bad("a _dmarc record exists but is not a DMARC policy"));
  else {
    const policy = (d.match(/\bp=(\w+)/) || [])[1];
    say(ok(`DMARC published with p=${policy}`));
    if (policy === "none") {
      say(
        warn(
          "p=none only reports; tighten to quarantine once the reports look clean",
        ),
      );
    }
  }
} else {
  say(warn("no DMARC record — add one, starting at p=none"));
}

process.stdout.write(
  `\n${failures} failure(s), ${warnings} warning(s)\n` +
    (failures
      ? "Fix the failures before sending anything from this domain.\n"
      : ""),
);
process.exit(failures ? 1 : 0);
