/**
 * Tell IndexNow which pages changed, after a deploy.
 *
 *   node tools/indexnow.js --changed "<newline or comma separated paths>"
 *   node tools/indexnow.js --all
 *   node tools/indexnow.js --all --dry        print the request, send nothing
 *
 * IndexNow is a ping, not a ranking signal: it tells Bing, Yandex, Seznam and
 * Naver that a URL changed so they re-crawl sooner than their own schedule
 * would. Google does not take part, so this changes nothing there.
 *
 * It asks that you submit what actually changed rather than your whole site on
 * every deploy, so the --changed form maps the files a push touched onto the
 * URLs they build, and submits nothing when a push touched no page.
 *
 * The key is not a secret. The protocol works by serving it at a public URL on
 * the domain, which is how it proves the submitter controls the domain, so it
 * is committed like any other site file.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");

const args = process.argv.slice(2);
const flag = (name, fallback = "") => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const has = (name) => args.includes(name);

const HOST = flag("--host", "rev2rev.com");
const ENDPOINT = "https://api.indexnow.org/indexnow";

const keyFile = path.join(root, "site-src", "indexnow.key");
if (!fs.existsSync(keyFile)) throw new Error(`no key at ${keyFile}`);
const KEY = fs.readFileSync(keyFile, "utf8").trim();
if (!/^[A-Za-z0-9-]{8,128}$/.test(KEY)) {
  throw new Error("the IndexNow key must be 8-128 characters of [A-Za-z0-9-]");
}

/** Every page the site builds, as the path it is served at. */
const PAGES = {
  "": "site-src/home.html",
  "pricing/": "site-src/pricing.html",
  "desktop/": "site-src/desktop.html",
  "privacy/": "site-src/privacy.html",
  "terms/": "site-src/terms.html",
  "refunds/": "site-src/refunds.html",
};

/**
 * Files that change every page at once: the shell they all share, the
 * stylesheet, the build itself, and the application the home page carries.
 */
const CHANGES_EVERYTHING = [
  "site-src/layout.html",
  "site-src/site.css",
  "site-src/site.js",
  "tools/build-site.js",
  "tools/build-web.js",
  "web/",
  "src/",
];

const url = (p) => `https://${HOST}/${p}`;

function changedUrls(paths) {
  const touched = paths
    .flatMap((p) => p.split(/[\n,]/))
    .map((p) => p.trim().replace(/\\/g, "/"))
    .filter(Boolean);

  if (
    touched.some((f) =>
      CHANGES_EVERYTHING.some((w) => f === w || f.startsWith(w)),
    )
  ) {
    return Object.keys(PAGES).map(url);
  }
  const hit = Object.entries(PAGES)
    .filter(([, file]) => touched.includes(file))
    .map(([p]) => url(p));
  return [...new Set(hit)];
}

const urls = has("--all")
  ? Object.keys(PAGES).map(url)
  : changedUrls([flag("--changed")]);

if (!urls.length) {
  process.stdout.write(
    "IndexNow: no page changed in this push, nothing submitted\n",
  );
  process.exit(0);
}

const body = {
  host: HOST,
  key: KEY,
  keyLocation: `https://${HOST}/${KEY}.txt`,
  urlList: urls,
};

process.stdout.write(
  `IndexNow: ${urls.length} URL(s)\n` +
    urls.map((u) => "  " + u).join("\n") +
    "\n",
);

if (has("--dry")) {
  process.stdout.write("--dry: not sent\n");
  process.exit(0);
}

const res = await fetch(ENDPOINT, {
  method: "POST",
  headers: { "Content-Type": "application/json; charset=utf-8" },
  body: JSON.stringify(body),
});
const text = await res.text().catch(() => "");

// 200 accepted, 202 accepted with the key still to be checked. Both are fine.
if (res.status === 200 || res.status === 202) {
  process.stdout.write(`IndexNow: ${res.status} ${res.statusText}\n`);
  process.exit(0);
}

// 403 and 422 mean the setup is wrong — the key is not reachable, or the URLs
// do not belong to the host. Those want fixing, so they fail loudly.
if (res.status === 403 || res.status === 422 || res.status === 400) {
  process.stderr.write(
    `::error::IndexNow rejected the submission: ${res.status} ${res.statusText} ${text}\n`,
  );
  process.exit(1);
}

// Anything else is their service having a moment. The site is already live;
// a missed ping is not worth failing a deploy over.
process.stderr.write(
  `::warning::IndexNow did not accept the ping: ${res.status} ${res.statusText} ${text}\n`,
);
process.exit(0);
