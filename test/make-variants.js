/**
 * Awkward versions of the fixture drawings, for the tests:
 *   scan-rev{A,B}.pdf   page rasterised and re-wrapped: no text layer at all,
 *                       like a drawing that came back as a scan
 *   rot-revB.pdf        same content on a page with /Rotate 90
 *   a4-revB.pdf         the same drawing plotted to a smaller sheet
 *   same-revA.pdf       a byte-identical re-save, which must show no changes
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { PDFDocument, degrees } from "pdf-lib";
import { openPdf, rasterise, createCanvas } from "../src/render.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(__dirname, "fixtures");

/** Render every page to an image and wrap it back up as a PDF. */
async function scanned(src, out, { dpi = 150, noise = 6 } = {}) {
  const doc = await openPdf(src);
  const pdf = await PDFDocument.create();
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.page(i);
    const ras = await rasterise(page, dpi);
    const canvas = createCanvas(ras.w, ras.h);
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(ras.w, ras.h);
    for (let p = 0, j = 0; p < ras.gray.length; p++, j += 4) {
      // a little sensor noise and a slight grey cast, as a scan would have
      const n = (Math.sin(p * 12.9898) * 43758.5453) % 1;
      const v = Math.max(0, Math.min(255, ras.gray[p] - 6 + n * noise));
      img.data[j] = img.data[j + 1] = img.data[j + 2] = v;
      img.data[j + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const jpg = await pdf.embedJpg(canvas.toBuffer("image/jpeg", 85));
    const pg = pdf.addPage([ras.sizePt.w, ras.sizePt.h]);
    pg.drawImage(jpg, { x: 0, y: 0, width: ras.sizePt.w, height: ras.sizePt.h });
  }
  await doc.close();
  fs.writeFileSync(out, await pdf.save());
  return out;
}

async function rotated(src, out, angle = 90) {
  const pdf = await PDFDocument.load(fs.readFileSync(src));
  for (const p of pdf.getPages()) p.setRotation(degrees(angle));
  fs.writeFileSync(out, await pdf.save());
  return out;
}

/** Re-plot the same content onto a smaller sheet (A3 -> A4). */
async function resized(src, out, factor = 0.7071) {
  const srcDoc = await PDFDocument.load(fs.readFileSync(src));
  const pdf = await PDFDocument.create();
  for (let i = 0; i < srcDoc.getPageCount(); i++) {
    const [embedded] = await pdf.embedPdf(srcDoc, [i]);
    const { width, height } = srcDoc.getPage(i).getSize();
    const page = pdf.addPage([width * factor, height * factor]);
    page.drawPage(embedded, { x: 0, y: 0, xScale: factor, yScale: factor });
  }
  fs.writeFileSync(out, await pdf.save());
  return out;
}

async function resave(src, out) {
  const pdf = await PDFDocument.load(fs.readFileSync(src));
  fs.writeFileSync(out, await pdf.save());
  return out;
}

const A = path.join(dir, "NE-2043-revA.pdf");
const B = path.join(dir, "NE-2043-revB.pdf");
const made = [
  await scanned(A, path.join(dir, "scan-revA.pdf")),
  await scanned(B, path.join(dir, "scan-revB.pdf")),
  await rotated(B, path.join(dir, "rot-revB.pdf")),
  await resized(B, path.join(dir, "a4-revB.pdf")),
  await resave(A, path.join(dir, "same-revA.pdf")),
];
for (const f of made) console.log("wrote", path.basename(f), fs.statSync(f).size, "bytes");
