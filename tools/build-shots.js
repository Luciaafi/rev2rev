/**
 * Encode the home page's pictures: the illustrations cut out of the section
 * mockups in site-src/shots/, and the view-switcher frames photographed off
 * the running application into site-src/shots/views/ by capture-views.js.
 *
 *   node tools/build-shots.js [--check]
 *
 * The mockups are 1600x1000 slabs that each carry a headline, a standfirst and
 * a piece of interface, all baked into the pixels. Only the interface is
 * wanted. Words set in an image cannot be selected, read aloud, translated,
 * found by a search engine or reflowed on a phone, and they do not follow the
 * light theme, so every line of copy on the page stays HTML and the artwork is
 * cropped away from it.
 *
 * The crops below are measured, not eyeballed. Each shot carries the bounding
 * box its interface was measured at (`expect`) and --check re-measures the
 * source and fails if it has moved, so re-exporting a mockup at a different
 * size or layout is caught here rather than on the page. What is cut is
 * `crop`, which is `expect` unless something has to be left out of it, plus a
 * 24px margin.
 *
 * The margin is painted in the mockup's own background colour rather than cut
 * from the pixels around the box, so nothing that happens to sit just outside
 * a crop — a connector line, the tail of a sentence — can creep into it.
 *
 * Output goes to site-src/shots/web/ as WebP, with a PNG beside it for the
 * <picture> fallback. Both are committed, so a deploy needs no encoder.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createCanvas, loadImage } from "@napi-rs/canvas";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const dir = path.join(root, "site-src", "shots");
const out = path.join(dir, "web");
const check = process.argv.includes("--check");

// The page background the mockups sit on, and the margin left around each crop.
const MARGIN = 24;
// Anything this far above the page background counts as interface. The
// background carries a faint radial glow, so the threshold clears it.
const INK = 51;
// The cards in "catches" are barely lighter than the page; found by edge, not
// by brightness.
const CARD = 29;

/**
 * Each shot: the region of the mockup to measure in (`within`, chosen to
 * exclude the headline and any copy beside the artwork), the bounding box that
 * region was measured at (`expect`), the box to cut (`crop`, only where it
 * differs), and the threshold the measurement uses.
 */
const SHOTS = [
  {
    name: "catches",
    // Six result cards. Their backgrounds are only a few levels above the
    // page, so they are measured at the card threshold.
    within: { x: 60, y: 180, w: 1540, h: 820 },
    expect: { x0: 80, y0: 208, x1: 1519, y1: 927 },
    threshold: CARD,
    alt:
      "Six cards from a comparison, one per kind of change: a dimension whose " +
      "tolerance went from plus or minus 0.03 to plus or minus 0.02, line work " +
      "that changed by 1.4 by 1.3 millimetres, a revision row E added per " +
      "ECO-0307, the words MATING FACE become MOUNTING FACE, a note whose " +
      "pressure test went from 2.5 to 3.0 bar, and a title block with the " +
      "revision and date updated. Each shows the crop from the drawing above " +
      "the old value struck through and the new one beside it.",
  },
  {
    name: "views",
    // The right-hand panel only: the view switcher and the clouded sheet. The
    // left column of the mockup is the headline and the list of view modes,
    // both of which are written as text on the page.
    within: { x: 560, y: 120, w: 1040, h: 880 },
    expect: { x0: 604, y0: 154, x1: 1519, y1: 850 },
    threshold: INK,
    alt:
      "The review window. A row of buttons reads Changes, New, Old, Overlay " +
      "and Swipe, with Changes selected, beside tick boxes for dimming the " +
      "drawing and numbering the changes. Below it a gearbox housing drawing " +
      "is shown dimmed, with each difference ringed by a green revision cloud " +
      "and the new revision row highlighted in the revision table.",
  },
  {
    name: "close-up",
    // The detail card alone. The small sheet to its left is too reduced to
    // read, and the standfirst runs along the same rows; the dashed line that
    // joins the two is measured but left out of the crop, because a connector
    // with nothing on the far end of it reads as a mistake.
    within: { x: 740, y: 170, w: 860, h: 680 },
    expect: { x0: 740, y0: 220, x1: 1519, y1: 779 },
    // The card's own border, measured: x 780 and y 220 to 1519 and 778. Its
    // bounding box reaches further left, because the dashes run up to it.
    crop: { x0: 780, y0: 220, x1: 1519, y1: 778 },
    threshold: INK,
    alt:
      "One change opened up. A crop of the drawing shows a clouded dimension " +
      "with the changed tolerance boxed, labelled DIMENSION and numbered 1. " +
      "Beneath it, Rev D before reads 85.00 plus or minus 0.03 struck through " +
      "in red, and Rev E after reads 85.00 plus or minus 0.02 in green, with " +
      "the tolerance band, the position on the sheet in millimetres and the " +
      "sheet number listed below.",
  },
  {
    name: "table",
    // Cut below the table card at y 683. The mockup draws a "Compare your own"
    // button beneath it, which on a real page would be a button that does
    // nothing when clicked. The sheet list to the left is a scrolling panel and
    // already shows a part-row and a scrollbar, so ending it here reads the way
    // it is meant to: there is more below.
    within: { x: 60, y: 170, w: 1540, h: 830 },
    expect: { x0: 81, y0: 192, x1: 1519, y1: 832 },
    crop: { x0: 81, y0: 192, x1: 1519, y1: 690 },
    threshold: INK,
    alt:
      "The change list. A sidebar lists the three sheets of drawing HSG-5502 " +
      "with the number of changes on each, and the kinds of change on the " +
      "sheet being read. Beside it a table gives every change a number, a " +
      "kind, the old value struck through with the new one beside it, and its " +
      "position on the sheet in millimetres. A Copy table button sits above it.",
  },
];

/** The bounding box of everything at or above `threshold` inside `within`. */
function measure(data, W, within, threshold) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -1,
    y1 = -1;
  for (let r = within.y; r < within.y + within.h; r++)
    for (let c = within.x; c < within.x + within.w; c++) {
      const k = (r * W + c) * 4;
      if ((data[k] + data[k + 1] + data[k + 2]) / 3 <= threshold) continue;
      if (c < x0) x0 = c;
      if (c > x1) x1 = c;
      if (r < y0) y0 = r;
      if (r > y1) y1 = r;
    }
  return { x0, y0, x1, y1 };
}

fs.mkdirSync(out, { recursive: true });
let wrote = 0;

for (const shot of SHOTS) {
  const file = path.join(dir, `${shot.name}.png`);
  if (!fs.existsSync(file)) throw new Error(`missing ${file}`);
  const img = await loadImage(file);
  const W = img.width,
    H = img.height;
  const probe = createCanvas(W, H);
  const pctx = probe.getContext("2d");
  pctx.drawImage(img, 0, 0);
  const data = pctx.getImageData(0, 0, W, H).data;

  // The crop is only trustworthy if the mockup still looks the way it did when
  // the box was measured, so prove that before cutting anything.
  const got = measure(data, W, shot.within, shot.threshold);
  const e = shot.expect;
  const off = {
    x0: got.x0 - e.x0,
    y0: got.y0 - e.y0,
    x1: got.x1 - e.x1,
    y1: got.y1 - e.y1,
  };
  const ok = Object.values(off).every((v) => Math.abs(v) <= 1);
  console.log(
    `${shot.name.padEnd(10)} measured x ${got.x0}-${got.x1} y ${got.y0}-${got.y1}` +
      `  off ${Object.entries(off)
        .map(([k, v]) => `${k} ${v}`)
        .join(" ")}  ${ok ? "match" : "MISMATCH"}`,
  );
  if (!ok)
    throw new Error(
      `${shot.name}.png no longer matches its measured crop — re-measure ` +
        `before building, or the headline will be cut into the artwork`,
    );
  if (check) continue;

  const box = shot.crop || e;
  const bw = box.x1 - box.x0 + 1;
  const bh = box.y1 - box.y0 + 1;
  const w = bw + MARGIN * 2;
  const h = bh + MARGIN * 2;

  // The mockups' background, read from a corner of this one rather than
  // assumed, so the margin is the colour the artwork already sits on.
  const k = ((H - 6) * W + 5) * 4;
  const bg = `rgb(${data[k]},${data[k + 1]},${data[k + 2]})`;

  const c = createCanvas(w, h);
  const cx = c.getContext("2d");
  cx.fillStyle = bg;
  cx.fillRect(0, 0, w, h);
  cx.drawImage(img, box.x0, box.y0, bw, bh, MARGIN, MARGIN, bw, bh);

  for (const [ext, type, opts] of [
    ["webp", "image/webp", 82],
    ["png", "image/png", undefined],
  ]) {
    const buf = c.toBuffer(type, opts);
    fs.writeFileSync(path.join(out, `${shot.name}.${ext}`), buf);
    console.log(
      `           -> web/${shot.name}.${ext}  ${w}x${h}  ${(buf.length / 1024).toFixed(0)} kB`,
    );
    wrote++;
  }
}

// ---- the view-switcher frames ----------------------------------------------
// Captures of the real application, one per view mode, written by
// tools/capture-views.js. Nothing is cut from these: the viewer was framed
// when it was photographed. They are encoded here so that everything the site
// serves out of shots/ is made by one script, and they are prefixed view- so
// the page can tell a photograph from a cut of a mockup.
//
// The animation on the page stacks them and cross-fades, so they have to agree
// on size to the pixel; a set that does not is a set where capture-views.js
// was run twice at different window sizes, and the page would jump.
const views = path.join(dir, "views");
if (fs.existsSync(views) && !check) {
  const metaFile = path.join(views, "meta.json");
  if (!fs.existsSync(metaFile))
    throw new Error(
      `site-src/shots/views/meta.json is missing — it records the size and ` +
        `the ratio the frames were captured at. Re-run npm run capture:views.`,
    );
  const meta = JSON.parse(fs.readFileSync(metaFile, "utf8"));

  const frames = fs
    .readdirSync(views)
    .filter((f) => f.endsWith(".png"))
    .sort();
  let size = null;
  for (const f of frames) {
    const name = path.basename(f, ".png");
    const img = await loadImage(path.join(views, f));
    const dim = `${img.width}x${img.height}`;
    if (size && dim !== size)
      throw new Error(
        `site-src/shots/views/${f} is ${dim}, the frames before it are ` +
          `${size} — re-run capture-views.js for the whole set at one size`,
      );
    size = dim;
    // Each frame is encoded twice: at the size the page lays it out, which a
    // plain display downloads, and at twice that, which a retina display
    // needs to keep these thin strokes from going ragged. Both are resampled
    // from whatever ratio the capture was painted at, recorded in meta.json,
    // so a 3x or 4x capture is used as the better source it is rather than
    // being mistaken for the asset itself.
    const want = (n) => ({ w: meta.css.w * n, h: meta.css.h * n });
    if (img.width !== meta.css.w * meta.dpr || img.height !== meta.css.h * meta.dpr)
      throw new Error(
        `site-src/shots/views/${f} is ${dim}, but meta.json says ` +
          `${meta.css.w}x${meta.css.h} at ${meta.dpr}x — re-run capture-views.js`,
      );

    const encode = (n, quality) => {
      const t = want(n);
      const c = createCanvas(t.w, t.h);
      const cx = c.getContext("2d");
      cx.imageSmoothingEnabled = true;
      cx.imageSmoothingQuality = "high";
      cx.drawImage(img, 0, 0, t.w, t.h);
      return { canvas: c, webp: c.toBuffer("image/webp", quality), ...t };
    };
    const one = encode(1, 82);
    const two = encode(2, 78);

    fs.writeFileSync(path.join(out, `view-${name}.webp`), one.webp);
    fs.writeFileSync(path.join(out, `view-${name}@2x.webp`), two.webp);
    fs.writeFileSync(path.join(out, `view-${name}.png`), one.canvas.toBuffer("image/png"));
    console.log(
      `view-${name.padEnd(9)} ${one.w}x${one.h}  ` +
        `${(one.webp.length / 1024).toFixed(0)} kB webp, ` +
        `${(two.webp.length / 1024).toFixed(0)} kB @2x`,
    );
    wrote += 3;
  }
  if (frames.length) console.log(`           ${frames.length} frames, all ${size}`);
}

if (check) console.log("\nall four mockups match their measured crops");
else console.log(`\nwrote ${wrote} files to site-src/shots/web/`);
