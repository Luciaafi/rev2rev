/**
 * PDF loading, page rasterising and text extraction.
 *
 * Everything here is local: pdf.js is pointed at the copies of its font, cmap
 * and wasm data inside node_modules, JavaScript in the PDF is never evaluated
 * and nothing is fetched over the network.
 */

import fs from "fs";
import path from "path";
import { createRequire } from "module";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { log } from "./util.js";

const require = createRequire(import.meta.url);
const { createCanvas } = require("@napi-rs/canvas");
const PKG = path.dirname(require.resolve("pdfjs-dist/package.json"));
const asDir = (p) => path.join(PKG, p).replace(/\\/g, "/") + "/";

export { createCanvas };

export async function openPdf(file) {
  const data = new Uint8Array(fs.readFileSync(file));
  const task = pdfjs.getDocument({
    data,
    isEvalSupported: false, // never run JavaScript embedded in the drawing
    disableAutoFetch: true,
    standardFontDataUrl: asDir("standard_fonts"),
    cMapUrl: asDir("cmaps"),
    cMapPacked: true,
    wasmUrl: asDir("wasm"),
  });
  const pdf = await task.promise;
  let info = {};
  try {
    info = (await pdf.getMetadata()).info || {};
  } catch {
    /* metadata is optional */
  }
  return {
    file,
    name: path.basename(file),
    bytes: data.length,
    numPages: pdf.numPages,
    title: info.Title || "",
    producer: info.Producer || "",
    created: info.CreationDate || "",
    modified: info.ModDate || "",
    _pdf: pdf,
    _task: task,
    async page(n) {
      return pdf.getPage(n);
    },
    async close() {
      try {
        await task.destroy();
      } catch {
        /* ignore */
      }
    },
  };
}

/**
 * Rasterise one page to an 8-bit grey buffer.
 * Returns { w, h, gray, viewport, scale, sizePt, inverted }.
 * White-on-black exports are detected and inverted so ink is always dark.
 */
export async function rasterise(page, dpi, rotationOffset = 0, maxPixels = 80e6) {
  const rotation = (((page.rotate + rotationOffset) % 360) + 360) % 360;
  let scale = dpi / 72;
  let viewport = page.getViewport({ scale, rotation });
  // An E-size sheet at 300 dpi is 140 megapixels, and the RGBA buffer alone
  // would be over a gigabyte. Drop the resolution for that page rather than
  // run the machine out of memory; everything downstream works from the
  // resolution actually used, so the millimetre figures stay right.
  let capped = false;
  if (viewport.width * viewport.height > maxPixels) {
    scale *= Math.sqrt(maxPixels / (viewport.width * viewport.height));
    viewport = page.getViewport({ scale, rotation });
    capped = true;
  }
  const w = Math.max(1, Math.round(viewport.width));
  const h = Math.max(1, Math.round(viewport.height));
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  await page.render({ canvasContext: ctx, canvas, viewport, intent: "print" }).promise;

  const rgba = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  let sum = 0;
  for (let i = 0, p = 0; p < gray.length; i += 4, p++) {
    // Rec. 601 luma, integer maths
    const v = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
    gray[p] = v;
    sum += v;
  }
  const mean = sum / gray.length;
  const inverted = mean < 110;
  if (inverted) for (let p = 0; p < gray.length; p++) gray[p] = 255 - gray[p];

  const unrotated = page.getViewport({ scale: 1, rotation: 0 });
  return {
    w,
    h,
    gray,
    viewport,
    scale,
    dpi: scale * 72,
    cappedDpi: capped,
    inverted,
    rotation: viewport.rotation,
    sizePt: { w: unrotated.width, h: unrotated.height },
  };
}

/** Ink mask: 1 where the pixel is darker than `threshold`. */
export function inkMask(gray, threshold) {
  const m = new Uint8Array(gray.length);
  let n = 0;
  for (let i = 0; i < gray.length; i++) {
    if (gray[i] < threshold) {
      m[i] = 1;
      n++;
    }
  }
  m.count = n;
  return m;
}

const SPACES = /\s+/g;

/**
 * Text runs for a page, in viewport (raster) pixel coordinates.
 * Each item: { str, norm, x, y, w, h, angle, size, font }  (x,y = top-left of
 * the axis-aligned box; rotated runs get the box of their rotated quad).
 */
export async function pageText(page, viewport) {
  let content;
  try {
    content = await page.getTextContent({ includeMarkedContent: false });
  } catch (e) {
    log("  ! text extraction failed:", e.message);
    return [];
  }
  const out = [];
  for (const item of content.items) {
    if (item.type) continue; // marked-content markers
    const str = (item.str || "").replace(/\u0000/g, "");
    if (!str.trim()) continue;
    const t = pdfjs.Util.transform(viewport.transform, item.transform);
    const [a, b, c, d, e, f] = t;
    const alongLen = Math.hypot(a, b) || 1;
    const upLen = Math.hypot(c, d) || 1;
    const ux = a / alongLen;
    const uy = b / alongLen;
    const vx = c / upLen;
    const vy = d / upLen;
    const wPx = (item.width || 0) * viewport.scale;
    const hPx = (item.height || 0) * viewport.scale || upLen;
    // quad: baseline-left origin, ascent up, a little descent down
    const xs = [];
    const ys = [];
    for (const along of [0, wPx]) {
      for (const up of [-0.25 * hPx, hPx]) {
        xs.push(e + ux * along + vx * up);
        ys.push(f + uy * along + vy * up);
      }
    }
    out.push({
      str,
      norm: str.replace(SPACES, " ").trim(),
      x: Math.min(...xs),
      y: Math.min(...ys),
      w: Math.max(...xs) - Math.min(...xs),
      h: Math.max(...ys) - Math.min(...ys),
      cx: (Math.min(...xs) + Math.max(...xs)) / 2,
      cy: (Math.min(...ys) + Math.max(...ys)) / 2,
      ox: e,
      oy: f,
      ux,
      uy,
      angle: Math.atan2(b, a),
      size: hPx,
      font: item.fontName || "",
    });
  }
  return out;
}
