/**
 * Render the horizontal logo — the thing a directory means when it asks for
 * "your logo" and will not take a square icon.
 *
 *   node tools/build-wordmark.js [--out brand]
 *
 * The site's own wordmark is HTML and CSS: `.brand` in site-src/site.css, in
 * Manrope 800 at -0.03em with the 2 in the accent colour. That is fine on a web
 * page and useless anywhere else, because there is no file to upload. This
 * reproduces it from the same font and the same tokens and writes it out.
 *
 * Text is converted to paths (SvgExportFlag.ConvertTextToPaths), so the SVGs
 * carry no font reference and render identically on a machine that has never
 * heard of Manrope. Nothing here depends on a font being installed.
 *
 * Two shapes, because they answer different questions:
 *   rev2rev-text-*      the wordmark alone — the safe horizontal logo
 *   rev2rev-wordmark-*  the mark and the wordmark locked up side by side
 *
 * NOTE, for whoever picks: the mark's 2 is brand yellow and the wordmark's 2 is
 * accent purple, because that is how each is drawn today — the favicon in
 * site-src/favicon.svg, the wordmark in site.css. Side by side in the lockup
 * the two 2s do not match. Yellow text would not survive a white background, so
 * the wordmark follows the site rather than the icon. Deciding which colour the
 * 2 is everywhere is a brand decision, not a build one, and until it is made the
 * text-only files are the ones to send a directory.
 *
 * Re-run after changing favicon.svg, the .brand rule, or the tokens below.
 * Nothing in brand/ is edited by hand.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GlobalFonts,
  SVGCanvas,
  SvgExportFlag,
  createCanvas,
  loadImage,
} from "@napi-rs/canvas";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const outDir = path.resolve(root, flag("--out", "brand"));
const svgPath = path.join(root, "site-src", "favicon.svg");

/**
 * Manrope 800, from the package the site builds its own copy from, so the file
 * and the page cannot drift apart.
 */
const FONT_FILE = path.join(
  root,
  "node_modules/@fontsource/manrope/files/manrope-latin-800-normal.woff2",
);
const FAMILY = "Rev2RevDisplay";

/** web/index.html :root, which is where the site's own colours come from. */
const INK = "#2b2e3e";
const ACCENT = "#7d53de"; // light theme
const ACCENT_DARK = "#a98cf0"; // dark theme
const WHITE = "#ffffff";

/**
 * Geometry. The font size is the unit; everything else is a ratio of it, so
 * changing FONT alone rescales the lockup without reshaping it.
 */
const FONT = 104;
const TRACKING = -0.03; // em, from .brand's letter-spacing
const MARK = Math.round(FONT * 1.15); // the mark sits a little taller than the caps
const GAP = Math.round(FONT * 0.29);
const PAD = Math.round(FONT * 0.23);
/** How tall the mark's ink sits against the cap height, once the tile is gone. */
const INK_TO_CAP = 1.12;

const WORD = "Rev2Rev";
const SEGMENTS = [
  ["Rev", "ink"],
  ["2", "accent"],
  ["Rev", "ink"],
];

/** PNG widths: a profile header, a listing thumbnail, and an email signature. */
const PNG_WIDTHS = [1600, 800, 400];

function measured() {
  const ctx = createCanvas(8, 8).getContext("2d");
  ctx.font = `800 ${FONT}px ${FAMILY}`;
  const tracking = FONT * TRACKING;
  ctx.letterSpacing = `${tracking}px`;

  // measureText applies the tracking after the last glyph too, so the advance
  // to a following character is the honest x for the next segment, and the ink
  // actually drawn is one tracking unit narrower than the advance.
  const advance = (s) => ctx.measureText(s).width;
  const xs = [0, advance("Rev"), advance("Rev2")];
  const width = advance(WORD) - tracking;
  const cap = ctx.measureText(WORD).actualBoundingBoxAscent;
  if (!(width > 0) || !(cap > 0))
    throw new Error(`the font did not measure: width ${width}, cap ${cap}`);
  return { xs, width, cap, tracking };
}

/** The wordmark as SVG path elements, one fill per segment. */
function wordPaths({ xs, width, cap, tracking }, colours) {
  const canvas = new SVGCanvas(
    Math.ceil(width),
    Math.ceil(cap * 1.4),
    SvgExportFlag.ConvertTextToPaths,
  );
  const ctx = canvas.getContext("2d");
  ctx.font = `800 ${FONT}px ${FAMILY}`;
  ctx.letterSpacing = `${tracking}px`;
  SEGMENTS.forEach(([text, role], i) => {
    ctx.fillStyle = colours[role];
    ctx.fillText(text, xs[i], cap);
  });
  const svg = canvas.getContent().toString("utf8");
  const paths = svg.match(/<path\b[^>]*\/>/g);
  if (!paths || paths.length < SEGMENTS.length)
    throw new Error(
      `expected at least ${SEGMENTS.length} paths, got ${paths ? paths.length : 0}`,
    );
  if (/<text\b/.test(svg) || /font-family/.test(svg))
    throw new Error("the SVG still references a font; text was not converted");
  return paths.join("\n    ");
}

/** The favicon's own elements, so the lockup's mark is the mark, not a copy. */
function markParts(svg) {
  const inner = svg
    .replace(/^[\s\S]*?<svg\b[^>]*>/, "")
    .replace(/<\/svg>[\s\S]*$/, "")
    .trim();
  const tile = inner.match(/<rect\b[^>]*\/>/);
  if (!tile) throw new Error("no background rect found in the SVG");
  const strokes = inner.replace(tile[0], "").trim();
  if (!strokes.includes('stroke="#ffffff"'))
    throw new Error("no white stroke found in the SVG");
  return {
    tile: tile[0],
    onDark: strokes,
    onLight: strokes.replace('stroke="#ffffff"', `stroke="${INK}"`),
  };
}

/**
 * Where the mark's ink actually is inside its 64-unit box, in those units.
 *
 * The tile fills the box, so a tile lockup can be laid out from the box alone.
 * Strip the tile and only about 45% of the box is ink, which placed the same
 * way reads as a mark two sizes too small beside the wordmark. Measuring it
 * means the transparent lockups can be set by the ink instead.
 */
async function inkBox(svgBody) {
  const N = 512;
  const probe = document_(64, 64, svgBody).replace(
    'width="64" height="64"',
    `width="${N}" height="${N}"`,
  );
  const img = await loadImage(Buffer.from(probe, "utf8"));
  const canvas = createCanvas(N, N);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, N, N);
  const { data } = ctx.getImageData(0, 0, N, N);
  let x0 = N;
  let y0 = N;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (data[(y * N + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) throw new Error("the mark rendered empty");
  const u = 64 / N;
  return {
    x: x0 * u,
    y: y0 * u,
    w: (x1 - x0 + 1) * u,
    h: (y1 - y0 + 1) * u,
  };
}

function document_(width, height, body) {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}" role="img" aria-label="Rev2Rev">\n  ` +
    body.trim() +
    "\n</svg>\n"
  );
}

async function png(svg, width) {
  // Re-rasterise the composed document at the target width rather than scaling
  // a bitmap, so the strokes stay crisp at 400px.
  const m = /width="(\d+)" height="(\d+)"/.exec(svg);
  const height = Math.round((width * +m[2]) / +m[1]);
  const sized = svg.replace(m[0], `width="${width}" height="${height}"`);
  const img = await loadImage(Buffer.from(sized, "utf8"));
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, width, height);
  return { buffer: await canvas.encode("png"), width, height };
}

async function main() {
  if (!fs.existsSync(FONT_FILE))
    throw new Error(
      `Manrope is missing: ${path.relative(root, FONT_FILE)}. Run npm install.`,
    );
  GlobalFonts.registerFromPath(FONT_FILE, FAMILY);
  if (!GlobalFonts.families.some((f) => f.family === FAMILY))
    throw new Error(`the font did not register as ${FAMILY}`);

  const mark = markParts(fs.readFileSync(svgPath, "utf8"));
  const geo = measured();
  const scale = MARK / 64; // the favicon's viewBox
  const height = MARK + PAD * 2;
  const textX = PAD + MARK + GAP;
  const baseline = PAD + (MARK + geo.cap) / 2;

  const light = { ink: INK, accent: ACCENT };
  const dark = { ink: WHITE, accent: ACCENT_DARK };

  /** The tile lockup: the tile is the visual object, so lay it out by its box. */
  const tileLockup = (markBody, colours) =>
    document_(
      Math.ceil(textX + geo.width + PAD),
      height,
      `<g transform="translate(${PAD} ${PAD}) scale(${scale.toFixed(6)})">\n    ` +
        markBody.replace(/\n\s*/g, "\n    ") +
        `\n  </g>\n  <g transform="translate(${textX} ${(baseline - geo.cap).toFixed(3)})">\n    ` +
        wordPaths(geo, colours) +
        "\n  </g>",
    );

  /**
   * The transparent lockup: no tile to carry the mark, so the ink is sized
   * against the wordmark's cap height and centred on the same band.
   */
  const inkLockup = async (markBody, colours) => {
    const box = await inkBox(markBody);
    const s = (geo.cap * INK_TO_CAP) / box.h;
    const w = box.w * s;
    const h = box.h * s;
    const top = PAD + (MARK - h) / 2;
    const gap = Math.round(FONT * 0.34); // a shade wider: no tile edge to stop the eye
    const x = PAD + w + gap;
    return document_(
      Math.ceil(x + geo.width + PAD),
      height,
      `<g transform="translate(${(PAD - box.x * s).toFixed(3)} ${(top - box.y * s).toFixed(3)}) scale(${s.toFixed(6)})">\n    ` +
        markBody.replace(/\n\s*/g, "\n    ") +
        `\n  </g>\n  <g transform="translate(${x.toFixed(3)} ${(baseline - geo.cap).toFixed(3)})">\n    ` +
        wordPaths(geo, colours) +
        "\n  </g>",
    );
  };

  /** The wordmark alone, trimmed to its own ink. */
  const textOnly = (colours) =>
    document_(
      Math.ceil(geo.width),
      Math.ceil(geo.cap),
      `<g>\n    ${wordPaths(geo, colours)}\n  </g>`,
    );

  const files = [
    ["rev2rev-wordmark", tileLockup(`${mark.tile}\n${mark.onDark}`, light)],
    ["rev2rev-wordmark-on-light", await inkLockup(mark.onLight, light)],
    ["rev2rev-wordmark-on-dark", await inkLockup(mark.onDark, dark)],
    ["rev2rev-text-on-light", textOnly(light)],
    ["rev2rev-text-on-dark", textOnly(dark)],
  ];

  fs.mkdirSync(outDir, { recursive: true });
  const report = [];
  for (const [name, svg] of files) {
    fs.writeFileSync(path.join(outDir, `${name}.svg`), svg);
    const sizes = [];
    for (const w of PNG_WIDTHS) {
      const out = await png(svg, w);
      fs.writeFileSync(path.join(outDir, `${name}-${w}.png`), out.buffer);
      sizes.push(`${out.width}x${out.height}`);
    }
    const box = /width="(\d+)" height="(\d+)"/.exec(svg);
    report.push(`  ${name}  ${box[1]}x${box[2]} svg + ${sizes.join(", ")}`);
  }

  process.stdout.write(
    `wordmark: Manrope 800 at ${FONT}px, ${TRACKING}em, cap ${geo.cap}px, ` +
      `text ${geo.width.toFixed(1)}px wide\n` +
      report.join("\n") +
      `\n${files.length} SVGs + ${files.length * PNG_WIDTHS.length} PNGs in ` +
      `${path.relative(root, outDir) || "."}/\n`,
  );
}

main().catch((err) => {
  process.stderr.write(String(err && err.stack ? err.stack : err) + "\n");
  process.exit(1);
});
