/**
 * Assemble desktop/ into something electron-builder can package.
 *
 *   node tools/build-desktop.js
 *
 * The app is not a second codebase. The engine is src/ copied verbatim — the
 * Node version, so the app gets the faster renderer, the single-file report
 * and the marked-up PDF. The interface is web/index.html and web/app.js,
 * copied as they are: app.js looks for window.drawdiff and uses the system
 * file dialogs and real Save buttons when it finds it.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const app = path.join(root, "desktop");

function clean(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}
function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

// --- the engine, verbatim ----------------------------------------------------
const engine = path.join(app, "engine");
clean(engine);
let n = 0;
for (const name of fs.readdirSync(path.join(root, "src"))) {
  if (!name.endsWith(".js")) continue;
  copy(path.join(root, "src", name), path.join(engine, name));
  n++;
}

// --- the interface, shared with the web version ------------------------------
// The app asks for nothing over the network, so the two brand faces are
// carried with it. They come from the @fontsource packages when those are
// installed; without them the app falls back to the system sans, which is no
// disaster, so a missing package is not an error.
const WANT = [
  ["@fontsource/inter", ["inter-latin-400-normal.woff2", "inter-latin-500-normal.woff2", "inter-latin-600-normal.woff2"]],
  ["@fontsource/manrope", ["manrope-latin-500-normal.woff2", "manrope-latin-700-normal.woff2", "manrope-latin-800-normal.woff2"]],
];
const keep = [];
for (const [pkg, files] of WANT) {
  for (const f of files) {
    const from = path.join(root, "node_modules", pkg, "files", f);
    if (fs.existsSync(from)) keep.push([f, fs.readFileSync(from)]);
  }
}

const renderer = path.join(app, "renderer");
clean(renderer);
for (const [f, buf] of keep) {
  fs.mkdirSync(path.join(renderer, "fonts"), { recursive: true });
  fs.writeFileSync(path.join(renderer, "fonts", f), buf);
}
for (const name of ["index.html", "app.js", "example.js"]) {
  const from = path.join(root, "web", name);
  if (!fs.existsSync(from)) throw new Error(`web/${name} is missing — run node tools/build-web.js first`);
  copy(from, path.join(renderer, name));
}

// The app asks for nothing over the network, so the Google Fonts stylesheet
// has to go: it would be blocked at launch and fall back anyway. Where the
// faces have been vendored into renderer/fonts, they are used from there.
let html = fs.readFileSync(path.join(renderer, "index.html"), "utf8");
const faces = keep
  .map(([f]) => {
    const family = /^manrope/i.test(f) ? "Manrope" : "Inter";
    const weight = (f.match(/-(\d{3})-/) || [, "400"])[1];
    return `@font-face{font-family:"${family}";src:url("fonts/${f}") format("woff2");font-weight:${weight};font-style:normal;font-display:swap;}`;
  })
  .join("\n");
html = html.replace(/\s*<link rel="preconnect"[^>]*>/g, "");
html = html.replace(
  /\s*<link href="https:\/\/fonts\.googleapis\.com[^>]*>/,
  faces ? `\n<style>\n${faces}\n</style>` : "",
);
fs.writeFileSync(path.join(renderer, "index.html"), html);

// --- the worked example ------------------------------------------------------
const example = path.join(app, "example");
clean(example);
let gotExample = true;
for (const f of ["NE-2043-revA.pdf", "NE-2043-revB.pdf"]) {
  const from = path.join(root, "test", "fixtures", f);
  if (!fs.existsSync(from)) {
    gotExample = false;
    continue;
  }
  copy(from, path.join(example, f));
}

process.stdout.write(
  `desktop/ built: ${n} engine files, interface${faces ? " with bundled fonts" : " on system fonts"}` +
    `${gotExample ? ", example included" : ", EXAMPLE MISSING (run node test/make-fixtures.js)"}\n`,
);
