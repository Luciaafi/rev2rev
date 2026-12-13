/**
 * Registration between two revisions of the same sheet.
 *
 * Two revisions of a drawing are rarely plotted identically: the frame can sit
 * a few points off, the content can be scaled a fraction of a percent, the
 * sheet size can change outright. Without correcting for that, every line on
 * the sheet reads as a change. We estimate a similarity transform (uniform
 * scale + translation, no rotation — a rotated re-plot is a different sheet)
 * from matching text anchors, fall back to ink projection correlation when
 * there is too little text, and keep whichever candidate (including doing
 * nothing) actually makes the two sheets agree best.
 */

import { downsampleMax, dilate } from "./raster.js";

export const IDENTITY = { s: 1, tx: 0, ty: 0, method: "identity" };

export function apply(t, x, y) {
  return [t.s * x + t.tx, t.s * y + t.ty];
}

export function invert(t) {
  return { s: 1 / t.s, tx: -t.tx / t.s, ty: -t.ty / t.s, method: t.method };
}

/** Umeyama fit restricted to uniform scale + translation. */
function fitPairs(pairs) {
  const n = pairs.length;
  let mpx = 0;
  let mpy = 0;
  let mqx = 0;
  let mqy = 0;
  for (const [p, q] of pairs) {
    mpx += p[0];
    mpy += p[1];
    mqx += q[0];
    mqy += q[1];
  }
  mpx /= n;
  mpy /= n;
  mqx /= n;
  mqy /= n;
  let num = 0;
  let den = 0;
  for (const [p, q] of pairs) {
    const dpx = p[0] - mpx;
    const dpy = p[1] - mpy;
    num += dpx * (q[0] - mqx) + dpy * (q[1] - mqy);
    den += dpx * dpx + dpy * dpy;
  }
  const s = den > 1e-6 ? num / den : 1;
  return { s, tx: mqx - s * mpx, ty: mqy - s * mpy };
}

function residual(t, pairs) {
  let sum = 0;
  for (const [p, q] of pairs) {
    const [x, y] = apply(t, p[0], p[1]);
    sum += Math.hypot(x - q[0], y - q[1]);
  }
  return sum / pairs.length;
}

/**
 * Anchors: text runs whose string appears exactly once on each sheet. Title
 * blocks, drawing numbers, note text and most dimension strings qualify.
 */
export function textAnchors(oldText, newText) {
  const index = (items) => {
    const m = new Map();
    for (const it of items) {
      const k = it.norm;
      if (k.length < 2) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(it);
    }
    return m;
  };
  const a = index(oldText);
  const b = index(newText);
  const pairs = [];
  for (const [k, va] of a) {
    const vb = b.get(k);
    if (!vb || va.length !== 1 || vb.length !== 1) continue;
    pairs.push([
      [va[0].cx, va[0].cy],
      [vb[0].cx, vb[0].cy],
      k,
    ]);
  }
  return pairs;
}

export function fromText(oldText, newText, { tol = 3, minAnchors = 4 } = {}) {
  const pairs = textAnchors(oldText, newText);
  if (pairs.length < minAnchors) return null;

  // A sheet whose text is all in one place cannot pin down scale.
  const xs = pairs.map((p) => p[1][0]);
  const ys = pairs.map((p) => p[1][1]);
  const spread = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));

  // A scale estimated from two anchors a few pixels apart is mostly noise, so
  // samples must straddle a decent fraction of the sheet.
  const minBase = Math.max(20, spread * 0.25);

  let best = null;
  const iters = Math.min(1500, Math.max(200, pairs.length * pairs.length));
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let it = 0; it < iters; it++) {
    const i = (rnd() * pairs.length) | 0;
    let j = (rnd() * pairs.length) | 0;
    if (i === j) j = (j + 1) % pairs.length;
    const [p1, q1] = pairs[i];
    const [p2, q2] = pairs[j];
    const dp = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const dq = Math.hypot(q2[0] - q1[0], q2[1] - q1[1]);
    if (dp < minBase || dq < minBase) continue;
    const s = spread > 50 ? dq / dp : 1;
    if (s < 0.5 || s > 2) continue;
    const cand = { s, tx: q1[0] - s * p1[0], ty: q1[1] - s * p1[1] };
    const inliers = [];
    for (const pr of pairs) {
      const [x, y] = apply(cand, pr[0][0], pr[0][1]);
      if (Math.hypot(x - pr[1][0], y - pr[1][1]) <= tol) inliers.push(pr);
    }
    if (inliers.length < 2) continue;
    const res = residual(fitPairs(inliers), inliers);
    // more anchors wins; between equal counts, the tighter fit wins — without
    // this, the first candidate that happens to scoop up a moved anchor sticks
    if (!best || inliers.length > best.count || (inliers.length === best.count && res < best.res))
      best = { inliers, count: inliers.length, res };
  }
  if (!best || best.count < Math.max(3, pairs.length * 0.25)) return null;

  // Re-weight: refit, drop anchors that no longer agree, repeat. Converges on
  // the transform the bulk of the sheet actually follows.
  let fit = fitPairs(best.inliers);
  let inliers = best.inliers;
  for (let round = 0; round < 4; round++) {
    const errs = pairs.map((pr) => {
      const [x, y] = apply(fit, pr[0][0], pr[0][1]);
      return Math.hypot(x - pr[1][0], y - pr[1][1]);
    });
    const inlierErrs = inliers
      .map((pr) => errs[pairs.indexOf(pr)])
      .sort((a, b) => a - b);
    const med = inlierErrs[inlierErrs.length >> 1] || 0;
    const cut = Math.max(0.6, Math.min(tol, 3 * med));
    const next = pairs.filter((pr, i) => errs[i] <= cut);
    if (next.length < 3 || next.length === inliers.length) break;
    inliers = next;
    fit = fitPairs(next);
  }
  if (!isFinite(fit.s) || fit.s < 0.5 || fit.s > 2) return null;
  return {
    ...fit,
    method: "text",
    anchors: pairs.length,
    inliers: inliers.length,
    residual: residual(fit, inliers),
    movedAnchors: pairs.length - inliers.length,
  };
}

function profile(mask, w, h, axis) {
  const n = axis === "x" ? w : h;
  const out = new Float64Array(n);
  if (axis === "x") {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) if (mask[row + x]) out[x]++;
    }
  } else {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let c = 0;
      for (let x = 0; x < w; x++) if (mask[row + x]) c++;
      out[y] = c;
    }
  }
  return out;
}

function bestShift(a, b, maxShift) {
  const n = Math.min(a.length, b.length);
  const mean = (v) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += v[i];
    return s / n;
  };
  const ma = mean(a);
  const mb = mean(b);
  let best = 0;
  let bestScore = -Infinity;
  for (let sh = -maxShift; sh <= maxShift; sh++) {
    let num = 0;
    let da = 0;
    let db = 0;
    for (let i = 0; i < n; i++) {
      const j = i - sh;
      if (j < 0 || j >= n) continue;
      const x = a[j] - ma;
      const y = b[i] - mb;
      num += x * y;
      da += x * x;
      db += y * y;
    }
    const score = da > 0 && db > 0 ? num / Math.sqrt(da * db) : -Infinity;
    if (score > bestScore) {
      bestScore = score;
      best = sh;
    }
  }
  return { shift: best, score: bestScore };
}

/**
 * Scale and translation from the extent of the ink on each sheet.
 *
 * On a drawing with no usable text — a scan, or lettering exported as
 * outlines — there are no anchors to fit, and projection correlation can only
 * find a shift. But a drawing has a frame, and the frame's size is the scale:
 * matching the inked area of the two sheets recovers an A3-plotted-as-A4 or a
 * scan at a slightly different magnification. A percentile trims specks and
 * scanner edge marks before measuring.
 */
export function fromExtent(oldInk, newInk, ow, oh, nw, nh, { trim = 0.004 } = {}) {
  const span = (mask, w, h, axis) => {
    const n = axis === "x" ? w : h;
    const prof = profile(mask, w, h, axis);
    let total = 0;
    for (let i = 0; i < n; i++) total += prof[i];
    if (total < 50) return null;
    const cut = total * trim;
    let acc = 0;
    let lo = 0;
    let hi = n - 1;
    for (let i = 0; i < n; i++) {
      acc += prof[i];
      if (acc >= cut) {
        lo = i;
        break;
      }
    }
    acc = 0;
    for (let i = n - 1; i >= 0; i--) {
      acc += prof[i];
      if (acc >= cut) {
        hi = i;
        break;
      }
    }
    return hi > lo ? { lo, hi, size: hi - lo } : null;
  };
  const ox = span(oldInk, ow, oh, "x");
  const oy = span(oldInk, ow, oh, "y");
  const nx = span(newInk, nw, nh, "x");
  const ny = span(newInk, nw, nh, "y");
  if (!ox || !oy || !nx || !ny) return null;
  const sx = nx.size / ox.size;
  const sy = ny.size / oy.size;
  if (!isFinite(sx) || !isFinite(sy)) return null;
  if (Math.abs(sx - sy) > 0.02 * Math.max(sx, sy)) return null; // not a uniform re-plot
  if (sx < 0.3 || sx > 3) return null;
  const s = (sx + sy) / 2;
  const ocx = (ox.lo + ox.hi) / 2;
  const ocy = (oy.lo + oy.hi) / 2;
  const ncx = (nx.lo + nx.hi) / 2;
  const ncy = (ny.lo + ny.hi) / 2;
  return { s, tx: ncx - s * ocx, ty: ncy - s * ocy, method: "extent" };
}

/** Translation-only estimate from ink projection profiles. */
export function fromProjection(oldInk, newInk, w, h, { maxShiftFrac = 0.04, work = 900 } = {}) {
  const f = Math.max(1, Math.ceil(Math.max(w, h) / work));
  const dw = Math.max(2, Math.round(w / f));
  const dh = Math.max(2, Math.round(h / f));
  const a = downsampleMax(oldInk, w, h, dw, dh);
  const b = downsampleMax(newInk, w, h, dw, dh);
  const maxX = Math.max(2, Math.round(dw * maxShiftFrac));
  const maxY = Math.max(2, Math.round(dh * maxShiftFrac));
  const sx = bestShift(profile(a, dw, dh, "x"), profile(b, dw, dh, "x"), maxX);
  const sy = bestShift(profile(a, dw, dh, "y"), profile(b, dw, dh, "y"), maxY);
  if (sx.score < 0.3 || sy.score < 0.3) return null;
  return {
    s: 1,
    tx: sx.shift * f,
    ty: sy.shift * f,
    method: "projection",
    correlation: Math.min(sx.score, sy.score),
  };
}

/**
 * A deliberately blunt "is this the same picture?" score, 0..1.
 *
 * Both sheets are squashed onto a coarse grid shaped like the new page, so a
 * few pixels of misregistration stop mattering and gross layout dominates.
 * The precise XOR score is the right tool for ranking near-identical
 * candidates and the wrong one for deciding whether a sheet is turned the
 * wrong way round: at full resolution a 3 px offset already looks like a
 * different drawing.
 */
export function coarseMatch(aInk, aw, ah, bInk, bw, bh, grid = 160) {
  const gw = grid;
  const gh = Math.max(8, Math.round((grid * bh) / bw));
  // dilated by a cell: line art is thin, and without this a one-cell offset
  // drags the score of a correct match down near the score of a wrong one
  const a = dilate(downsampleMax(aInk, aw, ah, gw, gh), gw, gh, 1);
  const b = dilate(downsampleMax(bInk, bw, bh, gw, gh), gw, gh, 1);
  let both = 0;
  let either = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] || b[i]) either++;
    if (a[i] && b[i]) both++;
  }
  return either ? both / either : 1;
}

/**
 * Polish a transform that was estimated without text anchors.
 *
 * An extent or projection fit lands close but not exact, and the leftover
 * fraction of a percent shows up as phantom changes in the corners of the
 * sheet, furthest from where the fit was anchored. Coordinate descent on
 * scale and translation fixes that. Scoring looks only at a handful of
 * windows over inked areas rather than the whole page, which is what makes it
 * affordable to try two dozen candidates — and corners, where scale error is
 * largest, are exactly what those windows watch.
 */
function pickWindows(mask, w, h, cols = 4, rows = 3) {
  const size = Math.max(64, Math.round(Math.min(w, h) * 0.14));
  const out = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const fx = (c + 0.5) / cols;
      const fy = (r + 0.5) / rows;
      const x = Math.max(0, Math.min(w - size, Math.round(fx * w - size / 2)));
      const y = Math.max(0, Math.min(h - size, Math.round(fy * h - size / 2)));
      let ink = 0;
      for (let yy = y; yy < y + size && yy < h; yy += 2) {
        const row = yy * w;
        for (let xx = x; xx < x + size && xx < w; xx += 2) if (mask[row + xx]) ink++;
      }
      if (ink > size / 2) out.push({ x, y, size, ink });
    }
  }
  return out;
}

/**
 * Mean of the best-agreeing 60% of windows.
 *
 * Some windows cover parts of the drawing that genuinely changed. Scoring on
 * all of them pulls the fit towards hiding those edits, which is how an
 * earlier version of this made scanned sheets worse rather than better;
 * discarding the worst windows as outliers measures registration alone.
 */
function windowScore(t, oldInk, ow, oh, newInk, nw, windows) {
  const scores = [];
  const inv = 1 / t.s;
  for (const win of windows) {
    let diff = 0;
    let total = 0;
    for (let y = win.y; y < win.y + win.size; y++) {
      const sy = Math.round((y - t.ty) * inv);
      const inside = sy >= 0 && sy < oh;
      const srow = inside ? sy * ow : 0;
      const drow = y * nw;
      for (let x = win.x; x < win.x + win.size; x++) {
        const n = newInk[drow + x];
        let o = 0;
        if (inside) {
          const sx = Math.round((x - t.tx) * inv);
          if (sx >= 0 && sx < ow) o = oldInk[srow + sx];
        }
        if (o || n) total++;
        if (o !== n) diff++;
      }
    }
    if (total > 20) scores.push(diff / total);
  }
  if (!scores.length) return 1;
  scores.sort((a, b) => a - b);
  const keep = Math.max(1, Math.ceil(scores.length * 0.6));
  let sum = 0;
  for (let i = 0; i < keep; i++) sum += scores[i];
  return sum / keep;
}

export function refine(t, { oldInk, newInk, ow, oh, nw, nh }) {
  const windows = pickWindows(newInk, nw, nh);
  if (windows.length < 2) return t;
  let best = { ...t };
  let bs = windowScore(best, oldInk, ow, oh, newInk, nw, windows);
  for (const step of [1, 0.4]) {
    for (const key of ["s", "tx", "ty"]) {
      const deltas =
        key === "s"
          ? [-0.0016, -0.0008, 0.0008, 0.0016].map((v) => v * step)
          : [-2, -1, 1, 2].map((v) => v * step);
      let improved = true;
      let guard = 0;
      while (improved && guard++ < 4) {
        improved = false;
        for (const d of deltas) {
          const cand = { ...best, [key]: best[key] + d };
          if (key === "s" && (cand.s < 0.3 || cand.s > 3)) continue;
          const sc = windowScore(cand, oldInk, ow, oh, newInk, nw, windows);
          if (sc < bs - 1e-6) {
            best = cand;
            bs = sc;
            improved = true;
          }
        }
      }
    }
  }
  return { ...best, method: t.method, refined: true };
}

/** Shift (and pad) a grey image by whole pixels — lossless, no resampling. */
export function shiftGray(gray, sw, sh, dw, dh, dx, dy) {
  const out = new Uint8Array(dw * dh).fill(255);
  for (let y = 0; y < dh; y++) {
    const sy = y - dy;
    if (sy < 0 || sy >= sh) continue;
    const srow = sy * sw;
    const drow = y * dw;
    const x0 = Math.max(0, dx);
    const x1 = Math.min(dw, sw + dx);
    for (let x = x0; x < x1; x++) out[drow + x] = gray[srow + x - dx];
  }
  return out;
}

/** Is this transform close enough to a whole-pixel shift to avoid resampling? */
export function isIntegerShift(t) {
  return Math.abs(t.s - 1) < 0.0005;
}

/**
 * Score candidate transforms and return the best.
 *
 * Scoring is a plain XOR of the two ink masks at full resolution. Earlier this
 * ran on a down-sampled mask to save time, which was worse than useless: the
 * max-filter used to shrink the mask fattens every line until a two-pixel
 * misregistration disappears, so a translation-only fit scored the same as the
 * correct one and sheets came back covered in phantom changes. The full-res
 * pass costs one sweep per candidate and no morphology, which is cheap.
 *
 * Identity is always among the candidates, and wins ties, so alignment can
 * never make a comparison worse or warp a sheet that did not move.
 */
export function chooseAlignment({ oldInk, newInk, ow, oh, nw, nh, candidates }) {
  const rank = { identity: 0, text: 1, projection: 2 };
  let totalInk = 0;
  for (let i = 0; i < newInk.length; i++) if (newInk[i]) totalInk++;

  const scored = [];
  for (const t of candidates) {
    if (!t) continue;
    const inv = 1 / t.s;
    let diff = 0;
    let oldSeen = 0;
    for (let y = 0; y < nh; y++) {
      const sy = Math.round((y - t.ty) * inv);
      const drow = y * nw;
      const inside = sy >= 0 && sy < oh;
      const srow = inside ? sy * ow : 0;
      for (let x = 0; x < nw; x++) {
        const n = newInk[drow + x];
        let o = 0;
        if (inside) {
          const sx = Math.round((x - t.tx) * inv);
          if (sx >= 0 && sx < ow) o = oldInk[srow + sx];
        }
        if (o) oldSeen++;
        if (o !== n) diff++;
      }
    }
    const denom = Math.max(1, totalInk + oldSeen);
    scored.push({ t, score: diff / denom });
  }
  scored.sort((a, b) => {
    // near-ties go to the more conservative method
    if (Math.abs(a.score - b.score) > 0.02 * Math.max(a.score, b.score)) return a.score - b.score;
    return (rank[a.t.method] ?? 9) - (rank[b.t.method] ?? 9);
  });
  return scored[0] || null;
}
