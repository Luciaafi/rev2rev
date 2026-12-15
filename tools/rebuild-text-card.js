/**
 * Replace the sixth card in site-src/shots/catches.png.
 *
 * The card was labelled TOLERANCE. The app has no such category. categorise()
 * in src/compare.js returns exactly six values — revision, geometry, title
 * block, dimension, note, text — and the two numbers printed on that card,
 * 0.02 and 0.015, both come back as "dimension" from looksDimensional(). So
 * the card named a kind the product never reports, while the kind it really
 * has and the image never showed, "text", was missing.
 *
 * This redraws it as the TEXT card: a short view label on the sheet, reworded.
 * The wording was chosen against the real classifier rather than by eye —
 * "VIEW A — MATING FACE" comes back as "note" (isNoteLike counts four words or
 * more), while "MATING FACE" comes back as "text". A card claiming a category
 * has to show something that category would actually catch.
 *
 * Everything is measured off the image's own other cards, so the new card
 * matches the five around it: the shell, the rounded corners and the white
 * panel are left exactly as they are and only their contents are repainted.
 *
 *   node tools/rebuild-text-card.js [--check]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const check = process.argv.includes("--check");
const FILE = path.join(root, "site-src/shots/catches.png");

// All measured from catches.png itself.
const CARD = { x: 80, y: 580, w: 464, h: 348 };
const ART = { x: 84, y: 584, w: 456, h: 205 }; // white panel, inset clear of the corners
const DARK = { x: 84, y: 795, w: 456, h: 130 }; // label area, inset likewise
const PILL = {
  x: 104,
  y: 812,
  h: 26,
  padL: 13,
  padR: 14,
  border: "#2b2b3f",
  ink: "#c9c0ff",
};
const CAPTION = { x: 105, baseline: 872, size: 26 };
const C = {
  dark: "#1d2029",
  white: "#ffffff",
  cloud: "#16a34a",
  box: "#e8b13c",
  ink: "#555555",
  faint: "#8a8a8a",
  capWhite: "#ecedf2",
  capRed: "#f0545c",
  capGreen: "#3fcb7e",
};
// The change the card shows. OLD/NEW are what the sheet says; the caption
// strikes the word that went and sets the word that replaced it beside it.
const LABEL = { before: "MATING", after: "MOUNTING", tail: "FACE" };

const FONTS = {
  i500: "inter-latin-500-normal.woff2",
  i600: "inter-latin-600-normal.woff2",
  i700: "inter-latin-700-normal.woff2",
};
for (const [alias, file] of Object.entries(FONTS)) {
  const p = path.join(root, "node_modules/@fontsource/inter/files", file);
  if (!fs.existsSync(p)) throw new Error(`missing ${p} — run npm ci first`);
  GlobalFonts.registerFromPath(p, alias);
}

/** Draw text letter by letter, because canvas has no letterSpacing here. */
function tracked(ctx, text, x, y, spacing) {
  let cx = x;
  for (const ch of text) {
    ctx.fillText(ch, cx, y);
    cx += ctx.measureText(ch).width + spacing;
  }
  return cx - spacing - x;
}
const trackedWidth = (ctx, text, spacing) =>
  [...text].reduce((w, ch) => w + ctx.measureText(ch).width + spacing, 0) -
  spacing;

/**
 * A revision cloud: semicircular bumps around a rectangle, the way the other
 * cards' clouds are drawn, so this one does not read as a different tool.
 */
function cloud(ctx, x, y, w, h, r, colour) {
  ctx.save();
  ctx.strokeStyle = colour;
  ctx.lineWidth = 2.2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // Each bump is half a circle bulging away from the rectangle, drawn as a
  // short polyline. Plotting the points rather than calling arc() keeps the
  // direction obvious: at the midpoint of a segment the curve is exactly one
  // radius out along the outward normal, so the scallops can never come out
  // facing inward or close into full circles.
  const edge = (px, py, qx, qy, nx, ny) => {
    const len = Math.hypot(qx - px, qy - py);
    const n = Math.max(1, Math.round(len / (r * 2)));
    for (let i = 0; i < n; i++) {
      const ax = px + ((qx - px) * i) / n;
      const ay = py + ((qy - py) * i) / n;
      const bx = px + ((qx - px) * (i + 1)) / n;
      const by = py + ((qy - py) * (i + 1)) / n;
      const mx = (ax + bx) / 2;
      const my = (ay + by) / 2;
      const rad = Math.hypot(bx - ax, by - ay) / 2;
      ctx.beginPath();
      for (let s = 0; s <= 14; s++) {
        const t = (s / 14) * Math.PI;
        const X = mx + (ax - mx) * Math.cos(t) + nx * rad * Math.sin(t);
        const Y = my + (ay - my) * Math.cos(t) + ny * rad * Math.sin(t);
        s ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y);
      }
      ctx.stroke();
    }
  };
  edge(x, y, x + w, y, 0, -1);
  edge(x + w, y, x + w, y + h, 1, 0);
  edge(x + w, y + h, x, y + h, 0, 1);
  edge(x, y + h, x, y, -1, 0);
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const img = await loadImage(FILE);
const canvas = createCanvas(img.width, img.height);
const ctx = canvas.getContext("2d");
ctx.drawImage(img, 0, 0);

// Guard: only act on the card as it was. The old pill ("TOLERANCE", 9
// characters) is 118px wide; the new one ("TEXT") is far narrower, so the
// width says plainly whether this has already run.
const pillWidth = (() => {
  const d = ctx.getImageData(85, PILL.y, 455, PILL.h).data;
  let mn = 1e9,
    mx = -1;
  for (let r = 0; r < PILL.h; r++)
    for (let c = 0; c < 455; c++) {
      const i = (r * 455 + c) * 4;
      if (
        Math.abs(d[i] - 0x1d) > 6 ||
        Math.abs(d[i + 1] - 0x20) > 6 ||
        Math.abs(d[i + 2] - 0x29) > 6
      ) {
        mn = Math.min(mn, 85 + c);
        mx = Math.max(mx, 85 + c);
      }
    }
  return mx < 0 ? 0 : mx - mn + 1;
})();
console.log(`current pill width: ${pillWidth}px`);
if (pillWidth < 90) {
  console.log("the card has already been rebuilt — nothing to do");
  process.exit(0);
}
if (check) {
  console.log(
    `would replace the TOLERANCE card with TEXT: "${LABEL.before} ${LABEL.tail}" → "${LABEL.after} ${LABEL.tail}"`,
  );
  process.exit(0);
}

// ---- wipe the old contents, leaving the shell and its corners alone -------
ctx.fillStyle = C.white;
ctx.fillRect(ART.x, ART.y, ART.w, ART.h);
ctx.fillStyle = C.dark;
ctx.fillRect(DARK.x, DARK.y, DARK.w, DARK.h);

// ---- the art: a view label on the sheet, clouded, with the changed word ---
{
  const cx = CARD.x + CARD.w / 2;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.font = "27px i600";
  const sp = 1.6;
  const full = `${LABEL.before} ${LABEL.tail}`;
  const wFull = trackedWidth(ctx, full, sp);
  const startX = cx - wFull / 2;
  const baseY = 668;

  ctx.fillStyle = C.ink;
  tracked(ctx, full, startX, baseY, sp);

  // the rule a view caption sits on
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(startX - 2, baseY + 12);
  ctx.lineTo(startX + wFull + 2, baseY + 12);
  ctx.stroke();

  // the cloud encloses the caption block, the way the other cards' do
  cloud(ctx, startX - 22, baseY - 32, wFull + 44, 64, 7, C.cloud);

  // the scale sits outside the cloud: it did not change
  ctx.font = "15px i500";
  ctx.fillStyle = C.faint;
  const scale = "SCALE  1 : 2";
  const wScale = trackedWidth(ctx, scale, 1.2);
  tracked(ctx, scale, cx - wScale / 2, baseY + 72, 1.2);

  // and the box marks the one word that changed
  ctx.font = "27px i600";
  const wBefore = trackedWidth(ctx, LABEL.before, sp);
  ctx.strokeStyle = C.box;
  ctx.lineWidth = 2.4;
  ctx.strokeRect(startX - 6, baseY - 23, wBefore + 12, 32);
}

// ---- the pill ------------------------------------------------------------
{
  ctx.font = "15px i600";
  const sp = 1.4;
  const w = trackedWidth(ctx, "TEXT", sp);
  const pw = Math.round(w + PILL.padL + PILL.padR);
  ctx.strokeStyle = PILL.border;
  ctx.lineWidth = 2;
  roundRect(ctx, PILL.x + 1, PILL.y + 1, pw - 2, PILL.h - 2, (PILL.h - 2) / 2);
  ctx.stroke();
  ctx.fillStyle = PILL.ink;
  tracked(ctx, "TEXT", PILL.x + PILL.padL, PILL.y + 19, sp);
  console.log(
    `pill: TEXT, ${pw}px wide (NOTE, the other four-letter pill, is 68px)`,
  );
}

// ---- the caption: the word that went, struck, then the one that replaced it
{
  ctx.textBaseline = "alphabetic";
  let x = CAPTION.x;
  const gap = 10;

  ctx.font = `${CAPTION.size}px i600`;
  ctx.fillStyle = C.capRed;
  const wB = ctx.measureText(LABEL.before).width;
  ctx.fillText(LABEL.before, x, CAPTION.baseline);
  ctx.strokeStyle = C.capRed;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(x - 1, CAPTION.baseline - 8);
  ctx.lineTo(x + wB + 1, CAPTION.baseline - 8);
  ctx.stroke();
  x += wB + gap;

  ctx.fillStyle = C.capGreen;
  ctx.fillText(LABEL.after, x, CAPTION.baseline);
  x += ctx.measureText(LABEL.after).width + gap;

  ctx.font = `${CAPTION.size}px i700`;
  ctx.fillStyle = C.capWhite;
  ctx.fillText(LABEL.tail, x, CAPTION.baseline);
  console.log(
    `caption ends at x ${Math.round(x + ctx.measureText(LABEL.tail).width)} (the card's text column ends at 538)`,
  );
}

fs.writeFileSync(FILE, canvas.toBuffer("image/png"));
console.log(`rebuilt the sixth card of ${path.relative(root, FILE)} as TEXT`);
