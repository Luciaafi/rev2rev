/**
 * Text-level comparison.
 *
 * The raster diff says *where* a sheet changed; this says *what*. Text runs are
 * merged back into lines (a note, a dimension string, a title-block field),
 * lines are matched across revisions by content and position, and what is left
 * over is paired up into edits — so a reviewer gets "1200 -> 1250" and "note 3
 * deleted" rather than a pile of pixels.
 */

/** Characters CAD exports use interchangeably, folded before comparing. */
function fold(s) {
  return s
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/[Ø⌀Φф]/g, "Ø") // diameter glyph variants
    .replace(/ /g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalise(s) {
  return fold(s).toUpperCase();
}

/** Merge raw text runs into lines, keeping rotated text on its own baseline. */
export function buildLines(items) {
  const groups = new Map();
  for (const it of items) {
    const key = Math.round(it.angle / 0.02);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  }
  const lines = [];
  for (const [, group] of groups) {
    const ux = group[0].ux;
    const uy = group[0].uy;
    for (const it of group) {
      it._along = ux * it.ox + uy * it.oy;
      it._perp = -uy * it.ox + ux * it.oy;
      it._len = Math.hypot(it.w, it.h) * 0; // filled below
    }
    group.sort((a, b) => a._perp - b._perp);
    let band = [];
    const flush = () => {
      if (!band.length) return;
      band.sort((a, b) => a._along - b._along);
      let run = [];
      const emit = () => {
        if (!run.length) return;
        lines.push(makeLine(run));
        run = [];
      };
      for (const it of band) {
        if (run.length) {
          const prev = run[run.length - 1];
          const advance = prev.size > 0 ? prev.size : 10;
          const prevEnd = prev._along + runWidth(prev);
          const gap = it._along - prevEnd;
          if (gap > 1.3 * advance) emit();
        }
        run.push(it);
      }
      emit();
      band = [];
    };
    let ref = null;
    for (const it of group) {
      const h = it.size || 10;
      if (ref === null || Math.abs(it._perp - ref) <= 0.45 * h) {
        band.push(it);
        ref = ref === null ? it._perp : (ref * (band.length - 1) + it._perp) / band.length;
      } else {
        flush();
        band = [it];
        ref = it._perp;
      }
    }
    flush();
  }
  return lines;
}

function runWidth(it) {
  // width along the baseline direction
  return Math.abs(it.ux) >= Math.abs(it.uy) ? it.w : it.h;
}

function makeLine(run) {
  let text = "";
  for (let i = 0; i < run.length; i++) {
    const it = run[i];
    if (i > 0) {
      const prev = run[i - 1];
      const gap = it._along - (prev._along + runWidth(prev));
      const space = (prev.size || 10) * 0.22;
      if (gap > space && !/\s$/.test(text) && !/^\s/.test(it.str)) text += " ";
    }
    text += it.str;
  }
  const x = Math.min(...run.map((r) => r.x));
  const y = Math.min(...run.map((r) => r.y));
  const x1 = Math.max(...run.map((r) => r.x + r.w));
  const y1 = Math.max(...run.map((r) => r.y + r.h));
  return {
    text: text.replace(/\s+/g, " ").trim(),
    norm: normalise(text),
    x,
    y,
    w: x1 - x,
    h: y1 - y,
    cx: (x + x1) / 2,
    cy: (y + y1) / 2,
    angle: run[0].angle,
    size: run[0].size || y1 - y,
    rotated: Math.abs(run[0].angle) > 0.08,
  };
}

// --- classification ---------------------------------------------------------

const PURE_MEASURE =
  /^(?:(?:\d+\s*[x×]\s*)?(?:[ØR]|THK|SQ|M|No\.?|#)?\s*)?[-+]?\d+(?:[.,]\d+)?(?:\s*(?:MM|CM|M|IN|KG|T|%|°|DEG|"|'))?$/i;
const TOLERANCE = /[±]|\+\s*\d+(?:[.,]\d+)?\s*\/\s*-/;
const FEET_INCHES = /\d+\s*['′]\s*-?\s*\d+(?:\s+\d+\/\d+)?\s*["″]?/;
const RATIO = /^\d+\s*:\s*\d+$/;
const DIM_GLYPH = /[Ø⌀±°∅]/;

const DATE =
  /^\s*(?:\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}\s+[A-Z]{3,9}\.?\s+\d{2,4})\s*$/i;

export function looksLikeDate(s) {
  return DATE.test(fold(s));
}

export function looksDimensional(s) {
  const t = fold(s);
  if (!/\d/.test(t)) return false;
  if (looksLikeDate(t)) return false; // "28.11.26" is a revision date, not a size
  if (PURE_MEASURE.test(t) || RATIO.test(t)) return true;
  if (TOLERANCE.test(t) || FEET_INCHES.test(t)) return true;
  if (DIM_GLYPH.test(t) && /\d/.test(t)) return true;
  if (/^\d+\s*[x×]\s*\d+/i.test(t)) return true;
  // short, mostly numeric strings: "1200", "R50", "12.5 TYP"
  const letters = (t.match(/[A-Za-z]/g) || []).length;
  const digits = (t.match(/\d/g) || []).length;
  return t.length <= 16 && digits >= 1 && letters <= Math.max(3, digits);
}

export function isNoteLike(s) {
  const words = fold(s).split(" ").filter(Boolean);
  const alpha = words.filter((w) => /[A-Za-z]{2,}/.test(w)).length;
  return words.length >= 4 && alpha >= 3;
}

/** All numbers in a string, as floats. "1,200" is a thousands separator. */
export function numbersIn(s) {
  const out = [];
  const re = /[-+]?\d{1,3}(?:,\d{3})+(?:\.\d+)?|[-+]?\d+(?:[.,]\d+)?/g;
  let m;
  while ((m = re.exec(fold(s)))) {
    const raw = m[0];
    const norm = /,\d{3}(?:\D|$)/.test(raw) ? raw.replace(/,/g, "") : raw.replace(",", ".");
    const v = parseFloat(norm);
    if (!isNaN(v)) out.push(v);
  }
  return out;
}

const LIST_PREFIX = /^\s*(\d+[.)]|\(\d+\)|[a-z][.)])\s*/i;

export function stripListPrefix(s) {
  return fold(s).replace(LIST_PREFIX, "");
}

// --- word-level diff --------------------------------------------------------

export function wordDiff(a, b) {
  const A = fold(a).split(" ").filter(Boolean);
  const B = fold(b).split(" ").filter(Boolean);
  const n = A.length;
  const m = B.length;
  const dp = new Uint16Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * (m + 1) + j] =
        A[i].toUpperCase() === B[j].toUpperCase()
          ? dp[(i + 1) * (m + 1) + j + 1] + 1
          : Math.max(dp[(i + 1) * (m + 1) + j], dp[i * (m + 1) + j + 1]);
    }
  }
  const out = [];
  const push = (type, text) => {
    const last = out[out.length - 1];
    if (last && last.type === type) last.text += " " + text;
    else out.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (A[i].toUpperCase() === B[j].toUpperCase()) {
      push("same", A[i]);
      i++;
      j++;
    } else if (dp[(i + 1) * (m + 1) + j] >= dp[i * (m + 1) + j + 1]) {
      push("del", A[i++]);
    } else {
      push("ins", B[j++]);
    }
  }
  while (i < n) push("del", A[i++]);
  while (j < m) push("ins", B[j++]);
  return out;
}

export function similarity(a, b) {
  const A = fold(a).toUpperCase().split(" ").filter(Boolean);
  const B = fold(b).toUpperCase().split(" ").filter(Boolean);
  if (!A.length && !B.length) return 1;
  if (!A.length || !B.length) return 0;
  const counts = new Map();
  for (const w of A) counts.set(w, (counts.get(w) || 0) + 1);
  let common = 0;
  for (const w of B) {
    const c = counts.get(w) || 0;
    if (c > 0) {
      common++;
      counts.set(w, c - 1);
    }
  }
  return (2 * common) / (A.length + B.length);
}

// --- matching ---------------------------------------------------------------

function greedyPairs(as, bs, dist, limit = Infinity) {
  const pairs = [];
  if (as.length * bs.length > 2500) {
    // very large bucket of identical strings: match in positional order
    const n = Math.min(as.length, bs.length);
    for (let i = 0; i < n; i++) pairs.push([as[i], bs[i], dist(as[i], bs[i])]);
    return pairs;
  }
  const cands = [];
  for (const a of as) for (const b of bs) cands.push([a, b, dist(a, b)]);
  cands.sort((p, q) => p[2] - q[2]);
  const usedA = new Set();
  const usedB = new Set();
  for (const [a, b, d] of cands) {
    if (d > limit) break;
    if (usedA.has(a) || usedB.has(b)) continue;
    usedA.add(a);
    usedB.add(b);
    pairs.push([a, b, d]);
  }
  return pairs;
}

/**
 * Match old lines to new lines across a transform.
 * Returns { unchanged, moved, removed, added, changed, valueChanges }.
 */
export function matchLines(oldLines, newLines, transform, opts = {}) {
  const t = transform || { s: 1, tx: 0, ty: 0 };
  const diag = opts.diag || 2000;
  const mapped = oldLines.map((l) => ({
    line: l,
    cx: t.s * l.cx + t.tx,
    cy: t.s * l.cy + t.ty,
    size: t.s * l.size,
  }));
  const news = newLines.map((l) => ({ line: l, cx: l.cx, cy: l.cy, size: l.size }));

  const bucket = (arr) => {
    const m = new Map();
    for (const o of arr) {
      if (!m.has(o.line.norm)) m.set(o.line.norm, []);
      m.get(o.line.norm).push(o);
    }
    return m;
  };
  const oldB = bucket(mapped);
  const newB = bucket(news);

  const unchanged = [];
  const moved = [];
  const usedOld = new Set();
  const usedNew = new Set();
  const dist = (a, b) => Math.hypot(a.cx - b.cx, a.cy - b.cy);

  for (const [norm, as] of oldB) {
    const bs = newB.get(norm);
    if (!bs) continue;
    for (const [a, b, d] of greedyPairs(as, bs, dist)) {
      usedOld.add(a);
      usedNew.add(b);
      const tol = Math.max(opts.moveTol ?? 4, 0.7 * Math.max(a.size, b.size));
      (d <= tol ? unchanged : moved).push({ old: a.line, new: b.line, distance: d });
    }
  }

  const leftOld = mapped.filter((o) => !usedOld.has(o));
  const leftNew = news.filter((o) => !usedNew.has(o));

  // pair the leftovers into edits
  const changed = [];
  const usedL = new Set();
  const usedR = new Set();
  const cands = [];
  for (const a of leftOld) {
    for (const b of leftNew) {
      const sim = similarity(a.line.text, b.line.text);
      const d = dist(a, b);
      const near = d <= Math.max(60, 4 * Math.max(a.size, b.size));
      const sameCell = d <= Math.max(30, 2 * Math.max(a.size, b.size));
      const bothDim = looksDimensional(a.line.text) && looksDimensional(b.line.text);
      const bothDate = looksLikeDate(a.line.text) && looksLikeDate(b.line.text);
      // one title-block cell whose whole contents were replaced: "A" -> "B"
      const bothShort = a.line.text.length <= 4 && b.line.text.length <= 4;
      const sameStripped =
        stripListPrefix(a.line.text).toUpperCase() === stripListPrefix(b.line.text).toUpperCase();
      let accept = false;
      if (sim >= 0.85) accept = true;
      else if (sim >= 0.4 && d <= 0.3 * diag) accept = true;
      else if (sameStripped) accept = true;
      else if (bothDim && near) accept = true;
      else if ((bothDate || bothShort) && sameCell) accept = true;
      if (!accept) continue;
      cands.push([a, b, sim - (0.35 * d) / Math.max(1, 0.25 * diag), sim, d]);
    }
  }
  cands.sort((p, q) => q[2] - p[2]);
  for (const [a, b, , sim, d] of cands) {
    if (usedL.has(a) || usedR.has(b)) continue;
    usedL.add(a);
    usedR.add(b);
    const inline = wordDiff(a.line.text, b.line.text);
    const oldNums = numbersIn(a.line.text);
    const newNums = numbersIn(b.line.text);
    const numbersChanged =
      oldNums.length !== newNums.length || oldNums.some((v, i) => v !== newNums[i]);
    const renumberOnly =
      stripListPrefix(a.line.text).toUpperCase() === stripListPrefix(b.line.text).toUpperCase() &&
      a.line.text.toUpperCase() !== b.line.text.toUpperCase();
    changed.push({
      old: a.line,
      new: b.line,
      similarity: sim,
      distance: d,
      inline,
      numbersChanged,
      renumberOnly,
      kind: renumberOnly
        ? "renumbered"
        : looksDimensional(a.line.text) || looksDimensional(b.line.text)
          ? "dimension"
          : isNoteLike(a.line.text) || isNoteLike(b.line.text)
            ? "note"
            : "text",
    });
  }

  const removed = leftOld.filter((o) => !usedL.has(o)).map((o) => o.line);
  const added = leftNew.filter((o) => !usedR.has(o)).map((o) => o.line);

  const valueChanges = changed
    .filter((c) => c.numbersChanged)
    .map((c) => ({
      from: c.old.text,
      to: c.new.text,
      fromNumbers: numbersIn(c.old.text),
      toNumbers: numbersIn(c.new.text),
      at: { x: c.new.x, y: c.new.y, w: c.new.w, h: c.new.h },
    }));

  return { unchanged, moved, removed, added, changed, valueChanges };
}

/** Jaccard over line text, used to pair sheets between the two documents. */
export function sheetSimilarity(aLines, bLines) {
  const A = new Set(aLines.map((l) => l.norm).filter((s) => s.length > 2));
  const B = new Set(bLines.map((l) => l.norm).filter((s) => s.length > 2));
  if (!A.size && !B.size) return 0;
  let inter = 0;
  for (const s of A) if (B.has(s)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Best guess at the sheet's drawing number, for labelling the report. */
export function guessSheetId(lines, pageW, pageH) {
  const inTitleBlock = lines.filter((l) => l.cx > pageW * 0.5 && l.cy > pageH * 0.7);
  const pool = inTitleBlock.length ? inTitleBlock : lines;
  const pat = /^[A-Z]{1,4}[-\s]?\d{2,5}(?:[-\s]\d{1,4})*(?:[-\s][A-Z]{1,3})?$/;
  const hits = pool
    .filter((l) => pat.test(l.norm) && /\d/.test(l.norm))
    .sort((a, b) => b.size - a.size || b.norm.length - a.norm.length);
  return hits.length ? hits[0].text.trim() : null;
}

/**
 * Rough extent of the revision history table, so its (always-changing) rows
 * can be labelled as such instead of being reported as mystery edits.
 * Anchored on a cell that reads just "REV" / "REVISIONS".
 */
export function revisionZones(lines) {
  const zones = [];
  for (const l of lines) {
    if (!/^REV(ISION)?S?\.?$/.test(l.norm)) continue;
    const s = Math.max(6, l.size);
    zones.push({ x: l.x - 3 * s, y: l.y - 3 * s, w: Math.max(l.w, 4 * s) + 60 * s, h: l.h + 18 * s });
  }
  return zones;
}

/** Best guess at the revision marker, e.g. "C" or "P02". */
export function guessRevision(lines, pageW, pageH) {
  const tb = lines.filter((l) => l.cx > pageW * 0.45 && l.cy > pageH * 0.7);
  for (const l of tb) {
    const m = l.norm.match(/\bREV(?:ISION)?\.?\s*[:\-]?\s*([A-Z]?\d{0,2}[A-Z]?)\b/);
    if (m && m[1]) return m[1];
  }
  // a lone letter/number cell right of a "REV" label
  const revLabel = tb.find((l) => /^REV(ISION)?\.?$/.test(l.norm));
  if (revLabel) {
    const near = tb
      .filter((l) => l !== revLabel && Math.abs(l.cy - revLabel.cy) < revLabel.size && l.cx > revLabel.cx)
      .sort((a, b) => a.cx - b.cx)[0];
    if (near && /^[A-Z]?\d{0,2}[A-Z]?$/.test(near.norm) && near.norm.length <= 3) return near.text.trim();
  }
  return null;
}
