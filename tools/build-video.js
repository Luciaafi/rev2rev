// Builds the demo film that the home page serves.
//
// The film was recorded once, in the browser, and that first render is the
// only master there is: site-src/video/demo-v1-uncorrected.mp4. It is correct
// in every frame but the closing card, which states a price and a licence that
// were overtaken ($59, AGPL). So the card has to be repainted before the film
// can ship.
//
// The first attempt at that did the repainting *and* the re-encoding in the
// browser, because there was no encoder on the machine. Pushing all 1,500
// frames back through a realtime encoder to correct four seconds of text cost
// the whole film: the shipped MP4 came out as H.264 Constrained Baseline at
// 714 kbps with the frame rate doubled to 60, which is blocky across the flat
// backgrounds and smears the dimmed text.
//
// This script does it the other way round. It decodes the master to lossless
// frames, repaints the card on the 118 frames that carry it, and encodes once,
// with a real encoder, at the film's own 30 fps. Every other frame reaches the
// encoder exactly as the master had it.
//
//   node tools/build-video.js [--master <mp4>] [--out <basename>]
//                             [--work <dir>] [--keep] [--poster-at <seconds>]
//
// Needs ffmpeg and ffprobe on PATH. Writes <basename>.mp4, <basename>.webm and
// <basename>-poster.jpg. The master is gitignored and deliberately not shipped,
// so this cannot be re-run from a clean checkout without it.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { GlobalFonts, createCanvas, loadImage } from "@napi-rs/canvas";

const root = path.resolve(import.meta.dirname, "..");
const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(name);
  return i === -1 ? fallback : argv[i + 1];
};
const has = (name) => argv.includes(name);

const master = path.resolve(root, flag("--master", "site-src/video/demo-v1-uncorrected.mp4"));
const outBase = path.resolve(root, flag("--out", "site-src/video/demo"));
const work = path.resolve(root, flag("--work", path.join(os.tmpdir(), "rev2rev-video")));
const posterAt = Number(flag("--poster-at", "17"));

// ---------------------------------------------------------------- the card
//
// Measured off the film itself rather than guessed, and re-checked below: the
// script redraws OLD with these numbers and refuses to touch a frame unless it
// lands on top of the line the master already has.

const OLD = "Desktop app €69 once per seat · no subscription · MIT-licensed source";
const NEW = "Desktop app $59 once per seat · no subscription · open source under the AGPL";

const FIT = { size: 30, font: "InterFix", colour: "#b5b9c1", centre: 960, baseline: 611 };
const BAND = { x: 360, y: 583, w: 1200, h: 42 }; // repainted: clear of the line above and the button below
const PROBE = { x: 458, y: 589, w: 1005, h: 30 }; // where the baked line sits
const FROM = 46.05; // the card is up from here; before it another scene uses this band
const BG_AT = { x: 200, y: 604 }; // flat background, left of the text
const FULL_LUM = 186.3; // luminance of the line once it has finished fading in

const FONT = path.join(root, "site/fonts/inter-latin-400-normal.woff2");

// ---------------------------------------------------------------- helpers

const run = (cmd, args) =>
  execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });

function need(cmd) {
  try {
    run(cmd, ["-version"]);
  } catch {
    throw new Error(`${cmd} is not on PATH, and this script cannot encode without it`);
  }
}

const mb = (bytes) => (bytes / 1048576).toFixed(2) + " MB";
const lum = (d, i) => (d[i] + d[i + 1] + d[i + 2]) / 3;

function bbox(ctx, r) {
  const d = ctx.getImageData(r.x, r.y, r.w, r.h).data;
  let b = null;
  for (let row = 0; row < r.h; row++) {
    for (let c = 0; c < r.w; c++) {
      if (lum(d, (row * r.w + c) * 4) > 38) {
        b ??= { x0: 1e9, x1: -1, y0: 1e9, y1: -1 };
        b.x0 = Math.min(b.x0, r.x + c);
        b.x1 = Math.max(b.x1, r.x + c);
        b.y0 = Math.min(b.y0, r.y + row);
        b.y1 = Math.max(b.y1, r.y + row);
      }
    }
  }
  return b;
}

function peak(ctx, r) {
  const d = ctx.getImageData(r.x, r.y, r.w, r.h).data;
  let p = 0;
  for (let i = 0; i < d.length; i += 4) p = Math.max(p, lum(d, i));
  return p;
}

function drawCard(ctx, text, alpha, bg) {
  ctx.fillStyle = `rgb(${bg[0]},${bg[1]},${bg[2]})`;
  ctx.fillRect(BAND.x, BAND.y, BAND.w, BAND.h);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = FIT.colour;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.font = `${FIT.size}px ${FIT.font}`;
  ctx.fillText(text, FIT.centre, FIT.baseline);
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- build

need("ffmpeg");
need("ffprobe");
if (!fs.existsSync(master)) throw new Error(`no master film at ${master}`);
if (!fs.existsSync(FONT)) throw new Error(`no Inter at ${FONT} — run the site build first`);
if (!GlobalFonts.registerFromPath(FONT, FIT.font)) throw new Error(`could not load ${FONT}`);

const probe = JSON.parse(
  run("ffprobe", [
    "-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=width,height,r_frame_rate,nb_frames,profile",
    "-show_entries", "format=duration",
    "-of", "json", master,
  ]),
);
const s = probe.streams[0];
const [num, den] = s.r_frame_rate.split("/").map(Number);
const fps = num / den;
console.log(
  `master  ${path.relative(root, master)}  ${s.width}x${s.height}  ${fps} fps  ` +
    `${s.nb_frames} frames  H.264 ${s.profile}  ${mb(fs.statSync(master).size)}`,
);

const frames = path.join(work, "frames");
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(frames, { recursive: true });

console.log("decode  master to lossless frames");
run("ffmpeg", [
  "-v", "error", "-i", master,
  "-fps_mode", "passthrough", "-compression_level", "1",
  path.join(frames, "f%05d.png"),
]);
const files = fs.readdirSync(frames).sort();
if (files.length !== Number(s.nb_frames))
  throw new Error(`decoded ${files.length} frames but the master declares ${s.nb_frames}`);

// --- calibration: does OLD, drawn with FIT, reproduce the line in the master?

const calIndex = Math.round(48 * fps); // 1-based frame at t=48s, well inside the card
const cal = await loadImage(path.join(frames, files[calIndex - 1]));
const canvas = createCanvas(s.width, s.height);
const ctx = canvas.getContext("2d");
ctx.drawImage(cal, 0, 0);
const baked = bbox(ctx, PROBE);
if (!baked) throw new Error("no closing-card text found at t=48s — has the film changed?");
const bgPix = ctx.getImageData(BG_AT.x, BG_AT.y, 1, 1).data;
const bg = [bgPix[0], bgPix[1], bgPix[2]];
const bgLum = (bg[0] + bg[1] + bg[2]) / 3;
drawCard(ctx, OLD, 1, bg);
const mine = bbox(ctx, PROBE);
const off = {
  x0: mine.x0 - baked.x0, x1: mine.x1 - baked.x1,
  y0: mine.y0 - baked.y0, y1: mine.y1 - baked.y1,
};
console.log(`calibrate  baked x ${baked.x0}-${baked.x1} y ${baked.y0}-${baked.y1}`);
console.log(`           mine  x ${mine.x0}-${mine.x1} y ${mine.y0}-${mine.y1}`);
console.log(`           off   x0 ${off.x0} x1 ${off.x1} y0 ${off.y0} y1 ${off.y1}`);
if (Math.abs(off.x0) > 3 || Math.abs(off.x1) > 3 || Math.abs(off.y0) > 2 || Math.abs(off.y1) > 2)
  throw new Error("calibration failed: re-measure FIT before repainting anything");

// --- repaint the frames that carry the card

let patched = 0;
for (let i = 0; i < files.length; i++) {
  const t = i / fps;
  if (t < FROM) continue;
  const file = path.join(frames, files[i]);
  const img = await loadImage(file);
  ctx.drawImage(img, 0, 0);
  const p = peak(ctx, PROBE);
  const d = ctx.getImageData(BG_AT.x, BG_AT.y, 1, 1).data;
  const frameBg = [d[0], d[1], d[2]];
  const frameBgLum = (d[0] + d[1] + d[2]) / 3;
  const alpha = Math.max(0, Math.min(1, (p - frameBgLum) / (FULL_LUM - frameBgLum)));
  if (alpha <= 0.02) continue;
  drawCard(ctx, NEW, alpha, frameBg);
  fs.writeFileSync(file, canvas.toBuffer("image/png"));
  patched++;
}
console.log(`repaint  ${patched} of ${files.length} frames carry the closing card`);
if (patched === 0) throw new Error("no frames were repainted — the card would still state the old price");

// --- encode once, properly

const seq = path.join(frames, "f%05d.png");
console.log("encode  H.264 High");
run("ffmpeg", [
  "-v", "error", "-y", "-framerate", String(fps), "-i", seq,
  "-c:v", "libx264", "-profile:v", "high", "-level:v", "4.0", "-preset", "veryslow", "-crf", "20",
  "-pix_fmt", "yuv420p", "-g", String(Math.round(fps * 2)), "-movflags", "+faststart",
  outBase + ".mp4",
]);
// Row multithreading makes this one non-reproducible byte for byte: libvpx
// partitions by thread, so two runs of the same frames differ slightly. The
// H.264 encode and the poster above do reproduce exactly.
console.log("encode  VP9");
run("ffmpeg", [
  "-v", "error", "-y", "-framerate", String(fps), "-i", seq,
  "-c:v", "libvpx-vp9", "-crf", "32", "-b:v", "0", "-row-mt", "1",
  "-deadline", "good", "-cpu-used", "1", "-pix_fmt", "yuv420p",
  outBase + ".webm",
]);
console.log("poster");
run("ffmpeg", [
  "-v", "error", "-y", "-i", path.join(frames, files[Math.round(posterAt * fps)]),
  "-q:v", "6", outBase + "-poster.jpg",
]);

// --- report

for (const ext of [".mp4", ".webm"]) {
  const f = outBase + ext;
  const p = JSON.parse(
    run("ffprobe", [
      "-v", "error", "-select_streams", "v:0",
      "-show_entries", "stream=codec_name,profile,level,r_frame_rate",
      "-of", "json", f,
    ]),
  ).streams[0];
  // Level matters as much as profile: 1080p30 belongs at 4.0, and x264 left to
  // itself picks 5.1, which older hardware decoders are entitled to refuse.
  const level = p.codec_name === "h264" ? ` L${(p.level / 10).toFixed(1)}` : "";
  console.log(
    `  ${path.basename(f).padEnd(11)} ${p.codec_name} ${p.profile}${level}  ` +
      `${p.r_frame_rate} fps  ${mb(fs.statSync(f).size)}`,
  );
}
console.log(`  ${path.basename(outBase + "-poster.jpg")}  ${mb(fs.statSync(outBase + "-poster.jpg").size)}`);

if (has("--keep")) console.log(`frames kept in ${frames}`);
else fs.rmSync(work, { recursive: true, force: true });
