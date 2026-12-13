/**
 * The app icon: two sheets of the same drawing, one behind the other, with the
 * one change between them marked. 512 px, which is what the Windows installer
 * builds every smaller size from.
 *
 *   node tools/make-icon.js
 */

import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const require = createRequire(import.meta.url);
const { createCanvas } = require("@napi-rs/canvas");
const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "..", "desktop", "build", "icon.png");

const S = 512;
const INK = "#2b2e3e";
const PAPER = "#f6f5f1";
const OLD = "#e0544e";
const NEW = "#45b5ff";
const BRAND = "#f1d302";

const canvas = createCanvas(S, S);
const c = canvas.getContext("2d");

function roundRect(x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

// background
c.fillStyle = INK;
roundRect(0, 0, S, S, 108);
c.fill();

// the previous revision, behind and to one side
c.save();
c.translate(96, 112);
c.fillStyle = "rgba(246,245,241,.22)";
roundRect(0, 0, 268, 196, 14);
c.fill();
c.strokeStyle = OLD;
c.lineWidth = 9;
roundRect(0, 0, 268, 196, 14);
c.stroke();
c.restore();

// the new revision, in front
c.save();
c.translate(156, 196);
c.fillStyle = PAPER;
roundRect(0, 0, 268, 196, 14);
c.fill();
c.strokeStyle = NEW;
c.lineWidth = 9;
roundRect(0, 0, 268, 196, 14);
c.stroke();

// a little drawing on it: a plate with two holes and a dimension line
c.strokeStyle = INK;
c.lineWidth = 7;
c.strokeRect(38, 50, 142, 84);
c.lineWidth = 6;
for (const cx of [74, 144]) {
  c.beginPath();
  c.arc(cx, 92, 17, 0, Math.PI * 2);
  c.stroke();
}
c.lineWidth = 5;
c.beginPath();
c.moveTo(38, 158);
c.lineTo(180, 158);
c.stroke();

// The revision triangle a checker looks for: the mark drawing offices put
// beside whatever changed at this issue, with the revision letter inside it.
const tx = 212;
const ty = 34;
const tw = 54;
const th = 48;
c.beginPath();
c.moveTo(tx, ty);
c.lineTo(tx + tw / 2, ty + th);
c.lineTo(tx - tw / 2, ty + th);
c.closePath();
c.fillStyle = BRAND;
c.fill();
c.lineWidth = 5;
c.strokeStyle = INK;
c.stroke();
c.fillStyle = INK;
c.font = "700 27px sans-serif";
c.textAlign = "center";
c.fillText("B", tx, ty + th - 8);
c.restore();

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, canvas.toBuffer("image/png"));
process.stdout.write(`icon written: ${out} (${S}×${S})\n`);
