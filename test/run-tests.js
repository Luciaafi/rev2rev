/**
 * drawdiff's tests. No framework, no network: node test/run-tests.js
 *
 * Fixtures are generated first if they are missing, so a clean checkout can
 * run the suite straight away.
 */

import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";
import { PDFDocument } from "pdf-lib";

import { compare } from "../src/compare.js";
import { folderAssets } from "../src/assets.js";
import { openPdf, rasterise, inkMask } from "../src/render.js";
import * as align from "../src/align.js";
import {
  looksDimensional,
  looksLikeDate,
  isNoteLike,
  numbersIn,
  wordDiff,
  similarity,
  buildLines,
  matchLines,
} from "../src/text.js";
import { parsePageSpec } from "../src/pair.js";
import { dilate, changeMap, clusterChanges } from "../src/raster.js";
import { testChangeOrder } from "./eco-cases.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const F = (n) => path.join(here, "fixtures", n);
const OUT = path.join(here, "out", "tests");

let passed = 0;
const failures = [];
let group = "";

function describe(name) {
  group = name;
  process.stdout.write(`\n${name}\n`);
}
function ok(cond, label, detail) {
  if (cond) {
    passed++;
    process.stdout.write(`  ✓ ${label}\n`);
  } else {
    failures.push(`${group} › ${label}${detail ? ` — ${detail}` : ""}`);
    process.stdout.write(`  ✗ ${label}${detail ? ` — ${detail}` : ""}\n`);
  }
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const summaries = (sheet) => sheet.regions.map((r) => r.summary).join(" | ");
const hasChange = (sheet, re) => sheet.regions.some((r) => re.test(r.summary));

function ensureFixtures() {
  const need = [
    "NE-2043-revA.pdf",
    "NE-2043-revB.pdf",
    "scan-revA.pdf",
    "scan-revB.pdf",
    "rot-revB.pdf",
    "a4-revB.pdf",
    "same-revA.pdf",
  ];
  if (need.every((n) => fs.existsSync(F(n)))) return;
  process.stdout.write("building fixtures…\n");
  execFileSync(process.execPath, [path.join(here, "make-fixtures.js")], { stdio: "ignore" });
  execFileSync(process.execPath, [path.join(here, "make-variants.js")], { stdio: "ignore" });
}

// ---------------------------------------------------------------------------

async function testTextHelpers() {
  describe("text helpers");
  for (const s of ["1200", "Ø 24", "R50", "12.5", "4 x Ø 26", "THK 12 ± 0.5", "1:20", "45°", '2\'-6"']) {
    ok(looksDimensional(s), `"${s}" reads as a dimension`);
  }
  for (const s of ["DO NOT SCALE", "GENERAL ARRANGEMENT", "28.11.26", "14.10.2026"]) {
    ok(!looksDimensional(s), `"${s}" does not read as a dimension`);
  }
  ok(looksLikeDate("28.11.26") && looksLikeDate("2026-11-28") && looksLikeDate("14/10/2026"), "dates are recognised");
  ok(!looksLikeDate("1200"), "a plain number is not a date");
  ok(isNoteLike("ALL DIMENSIONS IN MILLIMETRES UNLESS NOTED OTHERWISE"), "a note reads as prose");
  ok(!isNoteLike("Ø 20 THRU"), "a callout is not prose");
  ok(JSON.stringify(numbersIn("THK 12 ± 0.5")) === "[12,0.5]", "numbers come out of a tolerance");
  ok(JSON.stringify(numbersIn("1,200 mm")) === "[1200]", "thousands separators are handled");
  const d = wordDiff("5. DO NOT SCALE FROM THIS DRAWING.", "4. DO NOT SCALE FROM THIS DRAWING. REPORT ANY DISCREPANCY.");
  ok(d.some((p) => p.type === "del" && p.text === "5.") && d.some((p) => p.type === "ins" && /REPORT/.test(p.text)),
    "word diff marks the edit and leaves the rest alone");
  ok(similarity("HOT DIP GALVANISE", "HOT DIP GALVANISE") === 1, "identical strings score 1");
  ok(similarity("abc def", "xyz") === 0, "unrelated strings score 0");
}

async function testRasterHelpers() {
  describe("raster helpers");
  const w = 20, h = 20;
  const m = new Uint8Array(w * h);
  m[10 * w + 10] = 1;
  const d1 = dilate(m, w, h, 1);
  let n = 0;
  for (const v of d1) n += v;
  ok(n === 9, "dilating one pixel by 1 gives a 3×3 block", `got ${n}`);

  // a line present in both, shifted by one pixel, must not read as a change
  const a = new Uint8Array(w * h);
  const b = new Uint8Array(w * h);
  for (let y = 2; y < 18; y++) {
    a[y * w + 8] = 1;
    b[y * w + 9] = 1;
  }
  const tol1 = changeMap(a, b, w, h, 1);
  ok(tol1.added === 0 && tol1.removed === 0, "a one-pixel shift is absorbed by the tolerance",
    `added ${tol1.added}, removed ${tol1.removed}`);
  const tol0 = changeMap(a, b, w, h, 0);
  ok(tol0.added > 0, "with no tolerance the same shift does show");

  // two separate blobs far apart cluster separately
  const big = new Uint8Array(400 * 400);
  for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) big[y * 400 + x] = 1;
  for (let y = 300; y < 320; y++) for (let x = 300; x < 320; x++) big[y * 400 + x] = 2;
  const cl = clusterChanges(big, 400, 400, { cell: 4, gapCells: 3, minArea: 10 });
  ok(cl.regions.length === 2, "distant changes stay separate regions", `got ${cl.regions.length}`);
  ok(cl.regions.every((r) => r.w <= 24 && r.h <= 24), "region boxes hug their pixels");
}

async function testMatching() {
  describe("line matching");
  const mk = (text, x, y) => ({
    str: text, norm: text.toUpperCase(), x, y, w: text.length * 6, h: 10,
    cx: x + text.length * 3, cy: y + 5, ox: x, oy: y + 8, ux: 1, uy: 0, angle: 0, size: 10, font: "f",
  });
  const oldLines = buildLines([mk("1200", 100, 100), mk("NOTE ONE HERE PLEASE", 100, 200), mk("KEEP ME", 400, 300)]);
  const newLines = buildLines([mk("1250", 100, 100), mk("KEEP ME", 400, 300)]);
  const r = matchLines(oldLines, newLines, { s: 1, tx: 0, ty: 0 }, { diag: 1000 });
  ok(r.unchanged.length === 1, "unchanged text is matched", `got ${r.unchanged.length}`);
  ok(r.changed.length === 1 && r.changed[0].new.text === "1250", "a changed dimension is paired, not reported twice");
  ok(r.removed.length === 1 && /NOTE ONE/.test(r.removed[0].text), "a deleted note is reported as removed");
  ok(r.valueChanges.length === 1 && r.valueChanges[0].from === "1200", "the value change is listed");
}

async function testIdentical() {
  describe("a file against an unchanged copy of itself");
  const r = await compare(F("same-revA.pdf"), F("NE-2043-revA.pdf"), { crops: false, quiet: true }, null);
  ok(r.totals.changes === 0, "no changes are reported", `got ${r.totals.changes}`);
  ok(r.totals.sheetsIdentical === 2, "both sheets come back identical");
  ok(r.sheets.every((s) => s.align.method === "identity"), "no transform is applied");
}

async function testRevisions() {
  describe("rev A against rev B");
  const r = await compare(F("NE-2043-revA.pdf"), F("NE-2043-revB.pdf"), { crops: false }, null);
  const s1 = r.sheets.find((s) => s.newPage === 1);
  const s2 = r.sheets.find((s) => s.newPage === 2);
  const s3 = r.sheets.find((s) => s.newPage === 3);

  ok(s1.how === "drawing number", "sheets pair on their drawing number", s1.how);
  ok(near(s1.align.scale, 0.998, 0.0005) && s1.align.method === "text",
    "the re-plot scale is recovered from text anchors", `${s1.align.method} ${s1.align.scale}`);
  ok(s1.align.residual === 0 || s1.align.residual < 0.5, "the fit residual is sub-pixel", String(s1.align.residual));

  ok(hasChange(s1, /“1200” → “1250”/), "the changed overall dimension is found", summaries(s1));
  ok(hasChange(s1, /“4 x Ø 24” → “4 x Ø 26”/), "the changed hole callout is found");
  ok(hasChange(s1, /added “Ø 20 THRU”/), "the new callout is found");
  ok(hasChange(s1, /removed “3\. WELDS TO BE 6mm/), "the deleted note is found");
  ok(hasChange(s1, /line work removed/), "the deleted hole is found as removed geometry");
  ok(s1.regions.some((x) => x.category === "revision"), "revision-table rows are labelled as such");
  ok(s1.regions.filter((x) => x.category === "geometry" && x.type === "modified").length === 0,
    "no phantom geometry changes from the re-plot",
    s1.regions.filter((x) => x.category === "geometry").map((x) => x.summary).join(" | "));

  ok(s2.regions.length > 0 && s2.regions.every((x) => x.category === "revision"),
    "the untouched sheet reports only its revision block", summaries(s2));
  ok(s3.status === "added", "the sheet that only exists at rev B is flagged as added");
  ok(r.totals.sheetsAdded === 1 && r.totals.sheetsRemoved === 0, "sheet tallies are right");

  const withDims = s1.regions.filter((x) => x.events.some((e) => e.inline));
  ok(withDims.length >= 3, "changed lines carry a word-level diff for the report");
  return r;
}

async function testResized() {
  describe("the same revision re-plotted on a smaller sheet");
  const r = await compare(F("NE-2043-revA.pdf"), F("a4-revB.pdf"), { crops: false }, null);
  const s1 = r.sheets.find((s) => s.newPage === 1);
  ok(near(s1.align.scale, 0.7071, 0.002), "A3→A4 scaling is detected", String(s1.align.scale));
  ok(s1.stats.changedFraction < 0.12, "the sheet is not reported as wholly changed", String(s1.stats.changedFraction));
  ok(hasChange(s1, /“1200” → “1250”|1250/), "the real dimension change still surfaces", summaries(s1));
}

async function testRotated() {
  describe("a revision re-issued on a turned page");
  const r = await compare(F("NE-2043-revA.pdf"), F("rot-revB.pdf"), { crops: false }, null);
  const s1 = r.sheets.find((s) => s.newPage === 1);
  ok(s1.align.rotatedOld === 90, "the quarter turn is detected and undone", String(s1.align.rotatedOld));
  ok(s1.notices.some((n) => /turned 90/.test(n)), "the reader is told the sheet was rotated");
  ok(s1.stats.changedFraction < 0.12, "the sheet is not reported as wholly changed", String(s1.stats.changedFraction));
  ok(hasChange(s1, /“1200” → “1250”/), "the same dimension change is found as on the upright sheet");
}

async function testScanned() {
  describe("scanned sheets with no text layer");
  const r = await compare(F("scan-revA.pdf"), F("scan-revB.pdf"), { crops: false }, null);
  const s1 = r.sheets.find((s) => s.newPage === 1);
  ok(/page order/.test(s1.how), "textless sheets pair on page order", s1.how);
  ok(s1.textExtractable === false, "the missing text layer is recorded");
  ok(near(s1.align.scale, 0.998, 0.002), "scale is recovered from the ink extent alone", String(s1.align.scale));
  ok(s1.stats.changedFraction < 0.15, "registration holds without any text anchors", String(s1.stats.changedFraction));
  ok(s1.regions.length >= 8, "the edits are still found as line work", String(s1.regions.length));
  ok(s1.notices.some((n) => /no text/i.test(n)), "the report says the comparison is visual only",
    s1.notices.join(" | "));
}

async function testAlignHelpers() {
  describe("alignment internals");
  const o = await openPdf(F("NE-2043-revA.pdf"));
  const n = await openPdf(F("NE-2043-revB.pdf"));
  const or_ = await rasterise(await o.page(1), 150);
  const nr = await rasterise(await n.page(1), 150);
  const dims = {
    oldInk: inkMask(or_.gray, 200), newInk: inkMask(nr.gray, 200),
    ow: or_.w, oh: or_.h, nw: nr.w, nh: nr.h,
  };
  const score = (t) => align.chooseAlignment({ ...dims, candidates: [t] }).score;

  const truth = { s: 0.998, tx: 6.25, ty: 9.76, method: "text" };
  ok(score(truth) < score(align.IDENTITY), "the true transform scores better than doing nothing");

  const bad = { s: 0.9995, tx: 4, ty: 17, method: "extent" };
  const fixed = align.refine(bad, dims);
  ok(score(fixed) < score(bad), "refinement improves a perturbed fit",
    `${score(bad).toFixed(3)} → ${score(fixed).toFixed(3)}`);

  const ext = align.fromExtent(dims.oldInk, dims.newInk, or_.w, or_.h, nr.w, nr.h);
  ok(ext && near(ext.s, 0.998, 0.002), "extent fit finds the scale without text", JSON.stringify(ext));

  const chosen = align.chooseAlignment({ ...dims, candidates: [align.IDENTITY, truth] });
  ok(chosen.t === truth, "the scorer picks the better of two candidates");

  const tie = align.chooseAlignment({ ...dims, candidates: [align.IDENTITY, { ...align.IDENTITY, method: "projection" }] });
  ok(tie.t.method === "identity", "ties go to leaving the sheet alone");
  await o.close();
  await n.close();
}

async function testPageSpec() {
  describe("page selection");
  ok(JSON.stringify(parsePageSpec("2", 3, 3)) === JSON.stringify([{ oldIndex: 2, newIndex: 2, how: "manual" }]),
    "a single page parses");
  ok(parsePageSpec("1-3", 3, 3).length === 3, "a range parses");
  ok(parsePageSpec("1:2,2:3", 3, 3)[1].newIndex === 3, "explicit pairs parse");
  let threw = false;
  try { parsePageSpec("9", 3, 3); } catch { threw = true; }
  ok(threw, "a page past the end of the file is rejected");

  const r = await compare(F("NE-2043-revA.pdf"), F("NE-2043-revB.pdf"), { crops: false, pages: "2:2" }, null);
  ok(r.sheets.length === 1 && r.sheets[0].newPage === 2, "--pages limits the comparison");
}

async function testTextOnlyMode() {
  describe("text-only mode");
  const r = await compare(F("NE-2043-revA.pdf"), F("NE-2043-revB.pdf"), { raster: false, crops: false }, null);
  const s1 = r.sheets.find((s) => s.newPage === 1);
  ok(s1.regions.length > 0, "changes are still reported without rasterising");
  ok(hasChange(s1, /“1200” → “1250”/), "the dimension change is found from the text layer", summaries(s1));
  ok(hasChange(s1, /removed “3\. WELDS/), "the deleted note is found from the text layer");
  ok(s1.regions.every((x) => x.textOnly), "every change is marked as text-only");
}

async function testReportAndPdf(result) {
  describe("report output");
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const assets = folderAssets(OUT);
  const r = await compare(F("NE-2043-revA.pdf"), F("NE-2043-revB.pdf"), {}, assets);
  const { writeReport } = await import("../src/report.js");
  const { writeMarkedPdf } = await import("../src/annotate.js");
  const html = fs.readFileSync(await writeReport(r, OUT), "utf8");

  ok(html.includes("__DRAWDIFF__"), "the report carries its data");
  ok(!/(src|href)\s*=\s*["']https?:/i.test(html), "nothing is loaded from the web");
  ok(/Content-Security-Policy/.test(html) && /connect-src 'none'/.test(html), "the page cannot call home");
  ok(html.includes("1250"), "a change summary made it into the page");
  ok(!html.includes("</script><script"), "the data blob is escaped");

  const crops = fs.readdirSync(path.join(OUT, "assets")).filter((f) => /-before\.jpg$/.test(f));
  ok(crops.length > 5, "before/after crops are written", String(crops.length));
  const sheetImgs = fs.readdirSync(path.join(OUT, "assets")).filter((f) => /-new\.jpg$/.test(f));
  ok(sheetImgs.length === 3, "every sheet gets a page image", String(sheetImgs.length));

  const pdfPath = await writeMarkedPdf(r, F("NE-2043-revB.pdf"), OUT);
  const marked = await PDFDocument.load(fs.readFileSync(pdfPath));
  ok(marked.getPageCount() >= 4, "the marked-up PDF keeps the drawing and adds a schedule",
    String(marked.getPageCount()));
  ok(fs.statSync(pdfPath).size > 5000, "the marked-up PDF is not empty");

  // single-file variant
  const single = path.join(OUT, "single");
  fs.mkdirSync(single, { recursive: true });
  const { inlineAssets } = await import("../src/assets.js");
  const r2 = await compare(F("NE-2043-revA.pdf"), F("NE-2043-revB.pdf"), { maxCrops: 4 }, inlineAssets());
  const one = await writeReport(r2, single, { single: true });
  const oneHtml = fs.readFileSync(one, "utf8");
  ok(oneHtml.includes("data:image/jpeg;base64,"), "the single-file report embeds its images");
  ok(fs.readdirSync(single).length === 1, "the single-file report needs nothing beside it");
}

function testCli() {
  describe("command line");
  const run = (args) => {
    try {
      const out = execFileSync(process.execPath, [path.join(here, "..", "bin", "drawdiff.js"), ...args], {
        encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
      });
      return { code: 0, out };
    } catch (e) {
      return { code: e.status, out: (e.stdout || "") + (e.stderr || "") };
    }
  };
  const outDir = path.join(OUT, "cli");
  const same = run([F("same-revA.pdf"), F("NE-2043-revA.pdf"), "-o", path.join(outDir, "same"), "-q", "--no-crops"]);
  ok(same.code === 0, "identical drawings exit 0", `exit ${same.code}`);
  ok(/No differences found/.test(same.out), "and say so");

  const diff = run([F("NE-2043-revA.pdf"), F("NE-2043-revB.pdf"), "-o", path.join(outDir, "diff"), "-q", "--no-crops"]);
  ok(diff.code === 1, "differing drawings exit 1", `exit ${diff.code}`);
  ok(/18 changes/.test(diff.out), "the summary counts them", diff.out.slice(0, 200));
  ok(fs.existsSync(path.join(outDir, "diff", "changes.json")), "changes.json is written");

  const missing = run(["nope.pdf", F("NE-2043-revB.pdf")]);
  ok(missing.code === 2, "a missing file exits 2", `exit ${missing.code}`);
  ok(/no such file/.test(missing.out), "with a plain message");

  const badOpt = run([F("NE-2043-revA.pdf"), F("NE-2043-revB.pdf"), "--align", "sideways"]);
  ok(badOpt.code === 2 && /--align must be/.test(badOpt.out), "a bad option is rejected clearly");

  const oneFile = run([F("NE-2043-revA.pdf")]);
  ok(oneFile.code === 2, "one file is not enough");

  const help = run(["--help"]);
  ok(help.code === 0 && /drawdiff <old\.pdf> <new\.pdf>/.test(help.out), "--help works");
}

async function main() {
  ensureFixtures();
  await testTextHelpers();
  await testRasterHelpers();
  await testMatching();
  await testIdentical();
  const r = await testRevisions();
  await testResized();
  await testRotated();
  await testScanned();
  await testAlignHelpers();
  await testPageSpec();
  await testTextOnlyMode();
  await testChangeOrder(ok, describe, r);
  await testReportAndPdf(r);
  testCli();

  process.stdout.write(`\n${passed} passed, ${failures.length} failed\n`);
  if (failures.length) {
    for (const f of failures) process.stdout.write(`  ✗ ${f}\n`);
    process.exit(1);
  }
}

main().catch((e) => {
  process.stderr.write(String(e && e.stack ? e.stack : e) + "\n");
  process.exit(1);
});
