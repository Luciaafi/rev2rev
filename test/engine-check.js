import { compare } from "../src/compare.js";
import { folderAssets } from "../src/assets.js";
import fs from "fs";

const out = "test/out/engine";
fs.mkdirSync(out, { recursive: true });
const assets = folderAssets(out);
const r = await compare("test/fixtures/NE-2043-revA.pdf", "test/fixtures/NE-2043-revB.pdf", {}, assets);

console.log("\n=== totals ===");
console.log(r.totals);
for (const s of r.sheets) {
  console.log(`\n=== ${s.label}  [${s.status}] old=${s.oldPage} new=${s.newPage} via ${s.how} ===`);
  console.log("  align:", JSON.stringify(s.align), "score", s.alignScore);
  console.log("  stats:", JSON.stringify(s.stats));
  console.log("  text :", JSON.stringify(s.text));
  for (const n of s.notices) console.log("  note :", n);
  for (const r2 of s.regions) {
    console.log(
      `  ${String(r2.n).padStart(2)}. [${r2.type}/${r2.category}] ${r2.mm.w}x${r2.mm.h}mm at ${r2.mm.x},${r2.mm.y}  ${r2.summary}`,
    );
  }
  if (s.textOnlyCount) console.log("  text-only changes:", s.textOnlyCount);
}
fs.writeFileSync("test/out/engine/result.json", JSON.stringify(r, null, 2));
