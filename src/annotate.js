/**
 * The new revision with every change boxed and numbered, plus a change
 * schedule appended — for reviewers who would rather mark up a PDF in the
 * viewer they already use than open another tool.
 */

import fs from "fs";
import path from "path";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const COLOUR = {
  added: rgb(0.11, 0.63, 0.35),
  removed: rgb(0.86, 0.21, 0.18),
  modified: rgb(0.85, 0.58, 0.04),
};

// The built-in PDF fonts speak WinAnsi only, and drawing text is not worth
// embedding a Unicode font for. Arrows and the like get a plain equivalent;
// characters a drawing actually needs (Ø, ±, ", °) are already in WinAnsi.
const SUBSTITUTE = {
  "→": "->",
  "←": "<-",
  "⌀": "Ø",
  "∅": "Ø",
  "−": "-",
  "‐": "-",
  "‑": "-",
  " ": " ",
  "′": "'",
  "″": '"',
  "≤": "<=",
  "≥": ">=",
  "×": "x",
};
const CP1252_HIGH = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152,
  0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a,
  0x0153, 0x017e, 0x0178,
]);

function safe(text) {
  let out = "";
  for (const ch of String(text ?? "")) {
    if (SUBSTITUTE[ch] !== undefined) {
      out += SUBSTITUTE[ch];
      continue;
    }
    const c = ch.codePointAt(0);
    if (c === 9 || c === 10 || c === 13) out += " ";
    else if (c >= 32 && c <= 126) out += ch;
    else if (c >= 160 && c <= 255) out += ch;
    else if (CP1252_HIGH.has(c)) out += ch;
    else out += "?";
  }
  return out;
}

export async function writeMarkedPdf(result, newFile, outDir) {
  const bytes = fs.readFileSync(newFile);
  const doc = await PDFDocument.load(bytes);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages = doc.getPages();

  for (const sheet of result.sheets) {
    if (!sheet.newPage || !sheet.regions) continue;
    const page = pages[sheet.newPage - 1];
    if (!page) continue;
    for (const r of sheet.regions) {
      if (!r.rectPt) continue;
      const [x0, y0, x1, y1] = r.rectPt;
      const colour = COLOUR[r.type] || COLOUR.modified;
      const pad = 3;
      page.drawRectangle({
        x: x0 - pad,
        y: y0 - pad,
        width: x1 - x0 + pad * 2,
        height: y1 - y0 + pad * 2,
        borderColor: colour,
        borderWidth: 1,
      });
      const label = String(r.n);
      const size = 7;
      const w = font.widthOfTextAtSize(label, size) + 4;
      page.drawRectangle({
        x: x0 - pad,
        y: y1 + pad,
        width: w,
        height: size + 3,
        color: colour,
      });
      page.drawText(safe(label), {
        x: x0 - pad + 2,
        y: y1 + pad + 2.5,
        size,
        font: bold,
        color: rgb(1, 1, 1),
      });
    }
  }

  // change schedule
  const rows = [];
  for (const s of result.sheets) {
    if (s.status === "added") rows.push([s.label, "—", "sheet", "added in this revision"]);
    else if (s.status === "removed") rows.push([s.label, "—", "sheet", "dropped since the last revision"]);
    for (const r of s.regions || []) rows.push([s.label, String(r.n), `${r.type} · ${r.category}`, r.summary]);
  }
  let page = null;
  let y = 0;
  const A4 = [595.28, 841.89];
  const margin = 42;
  const newPage = () => {
    page = doc.addPage(A4);
    y = A4[1] - margin;
    page.drawText(safe("Schedule of changes"), { x: margin, y, size: 14, font: bold });
    y -= 16;
    page.drawText(
      safe(`${path.basename(result.old.file)}  →  ${path.basename(result.new.file)}`),
      { x: margin, y, size: 8, font, color: rgb(0.35, 0.35, 0.35) },
    );
    y -= 10;
    page.drawText(
      safe(result.totals.changes + " change(s) - compared at " + result.options.dpi + " dpi - " + new Date(result.generated).toLocaleString()),
      { x: margin, y, size: 8, font, color: rgb(0.35, 0.35, 0.35) },
    );
    y -= 18;
  };
  newPage();
  const wrap = (text, size, width) => {
    const words = safe(text).split(/\s+/);
    const lines = [];
    let line = "";
    for (const word of words) {
      const next = line ? line + " " + word : word;
      if (font.widthOfTextAtSize(next, size) > width && line) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    if (line) lines.push(line);
    return lines;
  };
  for (const [sheetName, n, kind, summary] of rows) {
    const lines = wrap(summary, 8, A4[0] - margin * 2 - 170);
    const need = Math.max(11, lines.length * 10 + 3);
    if (y - need < margin) newPage();
    page.drawText(safe(sheetName), { x: margin, y, size: 8, font });
    page.drawText(safe(n), { x: margin + 95, y, size: 8, font: bold });
    page.drawText(safe(kind), { x: margin + 115, y, size: 7.5, font, color: rgb(0.4, 0.4, 0.4) });
    lines.forEach((l, i) => {
      page.drawText(safe(l), { x: margin + 200, y: y - i * 10, size: 8, font });
    });
    y -= need;
  }

  const out = path.join(
    outDir,
    path.basename(newFile).replace(/\.pdf$/i, "") + "-marked.pdf",
  );
  fs.writeFileSync(out, await doc.save());
  return out;
}
