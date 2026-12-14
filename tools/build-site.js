/**
 * Assemble site/ — the public web version, for a static host.
 *
 * It is web/ with three differences, all of them about the promise the page
 * makes. The Google Fonts stylesheet goes and the two brand faces are carried
 * with the site, so no visitor's browser announces itself to a third party
 * just by opening a drawing checker. A Content-Security-Policy is added that
 * forbids the page to reach the network at all, so "nothing leaves this
 * device" is enforced by the browser rather than promised by the author. And
 * the small files a host expects — robots.txt, 404.html, CNAME — are written.
 *
 *   node tools/build-site.js [--domain rev2rev.com] [--no-domain]
 *
 * Run tools/build-web.js first; this copies what that produced.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const web = path.join(root, "web");
const site = path.join(root, "site");

const args = process.argv.slice(2);
const at = args.indexOf("--domain");
const domain = args.includes("--no-domain") ? null : at >= 0 ? args[at + 1] : "rev2rev.com";

if (!fs.existsSync(path.join(web, "index.html")) || !fs.existsSync(path.join(web, "engine"))) {
  throw new Error("web/ is not built — run node tools/build-web.js first");
}

fs.rmSync(site, { recursive: true, force: true });

/** Everything in web/ except the browser-only sources the build already inlined. */
const SKIP = new Set(["shim"]);
let files = 0;
let bytes = 0;

function copyTree(from, to) {
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const a = path.join(from, entry.name);
    const b = path.join(to, entry.name);
    if (entry.isDirectory()) {
      copyTree(a, b);
      continue;
    }
    fs.mkdirSync(path.dirname(b), { recursive: true });
    fs.copyFileSync(a, b);
    bytes += fs.statSync(b).size;
    files++;
  }
}
copyTree(web, site);

// --- the two brand faces, carried with the site ------------------------------
// From the @fontsource packages when they are installed; without them the page
// falls back to the system sans, which is no disaster, so this is not an error.
const WANT = [
  ["@fontsource/inter", ["inter-latin-400-normal.woff2", "inter-latin-500-normal.woff2", "inter-latin-600-normal.woff2"]],
  ["@fontsource/manrope", ["manrope-latin-500-normal.woff2", "manrope-latin-700-normal.woff2", "manrope-latin-800-normal.woff2"]],
];
const kept = [];
for (const [pkg, names] of WANT) {
  for (const name of names) {
    const from = path.join(root, "node_modules", pkg, "files", name);
    if (!fs.existsSync(from)) continue;
    fs.mkdirSync(path.join(site, "fonts"), { recursive: true });
    fs.copyFileSync(from, path.join(site, "fonts", name));
    bytes += fs.statSync(path.join(site, "fonts", name)).size;
    files++;
    kept.push(name);
  }
}
const faces = kept
  .map((f) => {
    const family = /^manrope/i.test(f) ? "Manrope" : "Inter";
    const weight = (f.match(/-(\d{3})-/) || [, "400"])[1];
    return `@font-face{font-family:"${family}";src:url("fonts/${f}") format("woff2");font-weight:${weight};font-style:normal;font-display:swap;}`;
  })
  .join("\n");

// --- the page ----------------------------------------------------------------
// 'wasm-unsafe-eval' is what the image codecs need to be compiled at all; it
// does not let the page run PDF JavaScript, which pdf.js is configured never
// to do. connect-src is the line that matters: no origin is listed, so a fetch
// or an XHR to anywhere, this site included, is refused by the browser. The
// page only ever reads files the visitor hands it.
const CSP =
  "default-src 'none'; " +
  "script-src 'self' 'wasm-unsafe-eval' blob:; " +
  "worker-src 'self' blob:; " +
  "style-src 'self' 'unsafe-inline'; " +
  "font-src 'self'; " +
  "img-src 'self' blob: data:; " +
  "connect-src 'self' blob: data:; " +
  "base-uri 'none'; " +
  "form-action 'none'";

// frame-ancestors is ignored in a <meta> element and only works as a real
// header, so it is added where the host will send one.
const CSP_HEADER = CSP + "; frame-ancestors 'none'";

let html = fs.readFileSync(path.join(site, "index.html"), "utf8");
html = html.replace(/\s*<link rel="preconnect"[^>]*>/g, "");
html = html.replace(
  /\s*<link href="https:\/\/fonts\.googleapis\.com[^>]*>/,
  faces ? `\n<style>\n${faces}\n</style>` : "",
);
html = html.replace(
  /<meta name="viewport"[^>]*>/,
  (m) => `${m}\n<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
);
fs.writeFileSync(path.join(site, "index.html"), html);

// --- what a host expects -----------------------------------------------------
fs.writeFileSync(path.join(site, ".nojekyll"), "");
fs.writeFileSync(
  path.join(site, "robots.txt"),
  `User-agent: *\nAllow: /\n${domain ? `Sitemap: https://${domain}/sitemap.xml\n` : ""}`,
);
if (domain) {
  fs.writeFileSync(path.join(site, "CNAME"), domain + "\n");
  fs.writeFileSync(
    path.join(site, "sitemap.xml"),
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      `  <url><loc>https://${domain}/</loc></url>\n` +
      "</urlset>\n",
  );
}
// Netlify and Cloudflare Pages read this; GitHub Pages ignores it harmlessly.
fs.writeFileSync(
  path.join(site, "_headers"),
  [
    "/*",
    `  Content-Security-Policy: ${CSP_HEADER}`,
    "  X-Content-Type-Options: nosniff",
    "  Referrer-Policy: no-referrer",
    "  Cross-Origin-Opener-Policy: same-origin",
    "",
    "/vendor/wasm/*.wasm",
    "  Content-Type: application/wasm",
    "",
  ].join("\n"),
);
// A static host with no rewrite rules still has to answer an unknown path.
fs.copyFileSync(path.join(site, "index.html"), path.join(site, "404.html"));

const mb = (bytes / 1024 / 1024).toFixed(2);
process.stdout.write(
  `site/ built: ${files} files, ${mb} MB, ${kept.length ? "fonts carried with it" : "system fonts"}` +
    `${domain ? `, for ${domain}` : ""}\n`,
);
