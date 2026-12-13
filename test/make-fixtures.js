/**
 * Builds two revisions of a synthetic engineering drawing, used by the tests.
 *
 *   node test/make-fixtures.js [outDir]
 *
 * Rev A -> Rev B carries the kinds of change a reviewer actually hunts for:
 *   sheet 1: a dimension value changed, a note deleted, a note reworded,
 *            a hole added, a hole removed, and the whole sheet nudged +3pt
 *            and scaled 0.998 (plot-settings drift that must NOT be reported)
 *   sheet 2: identical apart from the revision block (false-positive check)
 *   sheet 3: only in Rev B (added sheet)
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { PDFDocument, StandardFonts, rgb, degrees } from "pdf-lib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MM = 72 / 25.4;
const A3 = [420 * MM, 297 * MM];

function makeSheet(doc, fonts, spec) {
  const page = doc.addPage(A3);
  const { width, height } = page.getSize();
  const SW = 420 * MM;
  const SH = 297 * MM; // nominal sheet, in drawing units: the frame scales too
  const g = {
    page,
    dx: spec.dx || 0,
    dy: spec.dy || 0,
    s: spec.scale || 1,
    X(x) {
      return x * this.s + this.dx;
    },
    Y(y) {
      return y * this.s + this.dy;
    },
    S(v) {
      return v * this.s;
    },
  };

  const line = (x1, y1, x2, y2, thickness = 0.6, color = rgb(0, 0, 0)) =>
    page.drawLine({
      start: { x: g.X(x1), y: g.Y(y1) },
      end: { x: g.X(x2), y: g.Y(y2) },
      thickness: g.S(thickness),
      color,
    });
  const rect = (x, y, w, h, thickness = 0.6) =>
    page.drawRectangle({
      x: g.X(x),
      y: g.Y(y),
      width: g.S(w),
      height: g.S(h),
      borderWidth: g.S(thickness),
      borderColor: rgb(0, 0, 0),
    });
  const circle = (x, y, r, thickness = 0.6) =>
    page.drawCircle({
      x: g.X(x),
      y: g.Y(y),
      size: g.S(r),
      borderWidth: g.S(thickness),
      borderColor: rgb(0, 0, 0),
    });
  const text = (str, x, y, size = 7, font = fonts.regular, rotate = 0) =>
    page.drawText(str, {
      x: g.X(x),
      y: g.Y(y),
      size: g.S(size),
      font,
      color: rgb(0, 0, 0),
      rotate: degrees(rotate),
    });

  // --- sheet border and title block -------------------------------------
  rect(10 * MM, 10 * MM, SW - 20 * MM, SH - 20 * MM, 1.2);
  const tbX = SW - 20 * MM - 170 * MM;
  const tbY = 10 * MM;
  rect(tbX, tbY, 170 * MM, 40 * MM, 1.0);
  line(tbX, tbY + 28 * MM, tbX + 170 * MM, tbY + 28 * MM);
  line(tbX + 110 * MM, tbY, tbX + 110 * MM, tbY + 28 * MM);
  text("NORTHFIELD ENGINEERING LTD", tbX + 4 * MM, tbY + 32 * MM, 9, fonts.bold);
  text(spec.title, tbX + 4 * MM, tbY + 21 * MM, 10, fonts.bold);
  text(spec.subtitle, tbX + 4 * MM, tbY + 16 * MM, 7);
  text("DRAWING No.", tbX + 114 * MM, tbY + 22 * MM, 6);
  text(spec.number, tbX + 114 * MM, tbY + 16 * MM, 11, fonts.bold);
  text("SCALE  1:20", tbX + 114 * MM, tbY + 9 * MM, 7);
  text("MATERIAL  S275JR", tbX + 4 * MM, tbY + 9 * MM, 7);
  text("TOLERANCE  ISO 2768-mK", tbX + 4 * MM, tbY + 4 * MM, 7);
  text("REV", tbX + 114 * MM, tbY + 4 * MM, 6);
  text(spec.rev, tbX + 124 * MM, tbY + 4 * MM, 9, fonts.bold);
  text(spec.date, tbX + 136 * MM, tbY + 4 * MM, 7);

  // --- revision history block -------------------------------------------
  const rhX = SW - 20 * MM - 60 * MM;
  const rhY = SH - 20 * MM - 24 * MM;
  rect(rhX, rhY, 60 * MM, 24 * MM, 0.8);
  text("REV", rhX + 2 * MM, rhY + 19 * MM, 6, fonts.bold);
  text("DESCRIPTION", rhX + 12 * MM, rhY + 19 * MM, 6, fonts.bold);
  text("DATE", rhX + 48 * MM, rhY + 19 * MM, 6, fonts.bold);
  spec.revisions.forEach((r, i) => {
    const y = rhY + 14 * MM - i * 5 * MM;
    text(r[0], rhX + 2 * MM, y, 6);
    text(r[1], rhX + 12 * MM, y, 6);
    text(r[2], rhX + 48 * MM, y, 6);
  });

  // --- the drawing itself -------------------------------------------------
  if (spec.body) spec.body({ g, line, rect, circle, text, fonts, width, height });
  return page;
}

function bodySheet1(rev) {
  return ({ line, rect, circle, text, fonts }) => {
    const ox = 40 * MM;
    const oy = 120 * MM;
    const plateW = rev === "A" ? 120 : 125; // the dimension that changes
    const plateH = 80;

    // plate outline
    rect(ox, oy, plateW * MM, plateH * MM, 0.9);

    // bolt holes
    const holes = [
      [20, 20],
      [20, 60],
      [100, 20],
    ];
    if (rev === "B") holes.push([100, 60]); // hole added at rev B
    if (rev === "A") holes.push([60, 40]); // centre hole removed at rev B
    for (const [hx, hy] of holes) {
      circle(ox + hx * MM, oy + hy * MM, 6 * MM, 0.7);
      line(ox + (hx - 9) * MM, oy + hy * MM, ox + (hx + 9) * MM, oy + hy * MM, 0.3);
      line(ox + hx * MM, oy + (hy - 9) * MM, ox + hx * MM, oy + (hy + 9) * MM, 0.3);
    }

    // horizontal overall dimension
    const dimY = oy - 14 * MM;
    line(ox, dimY, ox + plateW * MM, dimY, 0.4);
    line(ox, dimY - 2 * MM, ox, dimY + 2 * MM, 0.4);
    line(ox + plateW * MM, dimY - 2 * MM, ox + plateW * MM, dimY + 2 * MM, 0.4);
    line(ox, oy, ox, dimY - 3 * MM, 0.3);
    line(ox + plateW * MM, oy, ox + plateW * MM, dimY - 3 * MM, 0.3);
    text(String(plateW * 10), ox + (plateW / 2 - 6) * MM, dimY + 2 * MM, 8);

    // vertical overall dimension
    const dimX = ox - 14 * MM;
    line(dimX, oy, dimX, oy + plateH * MM, 0.4);
    line(dimX - 2 * MM, oy, dimX + 2 * MM, oy, 0.4);
    line(dimX - 2 * MM, oy + plateH * MM, dimX + 2 * MM, oy + plateH * MM, 0.4);
    text("800", dimX - 10 * MM, oy + (plateH / 2) * MM, 8, fonts.regular, 90);

    // hole callouts
    text(rev === "A" ? "4 x Ø 24" : "4 x Ø 26", ox + 30 * MM, oy + 88 * MM, 8);
    if (rev === "B") text("Ø 20 THRU", ox + 104 * MM, oy + 68 * MM, 7);
    text("THK 12 ± 0.5", ox + plateW * MM + 6 * MM, oy + 40 * MM, 8);

    // section mark
    text("SECTION A-A", ox + 10 * MM, oy - 30 * MM, 9, fonts.bold);

    // notes block
    const nx = 230 * MM;
    const ny = 190 * MM;
    text("NOTES:", nx, ny, 9, fonts.bold);
    const notesA = [
      "1.  ALL DIMENSIONS IN MILLIMETRES UNLESS NOTED OTHERWISE.",
      "2.  REMOVE ALL SHARP EDGES AND BURRS.",
      "3.  WELDS TO BE 6mm FILLET ALL ROUND TO BS EN ISO 5817 LEVEL C.",
      "4.  HOT DIP GALVANISE TO BS EN ISO 1461 AFTER FABRICATION.",
      "5.  DO NOT SCALE FROM THIS DRAWING.",
    ];
    const notesB = [
      "1.  ALL DIMENSIONS IN MILLIMETRES UNLESS NOTED OTHERWISE.",
      "2.  REMOVE ALL SHARP EDGES AND BURRS.",
      // note 3 (welds) deleted at rev B
      "3.  HOT DIP GALVANISE TO BS EN ISO 1461 AFTER FABRICATION.",
      "4.  DO NOT SCALE FROM THIS DRAWING. REPORT ANY DISCREPANCY.",
    ];
    (rev === "A" ? notesA : notesB).forEach((n, i) => {
      text(n, nx, ny - (i + 1) * 6 * MM, 7);
    });
  };
}

function bodySheet2() {
  return ({ line, rect, circle, text, fonts }) => {
    const ox = 60 * MM;
    const oy = 110 * MM;
    rect(ox, oy, 90 * MM, 90 * MM, 0.9);
    circle(ox + 45 * MM, oy + 45 * MM, 30 * MM, 0.9);
    circle(ox + 45 * MM, oy + 45 * MM, 14 * MM, 0.7);
    text("Ø 600", ox + 36 * MM, oy + 48 * MM, 8);
    text("DETAIL B  (1:5)", ox, oy - 12 * MM, 9, fonts.bold);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      circle(ox + 45 * MM + Math.cos(a) * 22 * MM, oy + 45 * MM + Math.sin(a) * 22 * MM, 3 * MM, 0.5);
    }
    text("8 x Ø 12 EQUISPACED ON 440 PCD", ox + 100 * MM, oy + 45 * MM, 7);
  };
}

function bodySheet3() {
  return ({ rect, text, fonts, line }) => {
    const ox = 50 * MM;
    const oy = 120 * MM;
    rect(ox, oy, 150 * MM, 70 * MM, 0.9);
    line(ox, oy + 35 * MM, ox + 150 * MM, oy + 35 * MM, 0.4);
    text("BRACKET SCHEDULE", ox, oy + 76 * MM, 10, fonts.bold);
    text("MARK   QTY   LENGTH   NOTE", ox + 4 * MM, oy + 40 * MM, 7, fonts.bold);
    text("BR-01    4      450      GALVANISED", ox + 4 * MM, oy + 28 * MM, 7);
    text("BR-02    2      620      GALVANISED", ox + 4 * MM, oy + 20 * MM, 7);
    text("BR-03    6      300      PAINT TO SPEC", ox + 4 * MM, oy + 12 * MM, 7);
  };
}

async function build(rev, outFile) {
  const doc = await PDFDocument.create();
  const fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
  };
  const revisionsA = [["A", "FIRST ISSUE FOR COMMENT", "14.10.26"]];
  const revisionsB = [
    ["A", "FIRST ISSUE FOR COMMENT", "14.10.26"],
    ["B", "PLATE WIDTH REVISED, HOLES", "28.11.26"],
  ];
  const revisions = rev === "A" ? revisionsA : revisionsB;
  const date = rev === "A" ? "14.10.2026" : "28.11.2026";

  makeSheet(doc, fonts, {
    title: "BASE PLATE ASSEMBLY",
    subtitle: "GENERAL ARRANGEMENT",
    number: "NE-2043-001",
    rev,
    date,
    revisions,
    // rev B is plotted 3pt off and 0.2% small: alignment must absorb this
    dx: rev === "B" ? 3 : 0,
    dy: rev === "B" ? -3 : 0,
    scale: rev === "B" ? 0.998 : 1,
    body: bodySheet1(rev),
  });

  makeSheet(doc, fonts, {
    title: "BASE PLATE ASSEMBLY",
    subtitle: "DETAILS AND SECTIONS",
    number: "NE-2043-002",
    rev,
    date,
    revisions,
    body: bodySheet2(),
  });

  if (rev === "B") {
    makeSheet(doc, fonts, {
      title: "BASE PLATE ASSEMBLY",
      subtitle: "BRACKET SCHEDULE",
      number: "NE-2043-003",
      rev,
      date,
      revisions,
      body: bodySheet3(),
    });
  }

  fs.writeFileSync(outFile, await doc.save());
  return outFile;
}

async function main() {
  const outDir = process.argv[2] || path.join(__dirname, "fixtures");
  fs.mkdirSync(outDir, { recursive: true });
  const a = await build("A", path.join(outDir, "NE-2043-revA.pdf"));
  const b = await build("B", path.join(outDir, "NE-2043-revB.pdf"));
  console.log("wrote", a);
  console.log("wrote", b);
}

await main();
export { build };
