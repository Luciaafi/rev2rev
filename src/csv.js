/**
 * The change table as CSV — the "was / is" list that goes into a change
 * notice or an email to a supplier. Shared by the command line, the desktop
 * app and the web app so all three produce the same file.
 */

const cell = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(result) {
  const eco = result.eco && result.eco.provided;
  const head = [
    "sheet",
    "old page",
    "new page",
    "change",
    "type",
    "category",
    "was",
    "is",
    "description",
    "x mm",
    "y mm",
    "width mm",
    "height mm",
  ];
  if (eco) head.push("on change order", "change order item");
  const rows = [head];

  for (const sheet of result.sheets) {
    if (sheet.status === "added" || sheet.status === "removed") {
      const row = [
        sheet.label,
        sheet.oldPage ?? "",
        sheet.newPage ?? "",
        "",
        sheet.status === "added" ? "sheet added" : "sheet removed",
        "sheet",
        sheet.status === "added" ? "" : "sheet present",
        sheet.status === "added" ? "sheet present" : "",
        sheet.status === "added"
          ? "This sheet is only in the new revision"
          : "This sheet was dropped since the old revision",
        "",
        "",
        "",
        "",
      ];
      if (eco) row.push(sheet.eco ? sheet.eco.status : "", "");
      rows.push(row);
    }
    for (const r of sheet.regions || []) {
      const changed = (r.events || []).filter((e) => e.type === "changed");
      const removed = (r.events || []).filter((e) => e.type === "removed");
      const added = (r.events || []).filter((e) => e.type === "added");
      const was = [...changed.map((e) => e.old), ...removed.map((e) => e.old)].filter(Boolean).join(" / ");
      const is = [...changed.map((e) => e.new), ...added.map((e) => e.new)].filter(Boolean).join(" / ");
      const row = [
        sheet.label,
        sheet.oldPage ?? "",
        sheet.newPage ?? "",
        r.n,
        r.type,
        r.category,
        was,
        is,
        r.summary,
        r.mm.x,
        r.mm.y,
        r.mm.w,
        r.mm.h,
      ];
      if (eco) {
        row.push(
          r.eco ? { listed: "yes", unlisted: "NO", routine: "routine" }[r.eco.status] || r.eco.status : "",
          r.eco && r.eco.item ? r.eco.item : "",
        );
      }
      rows.push(row);
    }
  }

  if (eco && result.eco.notDone.length) {
    rows.push([]);
    rows.push(["change order items with nothing found on the drawing"]);
    for (const i of result.eco.notDone) rows.push([`${i.n}`, i.text]);
  }

  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
