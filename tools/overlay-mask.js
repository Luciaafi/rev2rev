/**
 * Debugging aid: lay a run's change mask over the new sheet, with the region
 * numbers drawn on, so one picture shows what was reported and where.
 *
 *   node tools/overlay-mask.js <run dir> [sheet index] [out.png]
 */

import fs from "fs";
import path from "path";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { createCanvas, loadImage } = require("@napi-rs/canvas");

const dir = process.argv[2];
const si = Number(process.argv[3] || 0);
const out = process.argv[4] || path.join(dir, `overlay-${si + 1}.png`);

const result = JSON.parse(fs.readFileSync(path.join(dir, "changes.json"), "utf8"));
const sheet = result.sheets[si];
if (!sheet || !sheet.image) throw new Error("that sheet has no image");

const page = await loadImage(path.join(dir, sheet.image.new));
const mask = await loadImage(path.join(dir, sheet.image.mask));

const c = createCanvas(page.width, page.height);
const x = c.getContext("2d");
x.fillStyle = "#fff";
x.fillRect(0, 0, c.width, c.height);
x.drawImage(page, 0, 0);
x.globalAlpha = 0.45;
x.fillStyle = "#fff";
x.fillRect(0, 0, c.width, c.height);
x.globalAlpha = 1;
x.drawImage(mask, 0, 0);

const s = sheet.image.scale;
x.lineWidth = 2;
x.font = "700 20px sans-serif";
for (const r of sheet.regions) {
  x.strokeStyle = "#7d53de";
  x.strokeRect(r.box.x * s - 4, r.box.y * s - 4, r.box.w * s + 8, r.box.h * s + 8);
  const label = String(r.n);
  const w = x.measureText(label).width;
  x.fillStyle = "#7d53de";
  x.fillRect(r.box.x * s - 4, r.box.y * s - 28, w + 12, 24);
  x.fillStyle = "#fff";
  x.fillText(label, r.box.x * s + 2, r.box.y * s - 10);
}

fs.writeFileSync(out, c.toBuffer("image/png"));
process.stdout.write(`${out} (${c.width}×${c.height})\n`);
