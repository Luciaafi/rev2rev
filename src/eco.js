/**
 * Checking the drawing against the change order.
 *
 * The question a checker actually has to answer is not "what changed?" but
 * "did anything change that nobody asked for?". Paste in the ECO/ECN change
 * list and every difference found on the sheets is matched against it, which
 * splits the report three ways: changes that were requested and made, changes
 * that were requested and are missing, and — the one that matters — changes
 * nobody asked for.
 *
 * Matching is deliberately generous, because a change order is written in
 * prose by a person ("open out the LH slot to 14 wide") and the drawing says
 * "12" -> "14". A near miss listed under the right ECO line is easy for a
 * checker to dismiss; a real change hidden in a list of fifty is not.
 */

import { numbersIn } from "./text.js";

const STOP = new Set(
  ("the a an and or of to in on at for from with per as is are was were be by " +
    "all any each this that these those it its into onto off out up down " +
    "drawing drawing's dwg sheet rev revision change changed changes note notes " +
    "please shall should must will").split(" "),
);

const ADD_WORDS = /\b(add|adds|added|adding|new|introduce|insert|create|provide|fit)\b/i;
const REMOVE_WORDS = /\b(remove|removes|removed|delete|deletes|deleted|omit|omitted|drop|dropped|suppress)\b/i;
const CHANGE_WORDS =
  /\b(change|changed|revise|revised|update|updated|amend|amended|correct|corrected|increase|increased|reduce|reduced|open out|modify|modified|replace|replaced|move|moved|relocate)\b/i;

// Words only: three letters or more, hyphenated compounds kept whole. Deliberately
// no partial match inside a drawing number: "NE-2043-003" used to yield "ne-",
// which then matched any other line carrying the same prefix.
function tokens(s) {
  return (String(s || "")
    .toLowerCase()
    .match(/[a-z]{3,}(?:-[a-z]{2,})*/g) || []).filter((w) => !STOP.has(w));
}

function dice(a, b) {
  if (!a.length || !b.length) return 0;
  const counts = new Map();
  for (const w of a) counts.set(w, (counts.get(w) || 0) + 1);
  let common = 0;
  for (const w of b) {
    const c = counts.get(w) || 0;
    if (c > 0) {
      common++;
      counts.set(w, c - 1);
    }
  }
  return (2 * common) / (a.length + b.length);
}

function intentOf(text) {
  if (REMOVE_WORDS.test(text)) return "removed";
  if (ADD_WORDS.test(text)) return "added";
  if (CHANGE_WORDS.test(text)) return "modified";
  return null;
}

/**
 * Turn pasted change-order text into items. One per line; numbering, bullets
 * and "ECO-1234:" prefixes are stripped. Blank lines and obvious headings
 * ("CHANGES:", "DESCRIPTION") are skipped.
 */
export function parseChangeOrder(text) {
  const items = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) continue;
    line = line.replace(/^(?:[-*•–]|\d+[.)]|\(\d+\)|[a-z][.)])\s+/i, "");
    const titled = /^(?:ECO|ECN|ECR|CR|MOD)[-\s]?\d+\s*[:.\-]\s*/i.test(line);
    if (titled) line = line.replace(/^(?:ECO|ECN|ECR|CR|MOD)[-\s]?\d+\s*[:.\-]\s*/i, "");
    line = line.trim();
    if (line.length < 4) continue;
    if (/^(changes?|description|summary|reason|items?|list)\s*:?$/i.test(line)) continue;
    const intent = intentOf(line);
    // "ECO-4412: changes requested for NE-2043" is the document's title, not a
    // change. Only the opening line, and only when it asks for nothing: a one
    // line order written as "ECO-4412: increase the plate width" still counts.
    if (titled && !intent && !items.length) continue;
    items.push({
      n: items.length + 1,
      text: line,
      tokens: tokens(line),
      numbers: numbersIn(line),
      intent,
      matches: [],
    });
  }
  return items;
}

/** Everything a region says, as one string, for matching against an item. */
function regionText(region) {
  const parts = [region.summary];
  for (const e of region.events || []) {
    if (e.old) parts.push(e.old);
    if (e.new) parts.push(e.new);
  }
  return parts.join(" ");
}

function scoreOne(item, region, text) {
  const rTokens = tokens(text);
  let score = dice(item.tokens, rTokens);

  // A number shared between the change order and either side of the edit is
  // the strongest signal there is: "open the slot to 14" / "12" -> "14".
  const rNumbers = numbersIn(text);
  const shared = item.numbers.filter((v) => rNumbers.includes(v));
  if (shared.length) score += Math.min(0.45, 0.3 + 0.08 * (shared.length - 1));

  if (item.intent && item.intent === region.type) score += 0.12;
  // a worded change order rarely mentions the title block or revision table
  if (region.category === "revision" || region.category === "title block") score -= 0.1;
  return score;
}

/**
 * Match every change against the change order.
 *
 * @param {object} result   a compare() result, modified in place
 * @param {string} text     the pasted change order
 * @param {object} opts     threshold, and whether routine blocks count
 * @returns {object} the summary that goes in the report
 */
export function checkChangeOrder(result, text, opts = {}) {
  const threshold = opts.threshold ?? 0.3;
  // The revision table and title block change on every issue by definition;
  // flagging them as unauthorised would bury the real finding every time.
  const ignoreRoutine = opts.ignoreRoutine !== false;
  const items = parseChangeOrder(text);

  const unlisted = [];
  let accountedFor = 0;
  let routine = 0;

  for (const sheet of result.sheets) {
    for (const region of sheet.regions || []) {
      const isRoutine = region.category === "revision" || region.category === "title block";
      if (ignoreRoutine && isRoutine) {
        region.eco = { status: "routine" };
        routine++;
        continue;
      }
      const text2 = regionText(region);
      let best = null;
      for (const item of items) {
        const score = scoreOne(item, region, text2);
        if (!best || score > best.score) best = { item, score };
      }
      if (best && best.score >= threshold) {
        region.eco = { status: "listed", item: best.item.n, score: Math.round(best.score * 100) / 100 };
        best.item.matches.push({
          sheet: sheet.label,
          newPage: sheet.newPage,
          n: region.n,
          summary: region.summary,
          score: region.eco.score,
        });
        accountedFor++;
      } else {
        region.eco = { status: "unlisted", best: best ? Math.round(best.score * 100) / 100 : 0 };
        unlisted.push({
          sheet: sheet.label,
          newPage: sheet.newPage,
          n: region.n,
          category: region.category,
          type: region.type,
          summary: region.summary,
        });
      }
    }
    // a whole sheet that appeared or vanished is itself a change to account for
    if (sheet.status === "added" || sheet.status === "removed") {
      const word = sheet.status === "added" ? "added" : "removed";
      const label = `sheet ${sheet.label} ${word}`;
      // scored, not first past the post: "add a bracket schedule sheet" should
      // win over a line that merely shares a word with the sheet's own title
      let best = null;
      for (const item of items) {
        let score = dice(item.tokens, tokens(`${sheet.label} ${sheet.title || ""} ${word}`));
        if (item.intent === word) score += /\bsheets?\b/i.test(item.text) ? 0.4 : 0.12;
        if (!best || score > best.score) best = { item, score };
      }
      const hit = best && best.score >= threshold ? best.item : null;
      if (hit) {
        const score = Math.round(best.score * 100) / 100;
        hit.matches.push({ sheet: sheet.label, newPage: sheet.newPage, n: null, summary: label, score });
        sheet.eco = { status: "listed", item: hit.n, score };
        accountedFor++;
      } else {
        sheet.eco = { status: "unlisted" };
        unlisted.push({
          sheet: sheet.label,
          newPage: sheet.newPage,
          n: null,
          category: "sheet",
          type: sheet.status,
          summary: label,
        });
      }
    }
  }

  const notDone = items.filter((i) => !i.matches.length);
  const eco = {
    provided: true,
    items: items.map((i) => ({
      n: i.n,
      text: i.text,
      found: i.matches.length > 0,
      matches: i.matches,
    })),
    counts: {
      items: items.length,
      listed: accountedFor,
      unlisted: unlisted.length,
      routine,
      notDone: notDone.length,
    },
    unlisted,
    notDone: notDone.map((i) => ({ n: i.n, text: i.text })),
    ignoredRoutine: ignoreRoutine,
    threshold,
  };
  result.eco = eco;
  return eco;
}
