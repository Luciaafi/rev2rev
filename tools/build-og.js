/**
 * Render site-src/og.png — the 1200x630 card shown when a Rev2Rev link is
 * pasted into Slack, LinkedIn, X or a message.
 *
 *   node tools/build-og.js
 *
 * Drawn with the site's own fonts and palette, so the card and the page a
 * reader lands on look like the same product. Re-run it when the wording or
 * the icon changes; it is committed, because a build should not need a
 * rasteriser to produce a page.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const src = path.join(root, "site-src");

const INK = "#2b2e3e";
const PAPER = "#ffffff";
const BRAND = "#f1d302";
const MUTED = "#9aa0b4";

// 1200x630 is what every network crops to; anything else gets letterboxed.
const W = 1200;
const H = 630;
const PAD = 86;

// Straight from the @fontsource packages, the same files the site serves, so
// the card cannot drift from the pages' type.
for (const [pkg, file, family] of [
  ["@fontsource/manrope", "manrope-latin-800-normal.woff2", "Manrope"],
  ["@fontsource/inter", "inter-latin-400-normal.woff2", "Inter"],
  ["@fontsource/inter", "inter-latin-500-normal.woff2", "Inter Medium"],
]) {
  const p = path.join(root, "node_modules", pkg, "files", file);
  if (!fs.existsSync(p))
    throw new Error(`missing ${p} — run npm install first`);
  GlobalFonts.registerFromPath(p, family);
}

/** Wrap on words, because a headline that overflows the card is worse than two lines. */
function lines(ctx, text, maxWidth) {
  const out = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? line + " " + word : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      out.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) out.push(line);
  return out;
}

const canvas = createCanvas(W, H);
const ctx = canvas.getContext("2d");

ctx.fillStyle = INK;
ctx.fillRect(0, 0, W, H);

// A hairline in the brand colour along the top, the one flourish the site uses.
ctx.fillStyle = BRAND;
ctx.fillRect(0, 0, W, 8);

const icon = await loadImage(
  Buffer.from(
    fs
      .readFileSync(path.join(src, "favicon.svg"), "utf8")
      .replace("<svg ", '<svg width="96" height="96" '),
    "utf8",
  ),
);
ctx.drawImage(icon, PAD, PAD, 96, 96);

ctx.fillStyle = PAPER;
ctx.font = "44px Manrope";
ctx.textBaseline = "alphabetic";
ctx.fillText("Rev2Rev", PAD + 124, PAD + 64);

ctx.font = "72px Manrope";
const headline = "See what changed between two drawing revisions";
const rows = lines(ctx, headline, W - PAD * 2);
let y = PAD + 232;
for (const row of rows) {
  ctx.fillStyle = PAPER;
  ctx.fillText(row, PAD, y);
  y += 86;
}

ctx.fillStyle = MUTED;
ctx.font = "30px Inter";
ctx.fillText(
  "Free in your browser. Your drawings never leave your machine.",
  PAD,
  y + 14,
);

ctx.fillStyle = BRAND;
ctx.font = "28px Inter Medium";
ctx.fillText("rev2rev.com", PAD, H - 58);

const png = await canvas.encode("png");
const out = path.join(src, "og.png");
fs.writeFileSync(out, png);
process.stdout.write(
  `site-src/og.png: ${W}x${H}, ${(png.length / 1024).toFixed(1)} KB, ${rows.length} headline line(s)\n`,
);
