#!/usr/bin/env node
/**
 * Drag-and-drop front end for people who would rather not open a terminal.
 *
 * Windows hands dropped files over in selection order, which is not the order
 * they were drawn in, so the two are sorted by the date in the file instead
 * and the choice is printed. If it guessed wrong, the message says how to say
 * which is which.
 */

import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, "..", "bin", "drawdiff.js");
const files = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const flags = process.argv.slice(2).filter((a) => a.startsWith("-"));

if (files.length !== 2) {
  process.stdout.write(
    "\ndrawdiff\n\n" +
      "Select BOTH revisions of the drawing and drag them onto this file together.\n" +
      "Or from a terminal:   drawdiff <old.pdf> <new.pdf>\n\n",
  );
  process.exit(2);
}

for (const f of files) {
  if (!fs.existsSync(f)) {
    process.stdout.write(`\nCannot find: ${f}\n`);
    process.exit(2);
  }
  if (!/\.pdf$/i.test(f)) {
    process.stdout.write(`\nNot a PDF: ${f}\n`);
    process.exit(2);
  }
}

const [a, b] = files.map((f) => ({ f, t: fs.statSync(f).mtimeMs }));
const [older, newer] = a.t <= b.t ? [a, b] : [b, a];

process.stdout.write(
  "\nComparing, oldest file first:\n" +
    `  old  ${path.basename(older.f)}   (${new Date(older.t).toLocaleDateString()})\n` +
    `  new  ${path.basename(newer.f)}   (${new Date(newer.t).toLocaleDateString()})\n` +
    "If that is the wrong way round, run drawdiff from a terminal with the old file first.\n\n",
);

const out = path.join(
  path.dirname(newer.f),
  "drawdiff-" + path.basename(newer.f).replace(/\.pdf$/i, ""),
);

const child = spawn(process.execPath, [cli, older.f, newer.f, "--out", out, "--open", ...flags], {
  stdio: "inherit",
});
child.on("exit", (code) => process.exit(code ?? 0));
