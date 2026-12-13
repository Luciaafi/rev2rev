/**
 * Browser stand-in for src/render.js.
 *
 * Same job as the Node version — open a PDF, rasterise a page to grey, pull
 * its text — but drawing happens on an OffscreenCanvas inside a Web Worker,
 * and pdf.js is pointed at the copies of its font and wasm data shipped with
 * the page. Nothing is fetched from anywhere else, JavaScript inside the
 * drawing is never evaluated, and the file itself never leaves the browser.
 */

import * as pdfjs from "../vendor/pdf.min.mjs";
import { log } from "./util.js";

const VENDOR = new URL("../vendor/", import.meta.url).href;

// pdf.js parses in a worker of its own. Started from a URL it would build that
// worker through window.location, which does not exist in here, so hand it a
// worker we started ourselves. If the browser refuses a nested worker, pdf.js
// parses on this thread instead: slower, but still off the page's thread.
try {
  pdfjs.GlobalWorkerOptions.workerPort = new Worker(VENDOR + "pdf.worker.min.mjs", { type: "module" });
} catch {
  try {
    pdfjs.GlobalWorkerOptions.workerSrc = VENDOR + "pdf.worker.min.mjs";
  } catch {
    /* in-thread parsing it is */
  }
}

/**
 * Fonts, colour profiles and the image codecs, fetched with plain fetch().
 * pdf.js's own loader checks document.baseURI first, which is a ReferenceError
 * in a worker, and every font then fails to load — quietly, as a warning, with
 * the drawing rendered in fallback glyphs.
 */
class WorkerDataFactory {
  constructor({ cMapUrl = null, standardFontDataUrl = null, wasmUrl = null } = {}) {
    this.cMapUrl = cMapUrl;
    this.standardFontDataUrl = standardFontDataUrl;
    this.wasmUrl = wasmUrl;
  }
  async fetch({ kind, filename }) {
    const base = this[kind];
    if (!base) throw new Error(`Ensure that the \`${kind}\` API parameter is provided.`);
    // the Type 1 fonts are served with .txt on the end; see tools/build-web.js
    const url = base + (filename.endsWith(".pfb") ? filename + ".txt" : filename);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Unable to load ${kind} at: ${url} (${res.status})`);
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  }
}

/** Image filters are an HTML trick; the command line build does without them too. */
class NoFilterFactory {
  addFilter() {
    return "none";
  }
  addHCMFilter() {
    return "none";
  }
  addAlphaFilter() {
    return "none";
  }
  addLuminosityFilter() {
    return "none";
  }
  addKnockoutFilter() {
    return "none";
  }
  addHighlightHCMFilter() {
    return "none";
  }
  addSelectionHCMFilter() {
    return "none";
  }
  addSelectionFilter() {
    return "none";
  }
  createSelectionStyle() {
    return null;
  }
  destroy() {}
}

export function createCanvas(w, h) {
  const width = Math.max(1, Math.round(w));
  const height = Math.max(1, Math.round(h));
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  const c = globalThis.document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

/** pdf.js's canvas factory, without a DOM to make canvases from. */
class WorkerCanvasFactory {
  constructor({ enableHWA = false } = {}) {
    this.hwa = enableHWA;
  }
  create(width, height) {
    if (width <= 0 || height <= 0) throw new Error("Invalid canvas size");
    const canvas = createCanvas(width, height);
    return { canvas, context: canvas.getContext("2d", { willReadFrequently: !this.hwa }) };
  }
  reset(cc, width, height) {
    if (!cc.canvas) throw new Error("Canvas is not specified");
    cc.canvas.width = Math.max(1, width);
    cc.canvas.height = Math.max(1, height);
  }
  destroy(cc) {
    if (!cc.canvas) return;
    cc.canvas.width = cc.canvas.height = 0;
    cc.canvas = null;
    cc.context = null;
  }
  getNoAlphaContext(canvas) {
    return canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  }
}

/**
 * @param {{name:string, bytes:Uint8Array}} input
 */
export async function openPdf(input) {
  const src = input.bytes instanceof Uint8Array ? input.bytes : new Uint8Array(input.bytes);
  // pdf.js takes ownership of the buffer it is given, and the same bytes are
  // opened again when the comparison is re-run at another resolution.
  const data = src.slice();
  const task = pdfjs.getDocument({
    data,
    isEvalSupported: false, // never run JavaScript embedded in the drawing
    disableAutoFetch: true,
    disableFontFace: true, // no DOM to install a font in
    disableWorkerRendering: true, // and no second nested worker
    standardFontDataUrl: VENDOR + "standard_fonts/",
    wasmUrl: VENDOR + "wasm/",
    cMapPacked: true,
    useWorkerFetch: false,
    CanvasFactory: WorkerCanvasFactory,
    BinaryDataFactory: WorkerDataFactory,
    FilterFactory: NoFilterFactory,
  });
  const pdf = await task.promise;
  let info = {};
  try {
    info = (await pdf.getMetadata()).info || {};
  } catch {
    /* metadata is optional */
  }
  return {
    file: input.name,
    name: input.name,
    bytes: src.length,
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
  // A browser tab has less memory to play with than Node, and an E-size sheet
  // at 300 dpi needs over a gigabyte for the RGBA buffer alone. Drop the
  // resolution for that page instead; everything downstream works from the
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
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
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

  // let the page image go before the next one is rasterised
  canvas.width = canvas.height = 0;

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
