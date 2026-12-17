/**
 * Browser stand-in for src/images.js: the same images, encoded as Blobs the
 * page can show, rather than Buffers written to disk.
 *
 * Image output: the page views the viewer composites, and the per-change
 * before/after crops.
 *
 * Three assets per sheet (old, new, change mask) are enough for every view
 * mode — the viewer tints and blends them in the browser, so an overlay costs
 * no extra bytes.
 */

import { createCanvas } from "./render.js";
import { downsampleGray, dilate } from "./raster.js";

/**
 * The Node build hands compare() an encoded Buffer; here each image is a Blob,
 * handed over as the promise of one. compare() awaits whatever it puts into
 * the asset store, so both shapes drop straight in.
 */
function toBlob(canvas, type, quality) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type, quality });
  return new Promise((res) => canvas.toBlob(res, type, quality));
}

export const COLOURS = {
  added: [22, 163, 74], // green: only in the new revision
  removed: [220, 38, 38], // red: only in the old revision
};

function grayCanvas(gray, w, h) {
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let i = 0, p = 0; p < gray.length; i += 4, p++) {
    d[i] = d[i + 1] = d[i + 2] = gray[p];
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function jpeg(canvas, quality = 72) {
  return toBlob(canvas, "image/jpeg", quality / 100);
}

export function png(canvas) {
  return toBlob(canvas, "image/png");
}

/** Majority-vote downsample of the change map (ties go to "removed"). */
function downsampleChange(map, w, h, dw, dh) {
  const out = new Uint8Array(dw * dh);
  const fx = w / dw;
  const fy = h / dh;
  for (let y = 0; y < dh; y++) {
    const y0 = (y * fy) | 0;
    const y1 = Math.max(y0 + 1, ((y + 1) * fy) | 0);
    for (let x = 0; x < dw; x++) {
      const x0 = (x * fx) | 0;
      const x1 = Math.max(x0 + 1, ((x + 1) * fx) | 0);
      let a = 0;
      let r = 0;
      for (let yy = y0; yy < y1 && yy < h; yy++) {
        const row = yy * w;
        for (let xx = x0; xx < x1 && xx < w; xx++) {
          const v = map[row + xx];
          if (v === 1) a++;
          else if (v === 2) r++;
        }
      }
      out[y * dw + x] = a === 0 && r === 0 ? 0 : a > r ? 1 : 2;
    }
  }
  return out;
}

/**
 * How much of each pixel the mask covers, 0..255, as a 3x3 mean.
 *
 * Run after the dilation, never before: a change one pixel wide has a solid
 * core by then, so softening its edges does not leave the whole of it half
 * transparent. Integer sums throughout — the same thing in Float32 is 50 MB of
 * scratch on an A0 sheet, inside a worker, for no extra precision.
 */
function coverage(mask, w, h) {
  const rows = new Uint8Array(w * h); // 0..3, the horizontal sum
  for (let y = 0; y < h; y++) {
    const r = y * w;
    for (let x = 0; x < w; x++) {
      rows[r + x] =
        mask[r + (x > 0 ? x - 1 : 0)] +
        mask[r + x] +
        mask[r + (x < w - 1 ? x + 1 : w - 1)];
    }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const u = (y > 0 ? y - 1 : 0) * w;
    const m = y * w;
    const d = (y < h - 1 ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      out[m + x] = Math.round(
        ((rows[u + x] + rows[m + x] + rows[d + x]) * 255) / 9,
      );
    }
  }
  return out;
}

function maskCanvas(codes, w, h, grow) {
  // grow each colour separately so thin changes stay visible when zoomed out
  const addMask = new Uint8Array(w * h);
  const remMask = new Uint8Array(w * h);
  for (let i = 0; i < codes.length; i++) {
    if (codes[i] === 1) addMask[i] = 1;
    else if (codes[i] === 2) remMask[i] = 1;
  }
  const a = grow > 0 ? dilate(addMask, w, h, grow) : addMask;
  const r = grow > 0 ? dilate(remMask, w, h, grow) : remMask;
  // Soft edges, because this is drawn at display resolution and then magnified
  // by the viewer: at 130% on a 2x screen one pixel of it covers 2.6 on the
  // glass. An alpha that is only ever 0 or 255 gives the browser nothing to
  // interpolate, so the change ink climbs the zoom as a staircase while the
  // greyscale drawing underneath it, which is anti-aliased, stays smooth.
  const ac = coverage(a, w, h);
  const rc = coverage(r, w, h);
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let p = 0, i = 0; p < w * h; p++, i += 4) {
    const rv = rc[p];
    const av = ac[p];
    if (!rv && !av) {
      d[i + 3] = 0;
      continue;
    }
    // Removed takes a tie, as it did when these were flags rather than cover.
    const colour = rv >= av ? COLOURS.removed : COLOURS.added;
    d[i] = colour[0];
    d[i + 1] = colour[1];
    d[i + 2] = colour[2];
    d[i + 3] = rv >= av ? rv : av;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * Page-level assets at display resolution.
 * @returns {{dw:number, dh:number, scale:number, old:Buffer, new:Buffer, mask:Buffer}}
 */
export function pageAssets({
  oldGray,
  newGray,
  map,
  w,
  h,
  maxDisplay = 2600,
  quality = 72,
}) {
  const scale = Math.min(1, maxDisplay / Math.max(w, h));
  const dw = Math.max(1, Math.round(w * scale));
  const dh = Math.max(1, Math.round(h * scale));
  const ds = (g) => (scale < 1 ? downsampleGray(g, w, h, dw, dh) : g);
  const codes = scale < 1 ? downsampleChange(map, w, h, dw, dh) : map;
  const grow = scale < 1 ? 1 : 1;
  return {
    dw,
    dh,
    scale,
    old: oldGray ? jpeg(grayCanvas(ds(oldGray), dw, dh), quality) : null,
    new: jpeg(grayCanvas(ds(newGray), dw, dh), quality),
    mask: png(maskCanvas(codes, dw, dh, grow)),
  };
}

function cropCanvas(gray, w, h, box, maxW, boxColour) {
  const sx = Math.max(0, box.x);
  const sy = Math.max(0, box.y);
  const sw = Math.min(w - sx, box.w);
  const sh = Math.min(h - sy, box.h);
  if (sw <= 0 || sh <= 0) return null;
  const sub = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) {
    const src = (sy + y) * w + sx;
    sub.set(gray.subarray(src, src + sw), y * sw);
  }
  const full = grayCanvas(sub, sw, sh);
  const scale = Math.min(1, maxW / sw);
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));
  let canvas = full;
  if (scale < 1) {
    canvas = createCanvas(dw, dh);
    const c = canvas.getContext("2d");
    c.fillStyle = "#fff";
    c.fillRect(0, 0, dw, dh);
    c.drawImage(full, 0, 0, dw, dh);
  }
  if (boxColour && box.mark) {
    const ctx = canvas.getContext("2d");
    ctx.strokeStyle = boxColour;
    ctx.lineWidth = Math.max(1.5, 2 * scale);
    ctx.strokeRect(
      (box.mark.x - sx) * scale,
      (box.mark.y - sy) * scale,
      box.mark.w * scale,
      box.mark.h * scale,
    );
  }
  return canvas;
}

/**
 * before/after crops around one change region.
 *
 * A changed digit is a few pixels across; cropped tight it tells the reviewer
 * nothing. Every crop is widened to at least `minMm` of sheet and kept to a
 * sane aspect, so the change is always shown with the drawing around it.
 */
export function regionCrops({
  oldGray,
  newGray,
  w,
  h,
  region,
  dpi = 200,
  minMm = 24,
  maxW = 560,
  quality = 78,
}) {
  const minPx = Math.round((minMm / 25.4) * dpi);
  const pad = Math.max(
    Math.round(dpi * 0.06),
    Math.round(0.3 * Math.max(region.w, region.h)),
  );
  let bw = Math.max(region.w + pad * 2, minPx);
  let bh = Math.max(region.h + pad * 2, Math.round(minPx * 0.55));
  bh = Math.max(bh, Math.round(bw / 6)); // a one-line note gets its neighbours
  bw = Math.max(bw, Math.round(bh / 3));
  const cx = region.x + region.w / 2;
  const cy = region.y + region.h / 2;
  const box = {
    x: Math.round(Math.max(0, Math.min(w - Math.min(bw, w), cx - bw / 2))),
    y: Math.round(Math.max(0, Math.min(h - Math.min(bh, h), cy - bh / 2))),
    w: Math.round(Math.min(bw, w)),
    h: Math.round(Math.min(bh, h)),
    mark: { x: region.x, y: region.y, w: region.w, h: region.h },
  };
  const before = oldGray
    ? cropCanvas(oldGray, w, h, box, maxW, "#dc2626")
    : null;
  const after = cropCanvas(newGray, w, h, box, maxW, "#16a34a");
  const ref = before || after;
  return {
    before: before ? jpeg(before, quality) : null,
    after: after ? jpeg(after, quality) : null,
    width: ref ? ref.width : 0,
    // a long thin crop is unreadable in two columns of a sidebar
    wide: ref ? ref.width / ref.height > 2.2 : false,
  };
}
