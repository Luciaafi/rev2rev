/**
 * The engine, in a thread of its own.
 *
 * Two jobs arrive here: compare two drawings, or write one of the outputs for
 * a comparison already on screen. Both are slow enough to freeze a window if
 * they ran on the main thread — an A0 sheet is sixty megapixels.
 *
 * engine/ is a copy of src/, put there by tools/build-desktop.js, so the app
 * and the command line tool run the same code.
 */

import fs from "fs";
import path from "path";
import { parentPort, workerData } from "worker_threads";

import { compare } from "./engine/compare.js";
import { checkChangeOrder } from "./engine/eco.js";
import { toCsv } from "./engine/csv.js";
import { folderAssets } from "./engine/assets.js";
import { writeReport } from "./engine/report.js";
import { writeMarkedPdf } from "./engine/annotate.js";
import { setLogSink } from "./engine/util.js";

const post = (m) => parentPort.postMessage(m);
setLogSink((e) => post({ type: "progress", ...e }));

const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" };

/**
 * Turn a result whose images are files next to the report into one whose
 * images are data URLs, so it can be written as a single file to email.
 * Cheaper than comparing again just to encode the same pictures twice.
 */
function inlineImages(result, dir) {
  const seen = new Map();
  const at = (ref) => {
    if (!ref || /^data:/.test(ref)) return ref;
    if (seen.has(ref)) return seen.get(ref);
    const file = path.join(dir, ref);
    if (!fs.existsSync(file)) return ref;
    const mime = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
    const url = `data:${mime};base64,${fs.readFileSync(file).toString("base64")}`;
    seen.set(ref, url);
    return url;
  };
  const copy = structuredClone(result);
  for (const s of copy.sheets) {
    if (s.image) {
      s.image.old = at(s.image.old);
      s.image.new = at(s.image.new);
      s.image.mask = at(s.image.mask);
    }
    for (const r of s.regions || []) {
      if (r.crops) {
        r.crops.before = at(r.crops.before);
        r.crops.after = at(r.crops.after);
      }
    }
  }
  return copy;
}

async function main() {
  const job = workerData;

  if (job.write) {
    // the report and the marked-up PDF are written into a folder, then moved
    const tmp = path.join(job.dir, "out-" + Date.now());
    fs.mkdirSync(tmp, { recursive: true });
    let made = null;
    if (job.write === "csv") {
      fs.writeFileSync(job.to, job.csv);
      made = job.to;
    } else if (job.write === "report") {
      made = await writeReport(inlineImages(job.result, job.dir), tmp, { single: true });
    } else if (job.write === "pdf") {
      made = await writeMarkedPdf(job.result, job.newFile, tmp);
    }
    if (made && made !== job.to) {
      fs.copyFileSync(made, job.to);
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    post({ type: "written", file: job.to });
    return;
  }

  const assets = folderAssets(job.outDir);
  const result = await compare(job.oldFile, job.newFile, job.options || {}, assets);
  if (job.changeOrder && job.changeOrder.trim()) checkChangeOrder(result, job.changeOrder, {});
  post({ type: "done", result, csv: toCsv(result) });
}

main().catch((e) => {
  post({ type: "error", message: e && e.message ? e.message : String(e) });
});
