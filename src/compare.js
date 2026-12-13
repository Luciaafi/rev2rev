/**
 * The comparison pipeline: pair the sheets, register each pair, diff the ink,
 * cluster the differences, and describe each cluster in words.
 */

import { openPdf, rasterise, inkMask, pageText } from "./render.js";
import { changeMap, clusterChanges, readingOrder, warpGray } from "./raster.js";
import * as align from "./align.js";
import {
  buildLines,
  matchLines,
  guessSheetId,
  guessRevision,
  revisionZones,
  looksDimensional,
  isNoteLike,
} from "./text.js";
import { pairPages, parsePageSpec } from "./pair.js";
import { pageAssets, regionCrops } from "./images.js";
import { log, step, done, round, dim, Timer } from "./util.js";

export const DEFAULTS = {
  dpi: 200,
  ink: 200,
  tolerance: 1,
  minArea: 12,
  gap: 12,
  maxRegions: 400,
  maxPixels: 80e6,
  maxCrops: 60,
  maxDisplay: 3000,
  quality: 72,
  match: "auto",
  alignMode: "auto",
  raster: true,
  crops: true,
  pages: null,
};

const mm = (px, dpi) => round((px / dpi) * 25.4, 1);

/** Same lines, measured in a raster at a different resolution. */
function scaleLines(lines, k) {
  if (!(k > 0) || Math.abs(k - 1) < 1e-9) return lines;
  const out = lines.map((l) => ({
    ...l,
    x: l.x * k,
    y: l.y * k,
    w: l.w * k,
    h: l.h * k,
    cx: l.cx * k,
    cy: l.cy * k,
    size: l.size * k,
  }));
  out.atRasterScale = true;
  return out;
}

function intersects(a, b, pad = 0) {
  return !(
    a.x > b.x + b.w + pad ||
    a.x + a.w < b.x - pad ||
    a.y > b.y + b.h + pad ||
    a.y + a.h < b.y - pad
  );
}

/** Read every page's text once, up front: pairing needs it before rendering. */
async function scanPages(doc, dpi) {
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.page(i);
    const viewport = page.getViewport({ scale: dpi / 72 });
    const items = await pageText(page, viewport);
    const lines = buildLines(items);
    pages.push({
      index: i,
      lines,
      items,
      width: viewport.width,
      height: viewport.height,
      sizePt: { w: page.view[2] - page.view[0], h: page.view[3] - page.view[1] },
      sheetId: guessSheetId(lines, viewport.width, viewport.height),
      revision: guessRevision(lines, viewport.width, viewport.height),
    });
    page.cleanup();
  }
  return pages;
}

function categorise(region, events, pageW, pageH, revZones = []) {
  const inTitleBlock = region.x + region.w > pageW * 0.55 && region.y > pageH * 0.68;
  const inRevBlock =
    revZones.some((z) => intersects(region, z)) ||
    events.some((e) =>
      /\bREV(ISION)?\b/.test(((e.old && e.old.norm) || "") + " " + ((e.new && e.new.norm) || "")),
    );
  const texts = events.flatMap((e) => [e.old && e.old.text, e.new && e.new.text].filter(Boolean));
  if (inRevBlock) return "revision";
  if (!texts.length) return "geometry";
  if (inTitleBlock) return "title block";
  if (texts.some(looksDimensional)) return "dimension";
  if (texts.some(isNoteLike)) return "note";
  return "text";
}

function describe(region, events, dpi) {
  const q = (s) => `“${s}”`;
  const changed = events.filter((e) => e.type === "changed");
  const removed = events.filter((e) => e.type === "removed");
  const added = events.filter((e) => e.type === "added");
  const moved = events.filter((e) => e.type === "moved");
  const parts = [];
  for (const e of changed) parts.push(`${q(e.old.text)} → ${q(e.new.text)}`);
  for (const e of removed) parts.push(`removed ${q(e.old.text)}`);
  for (const e of added) parts.push(`added ${q(e.new.text)}`);
  for (const e of moved) parts.push(`moved ${q(e.new.text)}`);
  if (parts.length) return parts.slice(0, 4).join("; ") + (parts.length > 4 ? ` (+${parts.length - 4} more)` : "");
  const size = `${mm(region.w, dpi)} × ${mm(region.h, dpi)} mm`;
  if (region.addedPx && !region.removedPx) return `line work added (${size})`;
  if (region.removedPx && !region.addedPx) return `line work removed (${size})`;
  return `line work changed (${size})`;
}

async function compareSheet({ pairing, oldDoc, newDoc, oldScan, newScan, opts, assets }) {
  const t = new Timer();
  const hasOld = pairing.oldIndex != null;
  const hasNew = pairing.newIndex != null;
  const oldInfo = hasOld ? oldScan.find((p) => p.index === pairing.oldIndex) : null;
  const newInfo = hasNew ? newScan.find((p) => p.index === pairing.newIndex) : null;

  const sheet = {
    oldPage: pairing.oldIndex,
    newPage: pairing.newIndex,
    how: pairing.how,
    pairScore: pairing.score != null ? round(pairing.score, 3) : null,
    label:
      (newInfo && newInfo.sheetId) ||
      (oldInfo && oldInfo.sheetId) ||
      `Sheet ${pairing.newIndex ?? pairing.oldIndex}`,
    oldRevision: oldInfo ? oldInfo.revision : null,
    newRevision: newInfo ? newInfo.revision : null,
    status: !hasOld ? "added" : !hasNew ? "removed" : "compared",
    notices: [],
    regions: [],
    text: null,
    stats: {},
  };

  const refPage = newInfo || oldInfo;
  let pageW = refPage.width;
  let pageH = refPage.height;

  // --- text comparison (works even without rasterising) ---------------------
  let oldLines = oldInfo ? oldInfo.lines : [];
  let newLines = newInfo ? newInfo.lines : [];
  sheet.textExtractable = (oldLines.length || newLines.length) > 0;

  // --- registration ---------------------------------------------------------
  let transform = align.IDENTITY;
  let oldRas = null;
  let newRas = null;
  let oldInk = null;
  let newInk = null;

  if (opts.raster && hasNew) {
    const page = await newDoc.page(pairing.newIndex);
    step(`sheet ${sheet.label}: rendering new page ${pairing.newIndex}`);
    newRas = await rasterise(page, opts.dpi, 0, opts.maxPixels);
    page.cleanup();
    newInk = inkMask(newRas.gray, opts.ink);
    done(dim(`${newRas.w}×${newRas.h}`));
    if (newRas.inverted) sheet.notices.push("New sheet was plotted white-on-black; inverted for comparison.");
  }
  if (opts.raster && hasOld) {
    const page = await oldDoc.page(pairing.oldIndex);
    step(`sheet ${sheet.label}: rendering old page ${pairing.oldIndex}`);
    oldRas = await rasterise(page, opts.dpi, 0, opts.maxPixels);
    page.cleanup();
    oldInk = inkMask(oldRas.gray, opts.ink);
    done(dim(`${oldRas.w}×${oldRas.h}`));
    if (oldRas.inverted) sheet.notices.push("Old sheet was plotted white-on-black; inverted for comparison.");
  }
  // A revision re-exported at a different page orientation lines up with
  // nothing, and every line on the sheet reads as a change. If the page
  // dimensions have simply swapped, try the old sheet turned a quarter turn
  // each way and keep the one that actually matches.
  let oldRotation = 0;
  if (oldRas && newRas && opts.raster) {
    const swapped =
      Math.abs(oldRas.w / oldRas.h - newRas.h / newRas.w) < 0.02 &&
      Math.abs(oldRas.w / oldRas.h - newRas.w / newRas.h) > 0.05;
    if (swapped) {
      const score = (ras) =>
        align.coarseMatch(inkMask(ras.gray, opts.ink), ras.w, ras.h, newInk, newRas.w, newRas.h);
      let best = { deg: 0, ras: oldRas, score: score(oldRas) };
      for (const deg of [90, 270]) {
        const page = await oldDoc.page(pairing.oldIndex);
        const r = await rasterise(page, opts.dpi, deg, opts.maxPixels);
        page.cleanup();
        const s = score(r);
        if (s > best.score * 1.25 && s > 0.35) best = { deg, ras: r, score: s };
      }
      if (best.deg) {
        oldRotation = best.deg;
        oldRas = best.ras;
        oldInk = inkMask(oldRas.gray, opts.ink);
        const page = await oldDoc.page(pairing.oldIndex);
        oldLines = buildLines(await pageText(page, oldRas.viewport));
        oldLines.atRasterScale = true;
        page.cleanup();
        sheet.notices.push(
          `The old sheet is turned ${best.deg}° relative to the new one; rotated back before comparing.`,
        );
      } else {
        sheet.notices.push(
          "The two sheets have different page orientations and do not line up. Everything will look changed — check that these are the same drawing.",
        );
      }
    }
  }
  // the resolution actually used, which --max-pixels may have lowered
  const dpiUsed = (newRas && newRas.dpi) || (oldRas && oldRas.dpi) || opts.dpi;
  if ((newRas && newRas.cappedDpi) || (oldRas && oldRas.cappedDpi)) {
    sheet.notices.push(
      `This sheet is too large to raster at ${opts.dpi} dpi, so it was compared at ${Math.round(dpiUsed)} dpi. Raise --max-pixels for more detail.`,
    );
  }
  // Text was read at the requested resolution; if a page had to be rastered
  // smaller, its text coordinates have to come down with it or every change
  // gets reported twice — once as line work, once as unplaced text.
  if (newRas && !newLines.atRasterScale) newLines = scaleLines(newLines, newRas.dpi / opts.dpi);
  if (oldRas && !oldLines.atRasterScale) oldLines = scaleLines(oldLines, oldRas.dpi / opts.dpi);
  const revZones = revisionZones(newLines.length ? newLines : oldLines);
  if (newRas) { pageW = newRas.w; pageH = newRas.h; }
  t.mark("render");

  if (hasOld && hasNew && opts.alignMode !== "none") {
    const candidates = [align.IDENTITY];
    if (opts.alignMode === "auto" || opts.alignMode === "text") {
      const fromText = align.fromText(oldLines, newLines);
      if (fromText) candidates.push(fromText);
    }
    if (oldInk && newInk && (opts.alignMode === "auto" || opts.alignMode === "projection")) {
      const proj = align.fromProjection(oldInk, newInk, oldRas.w, oldRas.h);
      if (proj && (Math.abs(proj.tx) > 0.5 || Math.abs(proj.ty) > 0.5)) candidates.push(proj);
      const ext = align.fromExtent(oldInk, newInk, oldRas.w, oldRas.h, newRas.w, newRas.h);
      if (ext) candidates.push(ext);
    }
    if (candidates.length > 1) {
      if (oldInk && newInk) {
        const best = align.chooseAlignment({
          oldInk,
          newInk,
          ow: oldRas.w,
          oh: oldRas.h,
          nw: newRas.w,
          nh: newRas.h,
          candidates,
        });
        transform = best.t;
        sheet.alignScore = round(best.score, 4);
        // A fit with no text anchors behind it lands close, not exact. Polish
        // it, then keep the polished version only if it genuinely scores
        // better over the whole sheet: the refinement's own objective looks at
        // sample windows, which can mislead it.
        if (transform.method === "extent" || transform.method === "projection") {
          const dims = { oldInk, newInk, ow: oldRas.w, oh: oldRas.h, nw: newRas.w, nh: newRas.h };
          const polished = align.refine(transform, dims);
          const verdict = align.chooseAlignment({ ...dims, candidates: [transform, polished] });
          transform = verdict.t;
          sheet.alignScore = round(verdict.score, 4);
        }
      } else {
        transform = candidates[candidates.length - 1];
      }
    }
  }
  sheet.align = {
    method: transform.method,
    scale: round(transform.s, 6),
    dx: round(transform.tx, 2),
    dy: round(transform.ty, 2),
    dxMm: mm(transform.tx, dpiUsed),
    dyMm: mm(transform.ty, dpiUsed),
    rotatedOld: oldRotation || 0,
    refined: !!transform.refined,
    anchors: transform.anchors ?? null,
    inliers: transform.inliers ?? null,
    residual: transform.residual != null ? round(transform.residual, 2) : null,
  };
  if (transform.method !== "identity") {
    const bits = [];
    if (Math.abs(transform.s - 1) > 1e-5) bits.push(`scaled ${round(transform.s * 100, 3)}%`);
    if (Math.abs(transform.tx) > 0.5 || Math.abs(transform.ty) > 0.5)
      bits.push(`shifted ${sheet.align.dxMm} / ${sheet.align.dyMm} mm`);
    if (bits.length)
      sheet.notices.push(
        `The two plots are ${bits.join(" and ")} relative to each other (matched on ${transform.method === "text" ? `${transform.inliers} text anchors` : "ink position"}); corrected before comparing.`,
      );
  }
  t.mark("align");

  const textResult =
    hasOld && hasNew
      ? matchLines(oldLines, newLines, transform, { diag: Math.hypot(pageW, pageH) })
      : {
          unchanged: [],
          moved: [],
          removed: hasOld ? oldLines : [],
          added: hasNew ? newLines : [],
          changed: [],
          valueChanges: [],
        };
  sheet.text = {
    matched: textResult.unchanged.length,
    moved: textResult.moved.length,
    removedCount: textResult.removed.length,
    addedCount: textResult.added.length,
    changedCount: textResult.changed.length,
    valueChanges: textResult.valueChanges,
  };
  t.mark("text");

  // --- raster diff ----------------------------------------------------------
  let map = null;
  let alignedOldGray = null;
  let W = newRas ? newRas.w : oldRas ? oldRas.w : Math.round(pageW);
  let H = newRas ? newRas.h : oldRas ? oldRas.h : Math.round(pageH);

  if (oldRas && newRas) {
    step(`sheet ${sheet.label}: diffing`);
    alignedOldGray =
      transform.method === "identity" && oldRas.w === W && oldRas.h === H
        ? oldRas.gray
        : align.isIntegerShift(transform)
          ? align.shiftGray(
              oldRas.gray,
              oldRas.w,
              oldRas.h,
              W,
              H,
              Math.round(transform.tx),
              Math.round(transform.ty),
            )
          : warpGray(oldRas.gray, oldRas.w, oldRas.h, W, H, transform);
    const alignedInk = inkMask(alignedOldGray, opts.ink);
    const diff = changeMap(alignedInk, newInk, W, H, opts.tolerance);
    map = diff.map;
    const inkTotal = Math.max(1, alignedInk.count + newInk.count);
    sheet.stats = {
      addedPx: diff.added,
      removedPx: diff.removed,
      inkOld: alignedInk.count,
      inkNew: newInk.count,
      changedFraction: round((diff.added + diff.removed) / inkTotal, 4),
      pixels: W * H,
    };
    done(dim(`${diff.added + diff.removed} px`));
  } else if (newRas) {
    map = new Uint8Array(W * H);
    for (let i = 0; i < map.length; i++) if (newInk[i]) map[i] = 1;
    sheet.stats = { addedPx: newInk.count, removedPx: 0, inkNew: newInk.count };
  } else if (oldRas) {
    map = new Uint8Array(W * H);
    for (let i = 0; i < map.length; i++) if (oldInk[i]) map[i] = 2;
    sheet.stats = { addedPx: 0, removedPx: oldInk.count, inkOld: oldInk.count };
  }
  t.mark("diff");

  // --- regions --------------------------------------------------------------
  let regions = [];
  if (map && sheet.status === "compared") {
    const cell = Math.max(2, Math.round(dpiUsed / 37)); // ~0.7 mm
    const gapCells = Math.max(1, Math.round(opts.gap / cell));
    const res = clusterChanges(map, W, H, {
      cell,
      gapCells,
      minArea: opts.minArea,
      maxRegions: opts.maxRegions,
    });
    if (res.dropped) sheet.notices.push(`${res.dropped} further small differences were not listed individually.`);
    regions = readingOrder(res.regions, H);
  } else if (sheet.status !== "compared") {
    regions = [];
  }

  // attach text events to regions
  const inv = align.invert(transform);
  const events = [
    ...textResult.changed.map((e) => ({ type: "changed", ...e })),
    ...textResult.removed.map((l) => ({ type: "removed", old: l })),
    ...textResult.added.map((l) => ({ type: "added", new: l })),
    ...textResult.moved.map((e) => ({ type: "moved", ...e })),
  ];
  const eventBox = (e) => {
    const l = e.new || e.old;
    if (e.new) return { x: l.x, y: l.y, w: l.w, h: l.h };
    const [x, y] = align.apply(transform, l.x, l.y);
    return { x, y, w: l.w * transform.s, h: l.h * transform.s };
  };
  const unassigned = [];
  if (sheet.status === "compared") {
    for (const e of events) {
      const box = eventBox(e);
      let host = null;
      for (const r of regions) {
        if (intersects(box, r, Math.max(6, opts.gap / 2))) {
          host = r;
          break;
        }
      }
      if (host) (host._events ||= []).push(e);
      else unassigned.push(e);
    }

    // A text edit the raster missed is still a change: small type at a low
    // --dpi can be swallowed by the shift tolerance, and a PDF can carry text
    // that is never plotted. Give each one its own region rather than a
    // footnote, so nothing silently drops off the list.
    for (const e of unassigned) {
      const box = eventBox(e);
      regions.push({
        x: Math.round(box.x),
        y: Math.round(box.y),
        w: Math.max(2, Math.round(box.w)),
        h: Math.max(2, Math.round(box.h)),
        addedPx: 0,
        removedPx: 0,
        area: 0,
        textOnly: true,
        _events: [e],
      });
    }
    if (unassigned.length) regions = readingOrder(regions, H);
  } else {
    regions = []; // a whole sheet added or dropped: the sheet is the change
  }

  sheet.regions = regions.map((r, i) => {
    const evs = r._events || [];
    const oldBox = {
      x: round(align.apply(inv, r.x, r.y)[0], 1),
      y: round(align.apply(inv, r.x, r.y)[1], 1),
      w: round(r.w / transform.s, 1),
      h: round(r.h / transform.s, 1),
    };
    const type = r.textOnly
      ? evs[0] && evs[0].type === "added"
        ? "added"
        : evs[0] && evs[0].type === "removed"
          ? "removed"
          : "modified"
      : r.addedPx && r.removedPx
        ? "modified"
        : r.addedPx
          ? "added"
          : "removed";
    return {
      n: i + 1,
      type,
      textOnly: !!r.textOnly,
      category: categorise(r, evs, pageW, pageH, revZones),
      summary: describe(r, evs, dpiUsed),
      box: { x: r.x, y: r.y, w: r.w, h: r.h },
      oldBox,
      mm: {
        x: mm(r.x, dpiUsed),
        y: mm(r.y, dpiUsed),
        w: mm(r.w, dpiUsed),
        h: mm(r.h, dpiUsed),
      },
      addedPx: r.addedPx,
      removedPx: r.removedPx,
      events: evs.map((e) => ({
        type: e.type,
        old: e.old ? e.old.text : null,
        new: e.new ? e.new.text : null,
        inline: e.inline || null,
        kind: e.kind || null,
        numbersChanged: e.numbersChanged || false,
        distance: e.distance != null ? round(e.distance, 1) : null,
      })),
    };
  });

  if (!sheet.textExtractable && sheet.status === "compared") {
    sheet.notices.push(
      "No text could be read from this sheet — it is a scan, or its lettering is drawn as line work. " +
        "The comparison is visual only: changes are shown as marked-up areas, and wording is not read out, " +
        "so small text edits may be missed or may show as noise.",
    );
  }
  sheet.textOnlyCount = unassigned.length;
  if (unassigned.length && opts.raster && sheet.status === "compared") {
    sheet.notices.push(
      `${unassigned.length} change(s) were found in the PDF's text but leave no visible mark at ${Math.round(dpiUsed)} dpi — either very small type (try a higher --dpi) or text that is not plotted. They are listed and marked "text only".`,
    );
  }

  sheet.counts = { total: sheet.regions.length };
  for (const r of sheet.regions) {
    sheet.counts[r.type] = (sheet.counts[r.type] || 0) + 1;
    sheet.counts[r.category] = (sheet.counts[r.category] || 0) + 1;
  }
  t.mark("regions");

  // --- images ---------------------------------------------------------------
  if (opts.raster && assets && (newRas || oldRas)) {
    step(`sheet ${sheet.label}: writing images`);
    const a = pageAssets({
      oldGray: alignedOldGray || (oldRas && !newRas ? oldRas.gray : null),
      newGray: newRas ? newRas.gray : new Uint8Array(W * H).fill(255),
      map,
      w: W,
      h: H,
      maxDisplay: opts.maxDisplay,
      quality: opts.quality,
    });
    const key = `s${pairing.newIndex ?? "x"}_${pairing.oldIndex ?? "x"}`;
    sheet.image = {
      w: a.dw,
      h: a.dh,
      scale: round(a.scale, 5),
      fullW: W,
      fullH: H,
      old: a.old ? await assets.put(`${key}-old.jpg`, a.old) : null,
      new: await assets.put(`${key}-new.jpg`, a.new),
      mask: await assets.put(`${key}-mask.png`, a.mask),
    };
    if (opts.crops && sheet.status === "compared") {
      const top = [...sheet.regions].sort((x, y) => y.addedPx + y.removedPx - (x.addedPx + x.removedPx));
      const want = new Set(top.slice(0, opts.maxCrops).map((r) => r.n));
      for (const r of sheet.regions) {
        if (!want.has(r.n)) continue;
        const c = regionCrops({
          oldGray: alignedOldGray,
          newGray: newRas.gray,
          w: W,
          h: H,
          region: r.box,
          dpi: dpiUsed,
        });
        r.crops = {
          wide: c.wide,
          before: c.before ? await assets.put(`${key}-r${r.n}-before.jpg`, c.before) : null,
          after: c.after ? await assets.put(`${key}-r${r.n}-after.jpg`, c.after) : null,
        };
      }
    }
    done();
  }

  // PDF-space rectangles, for the marked-up PDF
  if (newRas) {
    for (const r of sheet.regions) {
      const p0 = newRas.viewport.convertToPdfPoint(r.box.x, r.box.y);
      const p1 = newRas.viewport.convertToPdfPoint(r.box.x + r.box.w, r.box.y + r.box.h);
      r.rectPt = [
        round(Math.min(p0[0], p1[0]), 2),
        round(Math.min(p0[1], p1[1]), 2),
        round(Math.max(p0[0], p1[0]), 2),
        round(Math.max(p0[1], p1[1]), 2),
      ];
    }
  }

  sheet.timing = t.marks;
  return sheet;
}

export async function compare(oldFile, newFile, options = {}, assets = null) {
  const opts = { ...DEFAULTS, ...options };
  const oldDoc = await openPdf(oldFile);
  const newDoc = await openPdf(newFile);
  log(
    `${dim("old:")} ${oldDoc.name} ${dim(`(${oldDoc.numPages} page${oldDoc.numPages === 1 ? "" : "s"})`)}\n` +
      `${dim("new:")} ${newDoc.name} ${dim(`(${newDoc.numPages} page${newDoc.numPages === 1 ? "" : "s"})`)}`,
  );

  step("reading text");
  const oldScan = await scanPages(oldDoc, opts.dpi);
  const newScan = await scanPages(newDoc, opts.dpi);
  const textCount = oldScan.concat(newScan).reduce((n, p) => n + p.lines.length, 0);
  done(dim(`${textCount} lines`));

  const manual = parsePageSpec(opts.pages, oldDoc.numPages, newDoc.numPages);
  const pairings = manual || pairPages(oldScan, newScan, opts.match);

  const sheets = [];
  for (const pairing of pairings) {
    sheets.push(
      await compareSheet({ pairing, oldDoc, newDoc, oldScan, newScan, opts, assets }),
    );
  }

  await oldDoc.close();
  await newDoc.close();

  const totals = { sheets: sheets.length, changes: 0, added: 0, removed: 0, modified: 0 };
  for (const s of sheets) {
    totals.changes += s.regions.length;
    totals.added += s.counts.added || 0;
    totals.removed += s.counts.removed || 0;
    totals.modified += s.counts.modified || 0;
  }
  totals.sheetsAdded = sheets.filter((s) => s.status === "added").length;
  totals.sheetsRemoved = sheets.filter((s) => s.status === "removed").length;
  totals.sheetsChanged = sheets.filter((s) => s.status === "compared" && s.regions.length > 0).length;
  totals.sheetsIdentical = sheets.filter((s) => s.status === "compared" && s.regions.length === 0).length;

  return {
    tool: "drawdiff",
    generated: new Date().toISOString(),
    options: {
      dpi: opts.dpi,
      ink: opts.ink,
      tolerance: opts.tolerance,
      minArea: opts.minArea,
      gap: opts.gap,
      match: opts.match,
      align: opts.alignMode,
      raster: opts.raster,
    },
    old: { file: oldFile, name: oldDoc.name, pages: oldDoc.numPages, bytes: oldDoc.bytes, title: oldDoc.title },
    new: { file: newFile, name: newDoc.name, pages: newDoc.numPages, bytes: newDoc.bytes, title: newDoc.title },
    totals,
    sheets,
  };
}
