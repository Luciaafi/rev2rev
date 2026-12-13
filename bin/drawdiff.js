#!/usr/bin/env node
/**
 * drawdiff — compare two revisions of an engineering drawing, locally.
 *
 *   drawdiff old.pdf new.pdf [options]
 */

import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { compare, DEFAULTS } from "../src/compare.js";
import { folderAssets, inlineAssets } from "../src/assets.js";
import { writeReport } from "../src/report.js";
import { writeMarkedPdf } from "../src/annotate.js";
import { checkChangeOrder } from "../src/eco.js";
import { toCsv } from "../src/csv.js";
import { setQuiet, log, bold, dim, green, red, yellow, cyan, fmtBytes } from "../src/util.js";

const USAGE = `
${bold("drawdiff")} — see what changed between two revisions of a drawing, on your own machine.

  ${bold("drawdiff <old.pdf> <new.pdf>")} [options]

Output
  -o, --out <dir>        output folder (default: drawdiff-<old>-vs-<new>)
      --single           one self-contained HTML file instead of a folder
      --pdf              also write the new revision marked up with change boxes
      --open             open the report when it is finished
      --json <file>      write the change list somewhere else as well
      --csv <file>       write the was/is change table as CSV
                         (always written as changes.csv in the output folder)

Checking against a change order
      --change-order <f> a text file listing the changes that were asked for;
                         every difference not on the list is flagged
      --eco-threshold <n> how close a match has to be, 0-1, default 0.3
      --eco-strict       also hold the title block and revision table to the
                         change order (off by default: they change every issue)
  -q, --quiet            only print the summary

Comparison
      --dpi <n>          raster resolution, default ${DEFAULTS.dpi} (200–300 for fine detail)
      --tolerance <px>   ignore shifts up to this many pixels, default ${DEFAULTS.tolerance}
      --ink <0-255>      a pixel counts as ink below this grey level, default ${DEFAULTS.ink}
      --min-area <px>    ignore change blobs smaller than this, default ${DEFAULTS.minArea}
      --gap <px>         merge changes closer together than this, default ${DEFAULTS.gap}
      --align <mode>     auto | text | projection | none (default auto)
      --match <mode>     how sheets are paired: auto | index | text (default auto)
      --pages <spec>     compare specific pages: "3" or "2-5" or "1:1,2:4"
      --no-raster        text-only comparison: fast, finds changed notes and
                         dimensions, misses geometry
      --no-crops         skip the per-change before/after thumbnails
      --max-display <px> longest edge of the page images, default ${DEFAULTS.maxDisplay}
      --max-pixels <n>   most pixels to raster per page before the resolution
                         is lowered for that sheet, default ${DEFAULTS.maxPixels / 1e6} million
      --quality <1-100>  JPEG quality for page images, default ${DEFAULTS.quality}

Exit code is 0 when the drawings match, 1 when they differ, 2 on an error.
Nothing leaves your machine: no network calls, no temporary uploads.
`;

function parseArgs(argv) {
  const opts = { ...DEFAULTS };
  const files = [];
  let i = 0;
  const next = (flag) => {
    const v = argv[++i];
    if (v === undefined) throw new Error(`${flag} needs a value`);
    return v;
  };
  const num = (flag, lo, hi) => {
    const v = Number(next(flag));
    if (!isFinite(v) || v < lo || v > hi) throw new Error(`${flag} must be a number between ${lo} and ${hi}`);
    return v;
  };
  for (; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case "-h":
      case "--help":
        opts.help = true;
        break;
      case "-v":
      case "--version":
        opts.version = true;
        break;
      case "-o":
      case "--out":
        opts.out = next(a);
        break;
      case "--single":
        opts.single = true;
        break;
      case "--pdf":
        opts.markedPdf = true;
        break;
      case "--open":
        opts.open = true;
        break;
      case "--json":
        opts.jsonOut = next(a);
        break;
      case "--csv":
        opts.csvOut = next(a);
        break;
      case "--change-order":
      case "--eco":
        opts.changeOrder = next(a);
        break;
      case "--eco-threshold":
        opts.ecoThreshold = num(a, 0, 1);
        break;
      case "--eco-strict":
        opts.ecoStrict = true;
        break;
      case "-q":
      case "--quiet":
        opts.quiet = true;
        break;
      case "--dpi":
        opts.dpi = num(a, 36, 600);
        break;
      case "--tolerance":
        opts.tolerance = num(a, 0, 20);
        break;
      case "--ink":
        opts.ink = num(a, 1, 254);
        break;
      case "--min-area":
        opts.minArea = num(a, 1, 1e6);
        break;
      case "--gap":
        opts.gap = num(a, 0, 500);
        break;
      case "--max-regions":
        opts.maxRegions = num(a, 1, 5000);
        break;
      case "--max-crops":
        opts.maxCrops = num(a, 0, 1000);
        break;
      case "--max-pixels":
        opts.maxPixels = num(a, 1e6, 500e6);
        break;
      case "--max-display":
        opts.maxDisplay = num(a, 400, 10000);
        break;
      case "--quality":
        opts.quality = num(a, 1, 100);
        break;
      case "--align":
        opts.alignMode = next(a);
        if (!["auto", "text", "projection", "none"].includes(opts.alignMode))
          throw new Error("--align must be auto, text, projection or none");
        break;
      case "--match":
        opts.match = next(a);
        if (!["auto", "index", "text"].includes(opts.match))
          throw new Error("--match must be auto, index or text");
        break;
      case "--pages":
        opts.pages = next(a);
        break;
      case "--no-raster":
        opts.raster = false;
        break;
      case "--no-crops":
        opts.crops = false;
        break;
      default:
        if (a.startsWith("-")) throw new Error(`unknown option: ${a}`);
        files.push(a);
    }
  }
  return { opts, files };
}

function defaultOut(oldFile, newFile) {
  const base = (f) => path.basename(f).replace(/\.pdf$/i, "").replace(/[^\w.-]+/g, "_");
  return `drawdiff-${base(oldFile)}-vs-${base(newFile)}`;
}

function ecoSummary(result) {
  const eco = result.eco;
  if (!eco || !eco.provided) return [];
  const lines = ["", bold("Against the change order:")];
  const c = eco.counts;
  lines.push(
    `  ${green(String(c.listed))} change(s) are on the list` +
      (c.routine ? dim(`, ${c.routine} in the title block or revision table (not checked)`) : ""),
  );
  if (c.unlisted) {
    lines.push(`  ${red(bold(String(c.unlisted) + " change(s) are NOT on the change order:"))}`);
    for (const u of eco.unlisted.slice(0, 12)) {
      lines.push(`      ${u.sheet} #${u.n ?? "-"}  ${u.summary}`);
    }
    if (eco.unlisted.length > 12) lines.push(dim(`      … and ${eco.unlisted.length - 12} more`));
  } else {
    lines.push(`  ${green("Nothing changed that was not asked for.")}`);
  }
  if (c.notDone) {
    lines.push(`  ${yellow(String(c.notDone) + " item(s) on the change order were not found on the drawing:")}`);
    for (const i of eco.notDone.slice(0, 8)) lines.push(`      ${i.n}. ${i.text}`);
    if (eco.notDone.length > 8) lines.push(dim(`      … and ${eco.notDone.length - 8} more`));
  }
  return lines;
}

function summarise(result) {
  const t = result.totals;
  const lines = [];
  lines.push("");
  if (!t.changes && !t.sheetsAdded && !t.sheetsRemoved) {
    lines.push(green(bold("No differences found.")) + dim(` ${t.sheets} sheet(s) compared.`));
    return lines.join("\n");
  }
  lines.push(
    bold(`${t.changes} change${t.changes === 1 ? "" : "s"}`) +
      ` across ${t.sheetsChanged} of ${t.sheets} sheet${t.sheets === 1 ? "" : "s"}` +
      dim(` — ${green(String(t.added) + " added")}, ${red(String(t.removed) + " removed")}, ${yellow(String(t.modified) + " modified")}`),
  );
  if (t.sheetsAdded) lines.push(`  ${green("+")} ${t.sheetsAdded} sheet(s) only in the new revision`);
  if (t.sheetsRemoved) lines.push(`  ${red("-")} ${t.sheetsRemoved} sheet(s) only in the old revision`);
  for (const s of result.sheets) {
    if (s.status === "added") {
      lines.push(`  ${green("+ " + s.label)} ${dim("new sheet")}`);
      continue;
    }
    if (s.status === "removed") {
      lines.push(`  ${red("- " + s.label)} ${dim("sheet dropped")}`);
      continue;
    }
    if (!s.regions.length) {
      lines.push(`  ${dim("= " + s.label + "  no changes")}`);
      continue;
    }
    const byCat = {};
    for (const r of s.regions) byCat[r.category] = (byCat[r.category] || 0) + 1;
    const cats = Object.entries(byCat)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${v} ${k}`)
      .join(", ");
    lines.push(`  ${cyan("~ " + s.label)}  ${s.regions.length} change(s) ${dim("(" + cats + ")")}`);
    const notable = s.regions.filter((r) => r.events.length).slice(0, 4);
    for (const r of notable) lines.push(dim(`      ${r.n}. ${r.summary}`));
  }
  lines.push(...ecoSummary(result));
  return lines.join("\n");
}

function openFile(file) {
  if (process.platform === "win32") spawn("cmd", ["/c", "start", "", file], { detached: true, stdio: "ignore" }).unref();
  else if (process.platform === "darwin") spawn("open", [file], { detached: true, stdio: "ignore" }).unref();
  else spawn("xdg-open", [file], { detached: true, stdio: "ignore" }).unref();
}

async function main() {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(red("drawdiff: " + e.message) + "\n");
    process.exit(2);
  }
  const { opts, files } = parsed;
  if (opts.version) {
    const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    process.stdout.write(pkg.version + "\n");
    return 0;
  }
  if (opts.help || files.length === 0) {
    process.stdout.write(USAGE);
    return files.length === 0 && !opts.help ? 2 : 0;
  }
  setQuiet(opts.quiet);

  if (files.length !== 2) {
    process.stderr.write(red("drawdiff: give exactly two PDF files (old then new)") + "\n");
    return 2;
  }
  const [oldFile, newFile] = files;
  for (const f of files) {
    if (!fs.existsSync(f)) {
      process.stderr.write(red(`drawdiff: no such file: ${f}`) + "\n");
      return 2;
    }
  }

  const outDir = path.resolve(opts.out || defaultOut(oldFile, newFile));
  fs.mkdirSync(outDir, { recursive: true });
  const assets = opts.single ? inlineAssets() : folderAssets(outDir);

  const t0 = Date.now();
  const result = await compare(oldFile, newFile, opts, assets);

  if (opts.changeOrder) {
    if (!fs.existsSync(opts.changeOrder)) {
      process.stderr.write(red(`drawdiff: no such change order file: ${opts.changeOrder}`) + "\n");
      return 2;
    }
    checkChangeOrder(result, fs.readFileSync(opts.changeOrder, "utf8"), {
      threshold: opts.ecoThreshold,
      ignoreRoutine: !opts.ecoStrict,
    });
  }

  const reportFile = await writeReport(result, outDir, { single: opts.single });
  const jsonFile = path.join(outDir, "changes.json");
  const json = JSON.stringify(result, (k, v) => (k === "crops" || k === "image" ? maybeStrip(v, opts) : v), 2);
  fs.writeFileSync(jsonFile, json);
  if (opts.jsonOut) fs.writeFileSync(opts.jsonOut, json);
  const csvFile = path.join(outDir, "changes.csv");
  fs.writeFileSync(csvFile, toCsv(result));
  if (opts.csvOut) fs.writeFileSync(opts.csvOut, toCsv(result));

  let pdfFile = null;
  if (opts.markedPdf) pdfFile = await writeMarkedPdf(result, newFile, outDir);

  // Results go to stdout so they can be piped or redirected; progress goes to
  // stderr and is what --quiet silences.
  const say = (s) => process.stdout.write(s + "\n");
  say(summarise(result));
  say("");
  say(`${bold("report")}  ${reportFile}`);
  say(`${dim("changes")} ${jsonFile}`);
  say(`${dim("table")}   ${csvFile}`);
  if (pdfFile) say(`${dim("marked")}  ${pdfFile}`);
  log(dim(`${fmtBytes(assets.bytes)} of images · ${((Date.now() - t0) / 1000).toFixed(1)}s`));

  if (opts.open) openFile(reportFile);
  return result.totals.changes || result.totals.sheetsAdded || result.totals.sheetsRemoved ? 1 : 0;
}

/** keep data URLs out of changes.json when everything is inlined */
function maybeStrip(v, opts) {
  if (!opts.single || !v || typeof v !== "object") return v;
  const out = Array.isArray(v) ? [] : {};
  for (const [k, val] of Object.entries(v)) {
    out[k] = typeof val === "string" && val.startsWith("data:") ? "<inline>" : val;
  }
  return out;
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    process.stderr.write(red("drawdiff: " + (e && e.stack ? e.stack : e)) + "\n");
    process.exit(2);
  });
