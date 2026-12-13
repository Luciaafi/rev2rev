/**
 * Deciding which sheet in the old file corresponds to which in the new one.
 *
 * Index order is the common case but it is wrong exactly when it matters most:
 * a sheet inserted at revision B shifts everything after it, and comparing
 * sheet 3 against sheet 4 produces a page of nonsense. Drawing numbers and
 * text overlap settle it.
 */

import { sheetSimilarity } from "./text.js";

export function parsePageSpec(spec, oldCount, newCount) {
  if (!spec) return null;
  const pairs = [];
  for (const part of String(spec).split(",")) {
    const chunk = part.trim();
    if (!chunk) continue;
    if (chunk.includes(":")) {
      const [a, b] = chunk.split(":").map((v) => parseInt(v, 10));
      if (!a || !b) throw new Error(`bad --pages entry: ${chunk}`);
      pairs.push([a, b]);
    } else if (chunk.includes("-")) {
      const [a, b] = chunk.split("-").map((v) => parseInt(v, 10));
      if (!a || !b || b < a) throw new Error(`bad --pages range: ${chunk}`);
      for (let i = a; i <= b; i++) pairs.push([i, i]);
    } else {
      const n = parseInt(chunk, 10);
      if (!n) throw new Error(`bad --pages entry: ${chunk}`);
      pairs.push([n, n]);
    }
  }
  for (const [a, b] of pairs) {
    if (a > oldCount) throw new Error(`--pages: old file has no page ${a}`);
    if (b > newCount) throw new Error(`--pages: new file has no page ${b}`);
  }
  return pairs.map(([a, b]) => ({ oldIndex: a, newIndex: b, how: "manual" }));
}

/**
 * @param {Array} oldPages  [{index, lines, sheetId}]
 * @param {Array} newPages  same shape
 * @param {"auto"|"index"|"text"} mode
 */
export function pairPages(oldPages, newPages, mode = "auto") {
  if (mode === "index") {
    const out = [];
    const n = Math.max(oldPages.length, newPages.length);
    for (let i = 0; i < n; i++) {
      out.push({
        oldIndex: i < oldPages.length ? oldPages[i].index : null,
        newIndex: i < newPages.length ? newPages[i].index : null,
        how: "index",
      });
    }
    return out;
  }

  const scores = [];
  for (const o of oldPages) {
    for (const n of newPages) {
      let s = sheetSimilarity(o.lines, n.lines);
      if (mode !== "text") s += 0.1 * Math.exp(-Math.abs(o.index - n.index));
      if (o.sheetId && n.sheetId && o.sheetId.toUpperCase() === n.sheetId.toUpperCase()) s += 0.5;
      scores.push({ o, n, s });
    }
  }
  scores.sort((a, b) => b.s - a.s);

  const usedO = new Set();
  const usedN = new Set();
  const matched = [];
  for (const { o, n, s } of scores) {
    if (usedO.has(o.index) || usedN.has(n.index)) continue;
    if (s < 0.25) continue;
    usedO.add(o.index);
    usedN.add(n.index);
    matched.push({
      oldIndex: o.index,
      newIndex: n.index,
      how: o.sheetId && n.sheetId && o.sheetId === n.sheetId ? "drawing number" : "content",
      score: Math.min(1, s),
    });
  }

  // Sheets with no text to compare — a scan, or a drawing whose lettering is
  // drawn as outlines — leave nothing for the matcher to work with. Where both
  // sides have leftovers that are blank in that sense, fall back to their
  // order on the assumption the sheets still line up; sheets that do carry
  // text and still found no partner really were added or dropped.
  const leftO = oldPages.filter((o) => !usedO.has(o.index));
  const leftN = newPages.filter((n) => !usedN.has(n.index));
  const blank = (p) => p.lines.filter((l) => l.norm.length > 2).length < 4;
  for (let i = 0; i < Math.min(leftO.length, leftN.length); i++) {
    if (!blank(leftO[i]) || !blank(leftN[i])) continue;
    usedO.add(leftO[i].index);
    usedN.add(leftN[i].index);
    matched.push({
      oldIndex: leftO[i].index,
      newIndex: leftN[i].index,
      how: "page order (no text to match on)",
    });
  }

  const out = [...matched].sort((a, b) => a.newIndex - b.newIndex);
  for (const n of newPages) {
    if (!usedN.has(n.index)) out.push({ oldIndex: null, newIndex: n.index, how: "added" });
  }
  for (const o of oldPages) {
    if (!usedO.has(o.index)) out.push({ oldIndex: o.index, newIndex: null, how: "removed" });
  }
  out.sort((a, b) => {
    const an = a.newIndex ?? Infinity;
    const bn = b.newIndex ?? Infinity;
    if (an !== bn) return an - bn;
    return (a.oldIndex ?? 0) - (b.oldIndex ?? 0);
  });
  return out;
}
