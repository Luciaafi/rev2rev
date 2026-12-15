/**
 * Correct a caption that was baked into a section image.
 *
 * The section images in site-src/shots/ are flat PNGs exported from the
 * design source, so their copy cannot be edited the way page text can. One
 * caption described the product wrongly, and a wrong caption on a sales page
 * is worse than an ugly one: someone buys on it and then opens the app.
 *
 * views.png said of the Overlay mode:
 *
 *     "Both sheets stacked: green was added, red was removed."
 *
 * Overlay does not use green. It tints the old revision red and the new one
 * blue and multiplies them, so shared line work stays black:
 *
 *     desktop/renderer/app.js:649
 *     tints = { o: tinted(ow, "#ff0000"), n: tinted(nw, "#0000ff") };
 *
 * Green and red are the *Changes* view's clouding colours (--added #2ea05a,
 * --removed #e0544e), which is where the mix-up came from.
 *
 * The patch paints over the two caption lines with the page background and
 * redraws them. Font, size, colour and left edge were measured off the
 * original pixels rather than guessed: re-rendering the ORIGINAL string with
 * these settings reproduces its bounding box exactly (x 137-497, top y 622),
 * which is what makes the replacement sit where the old text sat.
 *
 * This is a patch on an export, not a fix at the source. Correct the caption
 * in the design file too, or the next export will bring the error back.
 *
 *   node tools/fix-shot-captions.js [--check]
 *
 * --check reports whether the patch is still needed and writes nothing.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const check = process.argv.includes("--check");

// Measured off the original export. The calibration test below proves these
// are right, so do not "tidy" them without re-running it.
const PATCH = {
  file: "site-src/shots/views.png",
  bg: "#15171f", // flat page background behind the caption
  ink: "#a9aebe", // caption grey, sampled from the glyph cores
  font: '16px "Inter Patch"', // Inter 400; 16px reproduces the original width
  left: 136, // text column's left edge
  wrap: 400, // column width, so the rewrap matches the design
  baselines: [634, 658], // the two caption baselines, 24px apart
  // The rectangle to repaint. Clear of the 40px icon (ends x 119), of the
  // "Overlay" heading above (ends y 612) and of the next item below (y 680).
  clear: { x: 130, y: 616, w: 420, h: 50 },
  was: "Both sheets stacked: green was added, red was removed.",
  now: "Both sheets stacked: the old revision in red, the new one in blue.",
};

const FONT = path.join(root, "node_modules/@fontsource/inter/files/inter-latin-400-normal.woff2");

function wrap(ctx, text, width) {
  const out = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? line + " " + word : word;
    if (ctx.measureText(next).width > width && line) {
      out.push(line);
      line = word;
    } else line = next;
  }
  out.push(line);
  return out;
}

/** The bounding box of everything that is not the background. */
function inkBox(ctx, x0, y0, w, h, bg) {
  const d = ctx.getImageData(x0, y0, w, h).data;
  let box = null;
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const i = (r * w + c) * 4;
      if (Math.abs(d[i] - bg[0]) > 14 || Math.abs(d[i + 1] - bg[1]) > 14 || Math.abs(d[i + 2] - bg[2]) > 14) {
        box ??= { x0: 1e9, y0: 1e9, x1: -1, y1: -1 };
        box.x0 = Math.min(box.x0, x0 + c);
        box.x1 = Math.max(box.x1, x0 + c);
        box.y0 = Math.min(box.y0, y0 + r);
        box.y1 = Math.max(box.y1, y0 + r);
      }
    }
  return box;
}

if (!fs.existsSync(FONT)) throw new Error(`missing ${FONT} — run npm ci first`);
GlobalFonts.registerFromPath(FONT, "Inter Patch");

const file = path.join(root, PATCH.file);
if (!fs.existsSync(file)) throw new Error(`missing ${PATCH.file}`);

const img = await loadImage(file);
const canvas = createCanvas(img.width, img.height);
const ctx = canvas.getContext("2d");
ctx.drawImage(img, 0, 0);
ctx.font = PATCH.font;
ctx.textBaseline = "alphabetic";

const bg = [0x15, 0x17, 0x1f];
const before = inkBox(ctx, PATCH.clear.x, PATCH.clear.y, PATCH.clear.w, PATCH.clear.h, bg);

// Has it already been patched? The replacement wraps wider than the original,
// so the old caption's narrower first line is the tell.
if (!before) {
  console.log("nothing in the caption area — already patched, or the layout moved");
  process.exit(check ? 0 : 1);
}

// Calibration: re-render the ORIGINAL string with these settings. If it does
// not land where the original text landed, the settings are wrong and the
// patch would shift the caption, so refuse rather than deface the image.
{
  const t = createCanvas(img.width, img.height);
  const tc = t.getContext("2d");
  tc.fillStyle = PATCH.bg;
  tc.fillRect(0, 0, img.width, img.height);
  tc.fillStyle = PATCH.ink;
  tc.font = PATCH.font;
  tc.textBaseline = "alphabetic";
  const lines = wrap(tc, PATCH.was, PATCH.wrap);
  lines.forEach((l, i) => tc.fillText(l, PATCH.left, PATCH.baselines[i]));
  const got = inkBox(tc, PATCH.clear.x, PATCH.clear.y, PATCH.clear.w, PATCH.clear.h, bg);
  const off = { x: got.x0 - before.x0, y: got.y0 - before.y0, w: got.x1 - before.x1 };
  const ok = Math.abs(off.x) <= 1 && Math.abs(off.y) <= 1 && Math.abs(off.w) <= 2;
  console.log(
    `calibration: original text re-renders at x ${got.x0}-${got.x1} y ${got.y0}-${got.y1}, ` +
      `baked at x ${before.x0}-${before.x1} y ${before.y0}-${before.y1} ` +
      `(off by x${off.x} y${off.y} w${off.w}) — ${ok ? "match" : "MISMATCH"}`,
  );
  if (!ok) throw new Error("the measured font settings no longer reproduce the original caption; re-measure");
}

if (check) {
  console.log(`would replace:\n  "${PATCH.was}"\nwith:\n  "${PATCH.now}"`);
  process.exit(0);
}

ctx.fillStyle = PATCH.bg;
ctx.fillRect(PATCH.clear.x, PATCH.clear.y, PATCH.clear.w, PATCH.clear.h);
ctx.fillStyle = PATCH.ink;
const lines = wrap(ctx, PATCH.now, PATCH.wrap);
if (lines.length > PATCH.baselines.length)
  throw new Error(`the new caption needs ${lines.length} lines but only ${PATCH.baselines.length} fit`);
lines.forEach((l, i) => ctx.fillText(l, PATCH.left, PATCH.baselines[i]));

fs.writeFileSync(file, canvas.toBuffer("image/png"));
const after = inkBox(ctx, PATCH.clear.x, PATCH.clear.y, PATCH.clear.w, PATCH.clear.h, bg);
console.log(`patched ${PATCH.file}: ${lines.length} line(s), ink now x ${after.x0}-${after.x1} y ${after.y0}-${after.y1}`);
lines.forEach((l) => console.log("  " + l));
