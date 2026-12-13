/**
 * Cases for the change-order check and the CSV table. Kept out of run-tests.js
 * so the parsing cases, which need no PDFs, stay readable.
 */

import { parseChangeOrder, checkChangeOrder } from "../src/eco.js";
import { toCsv } from "../src/csv.js";

const ORDER = `ECO-4412: changes requested for NE-2043

1. Increase base plate width from 1200 to 1250
2. Add a Ø20 through hole at the right hand end
3. Delete the welding note (BS EN ISO 5817)
4. Open out the four bolt holes to Ø26
5. Add a bracket schedule sheet
`;

/**
 * @param {(cond:boolean,label:string,detail?:string)=>void} ok
 * @param {(name:string)=>void} describe
 * @param {object} result  a compare() result for rev A -> rev B
 */
export async function testChangeOrder(ok, describe, result) {
  describe("reading a change order");
  const items = parseChangeOrder(ORDER);
  ok(items.length === 5, "the ECO title line is not read as a change", items.map((i) => i.text).join(" | "));
  ok(items[0].text.startsWith("Increase"), "numbering and bullets are stripped", items[0].text);
  ok(items[0].numbers.includes(1200) && items[0].numbers.includes(1250), "numbers are pulled out of the prose");
  ok(items[1].intent === "added", "'Add a ...' reads as an addition", String(items[1].intent));
  ok(items[2].intent === "removed", "'Delete the ...' reads as a removal", String(items[2].intent));
  ok(items[3].intent === "modified", "'Open out ...' reads as a change", String(items[3].intent));
  ok(
    parseChangeOrder("ECO-9: increase the plate width").length === 1,
    "a one-line order written on the title line is still a change",
  );
  ok(parseChangeOrder("CHANGES:\n\n- Add a hole").length === 1, "a heading on its own is skipped");
  ok(
    !parseChangeOrder(ORDER).some((i) => i.tokens.includes("ne-")),
    "a drawing number does not leave a word fragment behind",
  );

  describe("checking the drawing against the change order");
  const r = structuredClone(result);
  const eco = checkChangeOrder(r, ORDER);
  ok(eco.counts.items === 5, "every item is carried into the summary");
  ok(eco.counts.notDone === 0, "all five requested changes are found on the drawing",
    eco.notDone.map((i) => i.text).join(" | "));
  ok(eco.items[0].matches.some((m) => /“1200” → “1250”/.test(m.summary)),
    "the width change is filed under the item that asked for it",
    JSON.stringify(eco.items[0].matches));
  ok(eco.items[4].matches.some((m) => /sheet NE-2043-003 added/.test(m.summary)),
    "the new sheet is filed under 'add a bracket schedule sheet'",
    JSON.stringify(eco.items[4].matches));

  ok(eco.counts.routine === 10, "title-block and revision rows are set aside, not flagged",
    String(eco.counts.routine));
  ok(eco.unlisted.every((u) => u.category !== "revision" && u.category !== "title block"),
    "nothing routine reaches the unauthorised list");
  ok(eco.unlisted.some((u) => /line work removed \(18 × 18 mm\)/.test(u.summary)),
    "the hole nobody asked to delete is flagged as unauthorised",
    eco.unlisted.map((u) => u.summary).join(" | "));

  const s1 = r.sheets.find((s) => s.newPage === 1);
  ok(s1.regions.every((x) => x.eco && x.eco.status), "every change carries its change-order verdict");
  ok(s1.regions.some((x) => x.eco.status === "listed") && s1.regions.some((x) => x.eco.status === "unlisted"),
    "both verdicts appear on the changed sheet");

  describe("holding the title block to the change order as well");
  const strict = checkChangeOrder(structuredClone(result), ORDER, { ignoreRoutine: false });
  ok(strict.counts.routine === 0, "--eco-strict stops setting the revision table aside");
  ok(strict.counts.unlisted > eco.counts.unlisted, "and the revision rows then show up as unlisted",
    `${strict.counts.unlisted} vs ${eco.counts.unlisted}`);

  describe("a change order nothing on the drawing answers");
  const miss = checkChangeOrder(structuredClone(result), "1. Fit a drain plug to the sump", {});
  ok(miss.counts.notDone === 1, "an item with no matching change is reported as not done");
  ok(miss.counts.listed === 0, "and nothing is credited to it");

  describe("the was/is table");
  const rows = toCsv(r).trim().split(/\r?\n/);
  const header = rows[0].split(",");
  ok(header[0] === "sheet" && header.includes("was") && header.includes("is"),
    "the header names the was/is columns", rows[0]);
  ok(header.includes("on change order"), "the change-order verdict is a column when an ECO was given");
  const widthRow = rows.find((l) => /1200/.test(l) && /1250/.test(l));
  ok(!!widthRow, "the width change has a row with both values", rows.slice(1, 4).join("\n"));
  ok(/"[^"]*,[^"]*"/.test(toCsv(r)) || !/[^,]*,,/.test(widthRow || ""), "fields are quoted where they need to be");
  ok(rows.length - 1 >= 18, "every change gets a row", `${rows.length - 1} rows`);

  const plain = toCsv(structuredClone(result));
  ok(!plain.split(/\r?\n/)[0].includes("on change order"),
    "without a change order the verdict columns are left out", plain.split(/\r?\n/)[0]);
  return eco;
}
