/**
 * Raster comparison: morphological diff and change clustering.
 *
 * The point of the morphology is that a drawing re-plotted from the same CAD
 * model is never pixel-identical: line weights shift by a fraction of a pixel,
 * anti-aliasing moves, the whole sheet may sit a pixel or two off. A plain
 * XOR (what diff-pdf does) turns all of that into "changes". Here a pixel only
 * counts as added if there is no ink within `tol` pixels of it in the other
 * revision, which keeps hairline noise out and leaves real edits.
 */

/** Binary dilation by a (2r+1) square, separable, O(1) per pixel. */
export function dilate(mask, w, h, r) {
  if (r <= 0) return mask;
  const tmp = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let count = 0;
    const first = Math.min(r, w - 1);
    for (let x = 0; x <= first; x++) count += mask[row + x];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = count > 0 ? 1 : 0;
      const add = x + r + 1;
      const sub = x - r;
      if (add < w) count += mask[row + add];
      if (sub >= 0) count -= mask[row + sub];
    }
  }
  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let count = 0;
    const first = Math.min(r, h - 1);
    for (let y = 0; y <= first; y++) count += tmp[y * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = count > 0 ? 1 : 0;
      const add = y + r + 1;
      const sub = y - r;
      if (add < h) count += tmp[add * w + x];
      if (sub >= 0) count -= tmp[sub * w + x];
    }
  }
  return out;
}

/**
 * Change map between two ink masks of the same size.
 * Returns Uint8Array: 0 = same, 1 = added (new only), 2 = removed (old only).
 */
export function changeMap(oldInk, newInk, w, h, tol) {
  const oldFat = dilate(oldInk, w, h, tol);
  const newFat = dilate(newInk, w, h, tol);
  const map = new Uint8Array(w * h);
  let added = 0;
  let removed = 0;
  for (let i = 0; i < map.length; i++) {
    if (newInk[i] && !oldFat[i]) {
      map[i] = 1;
      added++;
    } else if (oldInk[i] && !newFat[i]) {
      map[i] = 2;
      removed++;
    }
  }
  return { map, added, removed };
}

/**
 * Group changed pixels into regions.
 *
 * Clustering runs on a coarse grid (one cell per `cell` pixels) so that a
 * dimension string and its leader line become one change rather than thirty,
 * and so the labelling stays cheap on a 150 dpi A0 sheet. Bounding boxes and
 * pixel counts are then measured back at full resolution.
 */
export function clusterChanges(
  map,
  w,
  h,
  { cell = 4, gapCells = 3, minArea = 12, maxRegions = 400, splitLarge = true } = {},
) {
  const cw = Math.ceil(w / cell);
  const ch = Math.ceil(h / cell);
  const coarse = new Uint8Array(cw * ch);
  for (let y = 0; y < h; y++) {
    const cy = (y / cell) | 0;
    const row = y * w;
    const crow = cy * cw;
    for (let x = 0; x < w; x++) {
      if (map[row + x]) coarse[crow + ((x / cell) | 0)] = 1;
    }
  }
  const grouped = dilate(coarse, cw, ch, gapCells);

  const labels = new Int32Array(cw * ch).fill(-1);
  const stack = new Int32Array(cw * ch);
  const comps = [];
  for (let i = 0; i < grouped.length; i++) {
    if (!grouped[i] || labels[i] !== -1) continue;
    const id = comps.length;
    const cells = [];
    let sp = 0;
    stack[sp++] = i;
    labels[i] = id;
    while (sp > 0) {
      const p = stack[--sp];
      if (coarse[p]) cells.push(p);
      const px = p % cw;
      const py = (p / cw) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = px + dx;
          const ny = py + dy;
          if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue;
          const q = ny * cw + nx;
          if (grouped[q] && labels[q] === -1) {
            labels[q] = id;
            stack[sp++] = q;
          }
        }
      }
    }
    if (cells.length) comps.push(cells);
  }

  const regions = [];
  for (const cells of comps) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    let addedPx = 0;
    let removedPx = 0;
    for (const c of cells) {
      const bx = (c % cw) * cell;
      const by = ((c / cw) | 0) * cell;
      const xe = Math.min(bx + cell, w);
      const ye = Math.min(by + cell, h);
      for (let y = by; y < ye; y++) {
        const row = y * w;
        for (let x = bx; x < xe; x++) {
          const v = map[row + x];
          if (!v) continue;
          if (v === 1) addedPx++;
          else removedPx++;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    const area = addedPx + removedPx;
    if (area < minArea) continue;
    regions.push({
      x: x0,
      y: y0,
      w: x1 - x0 + 1,
      h: y1 - y0 + 1,
      addedPx,
      removedPx,
      area,
    });
  }

  // One long edit — a plate edge that moved, a revised grid line — can bridge
  // several unrelated changes into a single box covering half the sheet. Where
  // that happens, re-cluster just that box with a tighter gap so the reviewer
  // gets the individual edits back.
  let out = regions;
  if (splitLarge && gapCells > 1) {
    const pageDiag = Math.hypot(w, h);
    const tight = Math.max(1, Math.round(gapCells / 3));
    const split = [];
    for (const r of regions) {
      if (Math.hypot(r.w, r.h) < 0.18 * pageDiag) {
        split.push(r);
        continue;
      }
      const sub = cropMap(map, w, h, r);
      const inner = clusterChanges(sub.map, sub.w, sub.h, {
        cell,
        gapCells: tight,
        minArea,
        maxRegions,
        splitLarge: false,
      }).regions;
      if (inner.length < 2 || inner.length > 12) {
        split.push(r);
        continue;
      }
      for (const p of inner) split.push({ ...p, x: p.x + sub.x, y: p.y + sub.y, split: true });
    }
    out = split;
  }

  out.sort((a, b) => b.area - a.area);
  const dropped = Math.max(0, out.length - maxRegions);
  return { regions: out.slice(0, maxRegions), dropped };
}

function cropMap(map, w, h, box) {
  const x = Math.max(0, box.x);
  const y = Math.max(0, box.y);
  const cw = Math.min(w - x, box.w);
  const chh = Math.min(h - y, box.h);
  const sub = new Uint8Array(cw * chh);
  for (let yy = 0; yy < chh; yy++) {
    const src = (y + yy) * w + x;
    sub.set(map.subarray(src, src + cw), yy * cw);
  }
  return { map: sub, w: cw, h: chh, x, y };
}

/** Reading order: banded top-to-bottom, then left-to-right. */
export function readingOrder(regions, h) {
  const band = Math.max(1, h / 16);
  return [...regions].sort((a, b) => {
    const ba = Math.floor(a.y / band);
    const bb = Math.floor(b.y / band);
    return ba !== bb ? ba - bb : a.x - b.x;
  });
}

/** Bilinear resample of `gray` through old -> new similarity transform. */
export function warpGray(gray, sw, sh, dw, dh, { s, tx, ty }) {
  const out = new Uint8Array(dw * dh).fill(255);
  const inv = 1 / s;
  for (let y = 0; y < dh; y++) {
    const sy = (y - ty) * inv;
    if (sy < -1 || sy > sh) continue;
    const y0 = Math.floor(sy);
    const fy = sy - y0;
    const row = y * dw;
    for (let x = 0; x < dw; x++) {
      const sx = (x - tx) * inv;
      if (sx < -1 || sx > sw) continue;
      const x0 = Math.floor(sx);
      const fx = sx - x0;
      const x1 = x0 + 1;
      const y1 = y0 + 1;
      const okx0 = x0 >= 0 && x0 < sw;
      const okx1 = x1 >= 0 && x1 < sw;
      const oky0 = y0 >= 0 && y0 < sh;
      const oky1 = y1 >= 0 && y1 < sh;
      const p00 = okx0 && oky0 ? gray[y0 * sw + x0] : 255;
      const p10 = okx1 && oky0 ? gray[y0 * sw + x1] : 255;
      const p01 = okx0 && oky1 ? gray[y1 * sw + x0] : 255;
      const p11 = okx1 && oky1 ? gray[y1 * sw + x1] : 255;
      const top = p00 + (p10 - p00) * fx;
      const bot = p01 + (p11 - p01) * fx;
      out[row + x] = (top + (bot - top) * fy + 0.5) | 0;
    }
  }
  return out;
}

/** Nearest-neighbour "any ink wins" downsample of a mask to a smaller grid. */
export function downsampleMax(src, w, h, dw, dh) {
  const out = new Uint8Array(dw * dh);
  const fx = w / dw;
  const fy = h / dh;
  for (let y = 0; y < dh; y++) {
    const y0 = (y * fy) | 0;
    const y1 = Math.max(y0 + 1, ((y + 1) * fy) | 0);
    for (let x = 0; x < dw; x++) {
      const x0 = (x * fx) | 0;
      const x1 = Math.max(x0 + 1, ((x + 1) * fx) | 0);
      let v = 0;
      for (let yy = y0; yy < y1 && yy < h; yy++) {
        const row = yy * w;
        for (let xx = x0; xx < x1 && xx < w; xx++) {
          const s = src[row + xx];
          if (s > v) v = s;
        }
      }
      out[y * dw + x] = v;
    }
  }
  return out;
}

/** Box-average downsample of a grey image. */
export function downsampleGray(src, w, h, dw, dh) {
  const out = new Uint8Array(dw * dh);
  const fx = w / dw;
  const fy = h / dh;
  for (let y = 0; y < dh; y++) {
    const y0 = (y * fy) | 0;
    const y1 = Math.max(y0 + 1, ((y + 1) * fy) | 0);
    for (let x = 0; x < dw; x++) {
      const x0 = (x * fx) | 0;
      const x1 = Math.max(x0 + 1, ((x + 1) * fx) | 0);
      let sum = 0;
      let n = 0;
      for (let yy = y0; yy < y1 && yy < h; yy++) {
        const row = yy * w;
        for (let xx = x0; xx < x1 && xx < w; xx++) {
          sum += src[row + xx];
          n++;
        }
      }
      out[y * dw + x] = n ? (sum / n) | 0 : 255;
    }
  }
  return out;
}
