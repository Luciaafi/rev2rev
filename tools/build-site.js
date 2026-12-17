/**
 * Assemble site/ — rev2rev.com — from web/ and site-src/.
 *
 * The site is a handful of pages around the tool, not a second copy of it.
 * The home page's hero *is* the application: its markup and its stylesheet are
 * lifted out of web/index.html, the same file the desktop app's window and the
 * published artifact use, so there is one interface to maintain and the site
 * cannot drift away from the thing it is selling.
 *
 * Three things change on the way out, all of them about the promise the page
 * makes. The Google Fonts stylesheet goes and the two faces travel with the
 * site, so no visitor announces themselves to a third party by opening a
 * drawing checker. A Content-Security-Policy is added that forbids the page to
 * reach the network at all, so "nothing leaves this device" is enforced by the
 * browser rather than claimed by the author. And the small files a host
 * expects are written.
 *
 *   node tools/build-site.js [--domain rev2rev.com] [--no-domain]
 *                            [--buy <checkout url>]
 *
 * Run tools/build-web.js first; this copies what that produced.
 */

import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const web = path.join(root, "web");
const src = path.join(root, "site-src");
const site = path.join(root, "site");

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const domain = args.includes("--no-domain")
  ? null
  : flag("--domain", "rev2rev.com");
// Where "Buy" goes. Until there is a checkout, the button says so rather than
// pretending: a dead link that looks live is worse than an honest one.
//
// This must stay a link to Paddle's own hosted checkout, not Paddle.js's
// overlay. The overlay would put a third-party payment script on the page and
// need its origins in the Content-Security-Policy, and the privacy page states
// that the checkout runs on Paddle's domain with no payment script here. Switch
// to the overlay and that sentence becomes false.
const buy = flag("--buy", process.env.REV2REV_CHECKOUT_URL || "");
// The demo film, as a file name inside site-src/video/. Off unless named, so
// the film can sit in the repo while its content is still being corrected: a
// film that misstates the price or the licence must not ship just because it
// exists. Setting this is the deliberate act of publishing it.
const video = flag("--video", process.env.REV2REV_VIDEO || "");
// Where someone asks about volume licences or privacy. An email address, or a
// URL. Until one is set the pages say so rather than inventing a route.
const contact = flag("--contact", process.env.REV2REV_CONTACT || "");
// Paddle's domain review reads the terms page and expects to find the selling
// legal entity and a governing law on it. Neither can be invented here, so
// until they are supplied the page says they are outstanding — which is true,
// and consistent with a checkout that is not open yet.
// The public repository. The site says the source is open under the AGPL and
// that you may build it yourself; without this it says so with nowhere to go,
// which is a dead end next to a price rather than candour. The link is also
// how the AGPL's offer of source is made good to anyone served the web app.
const repo = flag(
  "--repo",
  process.env.REV2REV_REPO || "https://github.com/Luciaafi/rev2rev",
);
const seller = flag("--seller", process.env.REV2REV_SELLER || "");
const law = flag("--law", process.env.REV2REV_LAW || "");

if (
  !fs.existsSync(path.join(web, "index.html")) ||
  !fs.existsSync(path.join(web, "engine"))
) {
  throw new Error("web/ is not built — run node tools/build-web.js first");
}

fs.rmSync(site, { recursive: true, force: true });

let files = 0;
/** Pages written by page(), 404 excluded — counted, so the summary cannot lie. */
let pages = 0;
let bytes = 0;

function write(rel, text) {
  const to = path.join(site, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, text);
  bytes += Buffer.byteLength(text);
  files++;
}

/** Everything the tool needs, copied as built. */
const SKIP = new Set(["shim", "index.html"]);
function copyTree(from, to) {
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (from === web && SKIP.has(entry.name)) continue;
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
// From the @fontsource packages; without them the site falls back to the
// system sans, which is no disaster, so a missing package is not an error.
const WANT = [
  [
    "@fontsource/inter",
    [
      "inter-latin-400-normal.woff2",
      "inter-latin-500-normal.woff2",
      "inter-latin-600-normal.woff2",
    ],
  ],
  [
    "@fontsource/manrope",
    [
      "manrope-latin-500-normal.woff2",
      "manrope-latin-700-normal.woff2",
      "manrope-latin-800-normal.woff2",
    ],
  ],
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
/** The @font-face rules, with the url relative to the page that uses them. */
function faceRules(prefix) {
  return kept
    .map((f) => {
      const family = /^manrope/i.test(f) ? "Manrope" : "Inter";
      const weight = (f.match(/-(\d{3})-/) || [, "400"])[1];
      return `@font-face{font-family:"${family}";src:url("${prefix}fonts/${f}") format("woff2");font-weight:${weight};font-style:normal;font-display:swap;}`;
    })
    .join("\n");
}

// --- the application, taken apart --------------------------------------------
const appHtml = fs.readFileSync(path.join(web, "index.html"), "utf8");
const appCss = (appHtml.match(/<style>([\s\S]*?)<\/style>/) || [, ""])[1];
const appMain = (appHtml.match(/<main>[\s\S]*?<\/main>/) || [, ""])[0];
if (!appCss.trim() || !appMain)
  throw new Error(
    "could not find the app's <style> or <main> in web/index.html",
  );

const siteCss = fs.readFileSync(path.join(src, "site.css"), "utf8");
const layout = fs.readFileSync(path.join(src, "layout.html"), "utf8");
fs.copyFileSync(path.join(src, "favicon.svg"), path.join(site, "favicon.svg"));
files++;
// The social card, and the two rasters a phone and a search engine ask for.
// Rendered by tools/build-og.js and tools/build-icons.js, committed, so a
// deploy never needs a rasteriser.
for (const [from, to] of [
  [path.join(src, "og.png"), "og.png"],
  [path.join(root, "brand", "rev2rev-512.png"), "icon-512.png"],
  [path.join(root, "brand", "rev2rev-180.png"), "icon-180.png"],
]) {
  if (!fs.existsSync(from))
    throw new Error(`missing ${from} — run build-og.js and build-icons.js`);
  fs.copyFileSync(from, path.join(site, to));
  bytes += fs.statSync(path.join(site, to)).size;
  files++;
}

// The home page's illustrations: the interface cut out of the section mockups
// by tools/build-shots.js, WebP with a PNG behind it. Committed, like the
// rasters above, so a deploy needs no encoder.
//
// Which ones ship is read out of the pages rather than listed here, because
// build-shots.js keeps a cut of every mockup whether the site uses it or not.
// A name the pages ask for and the folder has not got is an error: a broken
// picture on the page that sells the thing is worse than a build that stops.
{
  const from = path.join(src, "shots", "web");
  const want = new Set();
  for (const page of fs.readdirSync(src))
    if (page.endsWith(".html"))
      for (const m of fs
        .readFileSync(path.join(src, page), "utf8")
        .matchAll(/shots\/([A-Za-z0-9._@-]+\.(?:webp|png))/g))
        want.add(m[1]);
  const missing = [...want].filter((n) => !fs.existsSync(path.join(from, n)));
  if (missing.length)
    throw new Error(
      `the pages ask for site-src/shots/web/{${missing.join(",")}}, which is ` +
        `not there — run build-shots.js`,
    );
  if (want.size) fs.mkdirSync(path.join(site, "shots"), { recursive: true });
  for (const name of want) {
    const to = path.join(site, "shots", name);
    fs.copyFileSync(path.join(from, name), to);
    bytes += fs.statSync(to).size;
    files++;
  }
}

// The demo film and its poster, only when one is published.
//
// --video names a base name, not a file, because the film ships twice. VP9 in
// WebM is offered first: re-encoding this material as H.264 in the browser
// smears the drawing text and blocks the flat backgrounds, where VP9 at two
// thirds the bitrate comes out clean. The MP4 stays behind it for players that
// will not take WebM. A browser picks the first <source> it can decode, so the
// order is the whole mechanism.
//
// The poster is required: without it the frame is black until play is pressed.
const videoSources = [];
if (video) {
  const base = video.replace(/\.(mp4|webm)$/i, "");
  const poster = `${base}-poster.jpg`;
  fs.mkdirSync(path.join(site, "video"), { recursive: true });
  const copy = (name) => {
    fs.copyFileSync(
      path.join(src, "video", name),
      path.join(site, "video", name),
    );
    bytes += fs.statSync(path.join(site, "video", name)).size;
    files++;
  };
  for (const [ext, type] of [
    ["webm", "video/webm"],
    ["mp4", "video/mp4"],
  ]) {
    if (!fs.existsSync(path.join(src, "video", `${base}.${ext}`))) continue;
    copy(`${base}.${ext}`);
    videoSources.push({ file: `${base}.${ext}`, type });
  }
  if (!videoSources.length)
    throw new Error(
      `no ${base}.webm or ${base}.mp4 in site-src/video/ — --video names the film without its extension`,
    );
  if (!fs.existsSync(path.join(src, "video", poster)))
    throw new Error(
      `missing site-src/video/${poster} — the film needs a poster frame beside it`,
    );
  copy(poster);
}

// Chosen before the first paint, so a dark-theme visitor never sees a white
// flash. It has to be inline to beat the stylesheet, so the CSP carries its
// hash rather than opening the door to inline script generally.
const BOOT = `try{var t=localStorage.getItem("rev2rev.theme");if(t==="dark"||t==="light")document.documentElement.dataset.theme=t}catch(e){}`;
const bootHash =
  "sha256-" + crypto.createHash("sha256").update(BOOT, "utf8").digest("base64");

// 'wasm-unsafe-eval' is what the image codecs need to be compiled at all; it
// does not let the page run PDF JavaScript, which pdf.js is configured never
// to do. connect-src is the line that matters: no origin is listed, so a fetch
// to anywhere — this site included — is refused by the browser. The page only
// ever reads files the visitor hands it.
const AHREFS = "https://analytics.ahrefs.com";
// media-src is granted only to the page that actually carries the demo, and
// only for this origin. Without it a <video> is refused by default-src 'none'
// and nothing plays, with no sign of why on the page itself.
const policy = (analytics, extraHash = "", media = false) =>
  "default-src 'none'; " +
  `script-src 'self' '${bootHash}'${extraHash} 'wasm-unsafe-eval' blob:${analytics ? " " + AHREFS : ""}; ` +
  "worker-src 'self' blob:; " +
  "style-src 'self' 'unsafe-inline'; " +
  "font-src 'self'; " +
  "img-src 'self' blob: data:; " +
  (media ? "media-src 'self'; " : "") +
  `connect-src 'self' blob: data:${analytics ? " " + AHREFS : ""}; ` +
  "base-uri 'none'; " +
  "form-action 'none'";

const CSP = policy(false);
// frame-ancestors is ignored in a <meta> element; it only works as a header.
const CSP_HEADER = CSP + "; frame-ancestors 'none'";

// Cookieless page-view analytics, and only where a buying decision is made.
// Never on the home page: that is where a visitor drops a drawing, and the
// promise there is an empty network tab. Never on the privacy page either.
const wa = flag("--analytics", process.env.REV2REV_AHREFS_KEY || "");
const waTag = wa
  ? `<script src="${AHREFS}/analytics.js" data-key="${wa}" defer></script>`
  : "";

const BUY = buy
  ? { buyhref: buy, buylabel: "Buy the desktop app", buyclass: "" }
  : { buyhref: "#", buylabel: "Checkout opening shortly", buyclass: " off" };

// Open Graph needs an absolute URL for the image, and a card with no image is
// what made the crawler call the Open Graph tags incomplete. Twitter reads the
// og:* tags for everything except the card type, so only that is repeated.
const social = (title, description) =>
  domain
    ? [
        `<meta property="og:image" content="https://${domain}/og.png">`,
        '<meta property="og:image:width" content="1200">',
        '<meta property="og:image:height" content="630">',
        '<meta property="og:image:alt" content="Rev2Rev: see what changed between two drawing revisions">',
        '<meta name="twitter:card" content="summary_large_image">',
        `<meta name="twitter:title" content="${esc(title)}">`,
        `<meta name="twitter:description" content="${esc(description)}">`,
        `<meta name="twitter:image" content="https://${domain}/og.png">`,
      ].join("\n")
    : "";

/** A whole sentence, because what it can say depends on whether there is one. */
const link = /^https?:/i.test(contact) ? contact : "mailto:" + contact;
const CONTACT = {
  contactsentence: contact
    ? `Email <a href="${link}">${contact.replace(/^mailto:/, "")}</a>.`
    : "A contact address is being set up and will appear here shortly.",
  contactfoot: contact ? `<a href="${link}">Contact</a>` : "",
};

/** Operator-supplied text lands in markup, so it is escaped on the way in. */
const esc = (s) =>
  String(s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );

const REPO = {
  repo: esc(repo),
  repofoot: repo ? `<a href="${esc(repo)}">Source</a>` : "",
};

const SELLER = {
  sellerblock: seller
    ? `<p>${esc(seller)}</p>`
    : "<p>The selling entity's registered name and address are being finalised " +
      "and will be stated here before the checkout opens. Nothing can be bought " +
      "until it is.</p>",
  lawblock: law
    ? `<p>These terms are governed by the law of ${esc(law)}, and its courts have ` +
      "non-exclusive jurisdiction. If you are a consumer, you keep the protection " +
      "of the mandatory law of the country you live in.</p>"
    : "<p>The governing law follows the selling entity above, and will be stated " +
      "here alongside it before the checkout opens.</p>",
};

/**
 * The demo film, when one is published.
 *
 * preload="none" is the point: nothing of the film is fetched until the
 * visitor presses play, so the home page stays as light as it is now and a
 * visitor who never plays it costs nothing. The poster is the one frame that
 * does load, and it is a still drawn from the film itself.
 */
const VIDEO = {
  videoblock: video
    ? '<section class="band" id="film">\n' +
      '  <div class="in">\n' +
      '    <div class="head">\n' +
      '      <div class="eyebrow">See it run</div>\n' +
      "      <h2>Push the play button for a 50-second demo video</h2>\n" +
      "    </div>\n" +
      '    <figure class="film">\n' +
      `      <video controls preload="none" playsinline width="1920" height="1080"\n` +
      `             poster="video/${esc(video.replace(/\.(mp4|webm)$/i, ""))}-poster.jpg">\n` +
      videoSources
        .map(
          (s) =>
            `        <source src="video/${esc(s.file)}" type="${s.type}">\n`,
        )
        .join("") +
      "        <p>Your browser cannot play this film. Everything it shows is on this page in words.</p>\n" +
      "      </video>\n" +
      "      <figcaption>Just a heads up - your speaker is fine, that&rsquo;s a\n" +
      "        silent video cause I don&rsquo;t like the loud ones.</figcaption>\n" +
      "    </figure>\n" +
      "  </div>\n" +
      "</section>"
    : "",
  // Said on the privacy page only when there is something to say. A film
  // served from this domain tells nobody else that you watched it, but the
  // page should not leave the reader to work that out.
  videoprivacy: video
    ? "<p>The short film on the home page is a file on this domain, like the\n" +
      "        typefaces. Nothing of it is fetched until you press play, and pressing\n" +
      "        play tells no one but this server, which keeps no record of it.</p>"
    : "",
};

function fill(text, vars) {
  return text.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));
}

/**
 * One page. `depth` is how far it sits below the root, which decides every
 * relative link and asset path on it.
 */
function page({
  out,
  body,
  title,
  description,
  depth = 0,
  app = false,
  analytics = false,
  schema = null,
  media = false,
}) {
  const up = "../".repeat(depth);
  const tracked = analytics && !!waTag;
  // JSON-LD lives in a <script> element, so the policy has to admit it by
  // hash the same way the theme bootstrap is admitted. A data block rather
  // than code, but the browser is not asked to take that on trust.
  const ld = schema ? JSON.stringify(schema, null, 2) : "";
  const ldHash = ld
    ? " 'sha256-" +
      crypto.createHash("sha256").update(ld, "utf8").digest("base64") +
      "'"
    : "";
  const vars = {
    root: up,
    path: out === "index.html" ? "" : path.dirname(out) + "/",
    title,
    description,
    year: String(new Date().getFullYear()),
    htmlattr: app ? ' data-app="1"' : "",
    social: social(title, description),
    head:
      `<meta http-equiv="Content-Security-Policy" content="${policy(tracked, ldHash, media)}">\n` +
      `<script>${BOOT}</script>\n` +
      (ld ? `<script type="application/ld+json">${ld}</script>\n` : "") +
      `<style>\n${faceRules(up)}\n</style>\n` +
      // Every page gets the app's stylesheet, not just the one carrying the
      // app: it is where the palette, the type and the buttons are defined.
      // site.css follows it and overrides what only a tool window wants.
      `<style>\n${appCss}\n${siteCss}</style>`,
    // The home page's script is the application; everywhere else only the
    // theme toggle needs wiring up.
    scripts:
      (app
        ? `<script type="module" src="${up}app.js"></script>`
        : `<script type="module" src="${up}site.js"></script>`) +
      (tracked ? "\n" + waTag : ""),
    // The footer says what is true of the page it is on, so the one line is
    // never a claim the page beside it breaks.
    footnote: tracked
      ? "Cookieless analytics on this page: page views only, no cookies, no personal data."
      : "No analytics, no cookies, no trackers. This page sets nothing and sends nothing.",
    content: fill(body, {
      app: appMain.replace(
        "<main>",
        '<span id="try"></span>\n<main id="main">',
      ),
      root: up,
      ...BUY,
      ...CONTACT,
      ...SELLER,
      ...REPO,
      ...VIDEO,
    }),
    ...BUY,
    ...CONTACT,
    ...SELLER,
    ...REPO,
    ...VIDEO,
  };
  write(out, fill(layout, vars));
  if (out !== "404.html") pages++;
}

// Only the pages that are not the application need the toggle on its own.
fs.copyFileSync(path.join(src, "site.js"), path.join(site, "site.js"));
files++;

// A search result shows roughly 155 characters and cuts the rest mid-word, so
// each of these says its one thing first and is checked below for length.
const DESC = {
  home: "Compare two revisions of an engineering drawing and see every change: dimensions, notes, callouts and line work, with before and after crops.",
  pricing:
    "Free in the browser, for as many drawings as you like. The desktop app, which saves the report, the marked-up PDF and the CSV, is $59 once per seat.",
  desktop:
    "The Rev2Rev desktop app saves the comparison as an HTML report, a marked-up PDF and a CSV table, runs with no terminal, and never touches the network.",
  privacy:
    "No server, no account, no analytics, no cookies. Your drawings are read by your own browser and never sent anywhere, enforced by a Content-Security-Policy.",
  terms:
    "Terms of sale and use for the Rev2Rev desktop app: a perpetual, per-seat licence covering Windows, macOS and Linux, with free updates and email support.",
  refunds:
    "Thirty days, no questions asked. Email within 30 days of buying the Rev2Rev desktop app and you get your money back, with no conditions attached.",
};

const TOO_LONG = Object.entries(DESC).filter(([, d]) => [...d].length > 155);
if (TOO_LONG.length) {
  throw new Error(
    "meta description over 155 characters: " +
      TOO_LONG.map(([k, d]) => `${k} (${[...d].length})`).join(", "),
  );
}

// FAQ markup has to quote an answer the visitor can actually read on the
// page. Writing it twice guarantees the two drift apart, and structured data
// that contradicts the page is worth less than none, so it is read back out
// of the markup instead. If a question ever disappears from the page, it
// disappears from the schema in the same build.
const ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  middot: "·",
  times: "×",
  plusmn: "±",
  Oslash: "Ø",
  oslash: "ø",
  deg: "°",
  rarr: "→",
  copy: "©",
};
const plain = (html) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&([A-Za-z]+);/g, (m, n) => (n in ENTITIES ? ENTITIES[n] : m))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/\s+/g, " ")
    .trim();

function faqSchema(body, where, at) {
  const mainEntity = [];
  for (const block of body.matchAll(/<details>([\s\S]*?)<\/details>/g)) {
    const q = /<summary>([\s\S]*?)<\/summary>/.exec(block[1]);
    const answers = [...block[1].matchAll(/<p class="ans">([\s\S]*?)<\/p>/g)];
    if (!q || !answers.length) continue;
    const name = plain(q[1]);
    const text = answers.map((a) => plain(a[1])).join(" ");
    // A placeholder left in the text would publish "{{contactsentence}}" to
    // Google as though a person had written it.
    if (/\{\{|\}\}/.test(name + text))
      throw new Error(
        `${where}: an FAQ entry still carries a template placeholder, so the ` +
          `schema would not match the page — fill it or move it out of the FAQ`,
      );
    mainEntity.push({
      "@type": "Question",
      name,
      acceptedAnswer: { "@type": "Answer", text },
    });
  }
  if (!mainEntity.length) return null;
  return {
    "@type": "FAQPage",
    "@id": `https://${domain}/${at}#faq`,
    mainEntity,
  };
}

const HOME_BODY = fs.readFileSync(path.join(src, "home.html"), "utf8");
const PRICING_BODY = fs.readFileSync(path.join(src, "pricing.html"), "utf8");

// Only what the site itself states elsewhere. No rating and no review count:
// there are no reviews, and inventing them is the one kind of structured data
// that is worth a penalty.
const HOME_SCHEMA = domain && {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `https://${domain}/#organization`,
      name: "Rev2Rev",
      url: `https://${domain}/`,
      logo: `https://${domain}/icon-512.png`,
      description:
        "Rev2Rev compares two revisions of an engineering drawing and reports every change.",
    },
    {
      "@type": "WebSite",
      "@id": `https://${domain}/#website`,
      url: `https://${domain}/`,
      name: "Rev2Rev",
      publisher: { "@id": `https://${domain}/#organization` },
      inLanguage: "en",
    },
    {
      "@type": "SoftwareApplication",
      name: "Rev2Rev",
      applicationCategory: "DesignApplication",
      applicationSubCategory: "Engineering drawing revision comparison",
      operatingSystem: "Web browser, Windows, macOS, Linux",
      url: `https://${domain}/`,
      publisher: { "@id": `https://${domain}/#organization` },
      description: DESC.home,
      featureList: [
        "Compares two PDF revisions of an engineering drawing",
        "Reports changed dimensions, notes, callouts and line work",
        "Before and after crop for every change",
        "Checks the changes against a pasted change order",
        "Runs entirely on your own machine",
      ],
      offers: [
        {
          "@type": "Offer",
          name: "Browser version",
          price: "0",
          priceCurrency: "USD",
          url: `https://${domain}/`,
        },
        {
          "@type": "Offer",
          name: "Desktop app",
          price: "59",
          priceCurrency: "USD",
          url: `https://${domain}/pricing/`,
        },
      ],
    },
  ],
};

const HOME_FAQ = domain && faqSchema(HOME_BODY, "home.html", "");
const PRICING_FAQ = domain && faqSchema(PRICING_BODY, "pricing.html", "pricing/");
if (HOME_SCHEMA && HOME_FAQ) HOME_SCHEMA["@graph"].push(HOME_FAQ);

const ALTERNATIVES = [
  {
    slug: "bluebeam-revu",
    name: "Bluebeam Revu",
    file: "alt-bluebeam-revu.html",
    description:
      "Bluebeam Revu is a markup and takeoff suite with comparison in it. Rev2Rev only compares revisions, reads dimensions as text, and is free in the browser.",
  },
  {
    slug: "adobe-acrobat",
    name: "Adobe Acrobat",
    file: "alt-adobe-acrobat.html",
    description:
      "Acrobat's Compare Files is built for documents. Rev2Rev is built for engineering drawings, reads dimensions and tolerances as text, and needs no subscription.",
  },
  {
    slug: "draftable",
    name: "Draftable",
    file: "alt-draftable.html",
    description:
      "Draftable compares documents for text and formatting. Rev2Rev compares issued engineering drawings, offline by default, free in the browser.",
  },
].map((alt) => {
  const body = fs.readFileSync(path.join(src, alt.file), "utf8");
  return {
    ...alt,
    body,
    faq: domain && faqSchema(body, alt.file, `alternatives/${alt.slug}/`),
  };
});

// The same arrangement for the pages written at one trade rather than against
// one competitor. Same job as the alternatives pages: somewhere specific for a
// reader who arrived on a general page to land, and a question-and-answer
// block that an answer engine can quote without reading the whole site.
const AUDIENCES = [
  {
    slug: "fabrication-shops",
    name: "fabrication and machine shops",
    title: "Drawing revision comparison for fabrication shops",
    file: "for-fabrication-shops.html",
    description:
      "A revised drawing arrives and nobody says what moved. Rev2Rev reports every change between two issues, dimensions as text, before you cut metal.",
  },
  {
    slug: "design-engineers",
    name: "mechanical and design engineers",
    title: "Check your own revision before you issue it",
    file: "for-design-engineers.html",
    description:
      "Reviewing your own revision is the hardest review to do. Rev2Rev lists what actually changed between two issues, so the revision block matches the drawing.",
  },
  {
    slug: "quality-inspection",
    name: "quality and inspection",
    title: "Drawing revision comparison for quality and inspection",
    file: "for-quality-inspection.html",
    description:
      "Which characteristics changed since the inspection plan was written. Rev2Rev reads dimensions and tolerances as text and exports the list as CSV.",
  },
].map((aud) => {
  const body = fs.readFileSync(path.join(src, aud.file), "utf8");
  return {
    ...aud,
    body,
    faq: domain && faqSchema(body, aud.file, `for/${aud.slug}/`),
  };
});

page({
  out: "index.html",
  body: HOME_BODY,
  title: "Rev2Rev: see what changed between two drawing revisions",
  description: DESC.home,
  app: true,
  schema: HOME_SCHEMA || null,
  media: !!video,
});
page({
  out: "pricing/index.html",
  body: PRICING_BODY,
  title: "Pricing · Rev2Rev",
  description: DESC.pricing,
  depth: 1,
  analytics: true,
  schema: PRICING_FAQ && {
    "@context": "https://schema.org",
    "@graph": [PRICING_FAQ],
  },
});
page({
  out: "desktop/index.html",
  body: fs.readFileSync(path.join(src, "desktop.html"), "utf8"),
  title: "Desktop app · Rev2Rev",
  description: DESC.desktop,
  depth: 1,
  analytics: true,
});
page({
  out: "privacy/index.html",
  body: fs.readFileSync(path.join(src, "privacy.html"), "utf8"),
  title: "Privacy · Rev2Rev",
  description: DESC.privacy,
  depth: 1,
});
page({
  out: "terms/index.html",
  body: fs.readFileSync(path.join(src, "terms.html"), "utf8"),
  title: "Terms · Rev2Rev",
  description: DESC.terms,
  depth: 1,
});
page({
  out: "refunds/index.html",
  body: fs.readFileSync(path.join(src, "refunds.html"), "utf8"),
  title: "Refund policy · Rev2Rev",
  description: DESC.refunds,
  depth: 1,
});

// Comparison pages. One per tool somebody might already be using, each with
// its own FAQ so the schema is specific to the page rather than copied. They
// carry claims about other people's products, so every figure on them is
// marked as a third-party reading with a date, and the pages say plainly
// where we could not establish something rather than filling the gap.
for (const alt of ALTERNATIVES) {
  page({
    out: `alternatives/${alt.slug}/index.html`,
    body: alt.body,
    title: `${alt.name} alternative · Rev2Rev`,
    description: alt.description,
    depth: 2,
    analytics: true,
    schema: alt.faq && { "@context": "https://schema.org", "@graph": [alt.faq] },
  });
}

for (const aud of AUDIENCES) {
  page({
    out: `for/${aud.slug}/index.html`,
    body: aud.body,
    title: `${aud.title} · Rev2Rev`,
    description: aud.description,
    depth: 2,
    analytics: true,
    schema: aud.faq && { "@context": "https://schema.org", "@graph": [aud.faq] },
  });
}

// --- what a host expects -----------------------------------------------------
write(".nojekyll", "");
// IndexNow proves who may submit URLs for a domain by having them serve the
// key on it. Without this file at exactly this name, every submission is
// rejected with 403, so it is written from the same key the submitter reads.
{
  const keyFile = path.join(src, "indexnow.key");
  if (fs.existsSync(keyFile)) {
    const key = fs.readFileSync(keyFile, "utf8").trim();
    if (!/^[A-Za-z0-9-]{8,128}$/.test(key)) {
      throw new Error(
        "site-src/indexnow.key must be 8-128 characters of [A-Za-z0-9-]",
      );
    }
    write(`${key}.txt`, key);
  }
}
write(
  "robots.txt",
  `User-agent: *\nAllow: /\n${domain ? `\nSitemap: https://${domain}/sitemap.xml\n` : ""}`,
);
if (domain) {
  write("CNAME", domain + "\n");
  const pages = [
    "",
    "pricing/",
    "desktop/",
    ...ALTERNATIVES.map((a) => `alternatives/${a.slug}/`),
    ...AUDIENCES.map((a) => `for/${a.slug}/`),
    "privacy/",
    "terms/",
    "refunds/",
  ];
  write(
    "sitemap.xml",
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      pages
        .map((p) => `  <url><loc>https://${domain}/${p}</loc></url>\n`)
        .join("") +
      "</urlset>\n",
  );
}
// Netlify and Cloudflare Pages read this; GitHub Pages ignores it harmlessly.
write(
  "_headers",
  [
    "/*",
    `  Content-Security-Policy: ${CSP_HEADER}`,
    "  X-Content-Type-Options: nosniff",
    "  Referrer-Policy: no-referrer",
    "  Cross-Origin-Opener-Policy: same-origin",
    "",
    // The two pages that carry analytics need the origin allowed; the rest,
    // the tool included, keep the policy above with no external origin at all.
    ...(waTag
      ? [
          "/pricing/*",
          `  Content-Security-Policy: ${policy(true)}; frame-ancestors 'none'`,
          "",
          "/desktop/*",
          `  Content-Security-Policy: ${policy(true)}; frame-ancestors 'none'`,
          "",
        ]
      : []),
    "/vendor/wasm/*.wasm",
    "  Content-Type: application/wasm",
    "",
  ].join("\n"),
);
// A static host with no rewrite rules still has to answer an unknown path.
page({
  out: "404.html",
  body:
    '<main id="main"><section class="band flush"><div class="in narrow closer">' +
    "<h2>That page is not here</h2>" +
    "<p>The link may be old, or mistyped. The tool itself is on the front page.</p>" +
    '<div class="actions"><a class="btn primary" href="/">Go to Rev2Rev</a>' +
    '<a class="btn ghost" href="/pricing/">Pricing</a></div>' +
    "</div></section></main>",
  title: "Not found · Rev2Rev",
  description: "That page is not here.",
});

const mb = (bytes / 1024 / 1024).toFixed(2);
process.stdout.write(
  `site/ built: ${files} files, ${mb} MB, ${pages} pages + 404` +
    `, ${kept.length ? "fonts carried with it" : "system fonts"}` +
    `, checkout ${buy ? "live" : "not set"}, contact ${contact ? "set" : "not set"}, analytics ${wa ? "pricing+desktop" : "off"}` +
    `${domain ? `, for ${domain}` : ""}\n`,
);
