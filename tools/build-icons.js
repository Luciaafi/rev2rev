/**
 * Render brand/icon PNGs from site-src/favicon.svg.
 *
 *   node tools/build-icons.js [--out brand]
 *
 * The SVG stays the source of truth — it is what the site serves and what the
 * desktop app is built from. This only re-renders it at the fixed sizes other
 * places insist on: app stores, Windows tiles, social cards, a slide deck.
 *
 * Three variants per size:
 *   rev2rev-<n>.png           the icon as the site shows it, on its dark tile
 *   rev2rev-<n>-on-light.png  transparent, R inked — for pale backgrounds
 *   rev2rev-<n>-on-dark.png   transparent, R white — for dark backgrounds
 *
 * Re-run it whenever favicon.svg changes; nothing here is committed by hand.
 */
import fs from "node:fs";
import path from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const svgPath = path.join(root, "site-src", "favicon.svg");
const outDir = path.resolve(root, flag("--out", "brand"));

// 1024 for anything that will be scaled down later, 180 for an iOS home
// screen, 32 and 16 because a browser tab still asks for them.
const SIZES = [1024, 512, 256, 180, 128, 64, 32, 16];

const svg = fs.readFileSync(svgPath, "utf8");

const INK = "#2b2e3e"; // the tile colour, and the R's colour once the tile goes

/** The tile is the first <rect>; without it the mark stands on its own. */
function markOnly(source) {
  const stripped = source.replace(/\s*<rect\b[^>]*\/>\s*/, "\n  ");
  if (stripped === source)
    throw new Error("no background rect found in the SVG");
  return stripped;
}

/**
 * On transparency the white R is invisible against anything pale, so the
 * light-background variant inks it instead. The 2 stays brand yellow in both:
 * it reads on either, and it is the half of the mark people remember.
 */
function forLightBackground(source) {
  const inked = source.replace('stroke="#ffffff"', `stroke="${INK}"`);
  if (inked === source) throw new Error("no white stroke found to ink");
  return inked;
}

async function render(source, size) {
  // Rasterising from a viewBox at the target size, rather than scaling one
  // bitmap down, keeps the strokes crisp at 16px where it matters most.
  const sized = source.replace(
    "<svg ",
    `<svg width="${size}" height="${size}" `,
  );
  const img = await loadImage(Buffer.from(sized, "utf8"));
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, size, size);
  return canvas.encode("png");
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const onDark = markOnly(svg);
  const onLight = forLightBackground(onDark);
  const variants = [
    [svg, ""], // the tile: safe on any background
    [onLight, "-on-light"], // transparent, inked R
    [onDark, "-on-dark"], // transparent, white R
  ];
  let written = 0;
  let bytes = 0;

  for (const size of SIZES) {
    for (const [source, suffix] of variants) {
      const png = await render(source, size);
      const name = `rev2rev-${size}${suffix}.png`;
      fs.writeFileSync(path.join(outDir, name), png);
      written++;
      bytes += png.length;
    }
  }

  // The vectors beside the renders, so the folder is a whole kit: anything
  // that can take an SVG should, and scale without asking for another size.
  fs.copyFileSync(svgPath, path.join(outDir, "rev2rev.svg"));
  fs.writeFileSync(path.join(outDir, "rev2rev-on-light.svg"), onLight);
  fs.writeFileSync(path.join(outDir, "rev2rev-on-dark.svg"), onDark);

  const kb = (bytes / 1024).toFixed(1);
  process.stdout.write(
    `${written} PNGs (${kb} KB) + 3 SVGs in ${path.relative(root, outDir) || "."}/\n`,
  );
}

main().catch((err) => {
  process.stderr.write(String(err && err.stack ? err.stack : err) + "\n");
  process.exit(1);
});
