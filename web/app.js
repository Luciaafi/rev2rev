/**
 * The page: picking files, running the comparison, and the sheet viewer.
 *
 * One interface, two hosts. In a browser the comparison runs in a Web Worker
 * from engine/, which is the same code the command line tool runs, and the
 * results can be copied out. In the desktop app, window.rev2rev is there
 * instead: the comparison runs in the Node engine behind it, files are chosen
 * through the system dialog, and the report, the marked-up PDF and the table
 * can be saved to disk. Neither host sends a drawing anywhere.
 */

import { EXAMPLE } from "./example.js";

/** The desktop bridge, when the page is running inside the app. */
const native = typeof window !== "undefined" && window.rev2rev ? window.rev2rev : null;

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) =>
  String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// ---------------------------------------------------------------- theme ----
const root = document.documentElement;
try {
  // drawdiff.theme is what the first published version wrote
  const saved = localStorage.getItem("rev2rev.theme") || localStorage.getItem("drawdiff.theme");
  if (saved === "dark" || saved === "light") root.dataset.theme = saved;
} catch {
  /* private browsing */
}
$("#theme").onclick = () => {
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const now = root.dataset.theme || (dark ? "dark" : "light");
  root.dataset.theme = now === "dark" ? "light" : "dark";
  try {
    localStorage.setItem("rev2rev.theme", root.dataset.theme);
  } catch {
    /* ignore */
  }
  palette = null;
  tints = null;
  draw();
};

// ----------------------------------------------------------------- files ---
const chosen = { old: null, new: null };

function setFile(slot, file) {
  chosen[slot] = file;
  const card = $(slot === "old" ? "#dropOld" : "#dropNew");
  card.classList.toggle("filled", !!file);
  card.querySelector(".file").textContent = file ? file.name : "";
  $("#go").disabled = !(chosen.old && chosen.new);
}

function isPdf(f) {
  return f && (f.type === "application/pdf" || /\.pdf$/i.test(f.name));
}

$("#fileOld").onchange = (e) => setFile("old", e.target.files[0] || null);
$("#fileNew").onchange = (e) => setFile("new", e.target.files[0] || null);

for (const [id, slot] of [["#dropOld", "old"], ["#dropNew", "new"]]) {
  const el = $(id);
  el.addEventListener("dragover", (e) => {
    e.preventDefault();
    el.classList.add("over");
  });
  el.addEventListener("dragleave", () => el.classList.remove("over"));
  el.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove("over");
    const f = [...e.dataTransfer.files].filter(isPdf)[0];
    if (f) setFile(slot, f);
  });
}

// Two PDFs dropped anywhere: the older file is taken as the previous revision,
// which is right far more often than not, and both names are shown so a wrong
// guess is obvious.
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => {
  const pdfs = [...e.dataTransfer.files].filter(isPdf);
  if (!pdfs.length) return;
  e.preventDefault();
  show("setup");
  if (pdfs.length >= 2) {
    const [a, b] = pdfs.slice(0, 2).sort((x, y) => x.lastModified - y.lastModified);
    setFile("old", a);
    setFile("new", b);
    $("#setupNote").textContent = `Taking ${a.name} as the previous revision, because it is the older file. Swap them above if that is wrong.`;
  } else {
    setFile(chosen.old ? "new" : "old", pdfs[0]);
  }
});

// ----------------------------------------------------------------- views ---
function show(which) {
  $("#setup").hidden = which !== "setup";
  $("#progress").classList.toggle("on", which === "progress");
  $("#results").classList.toggle("on", which === "results");
  // On the website the tool sits in the hero of a page you scroll. Once a
  // comparison is running it wants the whole window, so the marketing sections
  // below it stand down until you come back to the start.
  document.body.classList.toggle("app-on", which !== "setup");
}

function plog(line, strong) {
  const el = document.createElement("div");
  el.innerHTML = strong ? `<b>${esc(line)}</b>` : esc(line);
  $("#plog").append(el);
  $("#plog").scrollTop = $("#plog").scrollHeight;
}

// ------------------------------------------------------------- comparing ---
let worker = null;
let urls = [];
let D = null; // the comparison result on screen
let isExample = false;

function bytesOf(file) {
  return file.arrayBuffer().then((b) => ({ name: file.name, bytes: new Uint8Array(b) }));
}

function failed(message, hint) {
  show("setup");
  $("#setupNote").innerHTML =
    `<span class="err">That did not work: ${esc(message)}</span><br>` +
    (hint || "If the file is a scan or came out of an unusual plotter, try the quick look setting first.");
}

async function run(oldInput, newInput, label, example) {
  isExample = !!example;
  show("progress");
  $("#plog").innerHTML = "";
  $("#pwhat").textContent = label || "Comparing the drawings";
  for (const u of urls) URL.revokeObjectURL(u);
  urls = [];

  // In the desktop app the Node engine does the work, in its own thread, and
  // hands back images already written to a scratch folder.
  if (native) {
    try {
      const m = await native.compare({
        old: oldInput,
        new: newInput,
        options: { dpi: +$("#dpi").value },
        changeOrder: $("#eco").value,
      });
      present(m);
    } catch (e) {
      failed(e && e.message ? e.message : String(e));
    }
    return;
  }

  if (worker) worker.terminate();
  worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });

  const order = $("#eco").value;
  worker.onmessage = (ev) => {
    const m = ev.data;
    if (m.type === "progress") {
      if (m.kind === "step") plog(m.text + " …");
      else if (m.kind === "done") plog("✓ " + m.text, true);
      else plog(m.text);
    } else if (m.type === "done") {
      worker.terminate();
      worker = null;
      present(m);
    } else if (m.type === "error") {
      worker.terminate();
      worker = null;
      failed(m.message);
    }
  };
  worker.onerror = (e) => {
    failed(e.message || "the comparison could not start", "Reload the page and try again.");
  };

  worker.postMessage({
    id: 1,
    oldFile: oldInput,
    newFile: newInput,
    options: { dpi: +$("#dpi").value, quiet: true },
    changeOrder: order,
  });
}

$("#go").onclick = async () => {
  if (!(chosen.old && chosen.new)) return;
  // the desktop engine reads from disk, so it wants the path, not the bytes
  if (native) return run(pathOf(chosen.old), pathOf(chosen.new));
  run(await bytesOf(chosen.old), await bytesOf(chosen.new));
};

/** What the desktop host needs to open a file the viewer picked or dropped. */
function pathOf(file) {
  const p = file.path || (native.pathFor ? native.pathFor(file) : null);
  return { name: file.name, path: p };
}
$("#restart").onclick = () => {
  show("setup");
  isExample = false;
  $("#setupNote").textContent = "Two PDFs of the same drawing, at two revisions.";
};

function fromBase64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function loadExample() {
  $("#eco").value = EXAMPLE.order;
  $("#ecoPanel").open = true;
  setFile("old", null);
  setFile("new", null);
  $("#dropOld").querySelector(".file").textContent = EXAMPLE.old.name;
  $("#dropNew").querySelector(".file").textContent = EXAMPLE.new.name;
  const pair = native
    ? await native.example()
    : [
        { name: EXAMPLE.old.name, bytes: fromBase64(EXAMPLE.old.b64) },
        { name: EXAMPLE.new.name, bytes: fromBase64(EXAMPLE.new.b64) },
      ];
  return run(pair[0], pair[1], "Comparing the example drawing", true);
}
$("#demo").onclick = loadExample;

// The desktop app opens files through the system dialog as well as by drop.
if (native) {
  for (const [id, slot] of [["#dropOld", "old"], ["#dropNew", "new"]]) {
    const el = $(id);
    el.querySelector("input[type=file]").remove();
    el.querySelector(".hint").textContent = "Drop a PDF, or click to browse";
    el.style.cursor = "pointer";
    el.onclick = async () => {
      const f = await native.pick(slot === "old" ? "Previous revision" : "New revision");
      if (f) setFile(slot, f);
    };
  }
  native.onMenu((what) => {
    if (what === "example") loadExample();
    else if (what === "open-old") $("#dropOld").click();
    else if (what === "open-new") $("#dropNew").click();
    else if (what === "compare") $("#go").click();
    else if (what.startsWith("save-")) save(what.slice(5));
  });
}

// --------------------------------------------------------------- results ---
let sheets = [];
let si = 0;
let sel = null;
let mode = "changes";
let swipe = 0.5;
let view = { k: 1, x: 0, y: 0 };
const filters = { cats: new Set() };
const imgs = {};
let tints = null;
let palette = null;

const cv = $("#cv");
const ctx = cv.getContext("2d");

function sheet() {
  return sheets[si] || { regions: [] };
}

function colours() {
  if (palette) return palette;
  const s = getComputedStyle(root);
  const v = (n, f) => (s.getPropertyValue(n) || f).trim() || f;
  palette = {
    bg: v("--canvas-bg", "#e9e7e0"),
    accent: v("--accent", "#7d53de"),
    add: v("--add", "#2ea05a"),
    del: v("--del", "#e0544e"),
    mod: v("--mod", "#c98a07"),
    sky: v("--sky", "#45b5ff"),
  };
  return palette;
}

function present(m) {
  D = m.result;
  D.csv = m.csv;
  sheets = D.sheets;
  si = Math.max(0, sheets.findIndex((s) => (s.regions || []).length));
  if (si < 0) si = 0;
  sel = null;
  filters.cats.clear();
  for (const k of Object.keys(imgs)) delete imgs[k];

  // In the browser the worker hands back the images as Blobs under a key; in
  // the desktop app they are already files, and the reference is their URL.
  const map = {};
  for (const [key, blob] of Object.entries(m.blobs || {})) {
    const u = URL.createObjectURL(blob);
    urls.push(u);
    map[key] = u;
  }
  const at = (ref) => (ref ? (m.blobs ? map[ref] : ref) : null);
  for (const s of sheets) {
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

  renderHead();
  renderBanner();
  renderSheets();
  show("results");
  showSheet();
}

function renderHead() {
  const t = D.totals;
  $("#files").innerHTML =
    (isExample ? '<span class="pill">Worked example</span>' : "") +
    `<b>${esc(D.old.name)}</b> &rarr; <b>${esc(D.new.name)}</b>` +
    `<span>&middot; ${D.options.dpi} dpi</span>`;
  const tiles = [
    { n: t.changes, l: t.changes === 1 ? "change" : "changes", cls: t.changes ? "" : "good" },
    { n: t.sheets, l: t.sheets === 1 ? "sheet" : "sheets", cls: "" },
  ];
  if (t.sheetsAdded) tiles.push({ n: t.sheetsAdded, l: t.sheetsAdded === 1 ? "new sheet" : "new sheets", cls: "" });
  if (t.sheetsRemoved) tiles.push({ n: t.sheetsRemoved, l: t.sheetsRemoved === 1 ? "sheet dropped" : "sheets dropped", cls: "" });
  if (D.eco) {
    tiles.push({
      n: D.eco.counts.unlisted,
      l: "not on the order",
      cls: D.eco.counts.unlisted ? "alarm" : "good",
    });
  }
  $("#tiles").innerHTML = tiles
    .map((x) => `<div class="tile ${x.cls}"><span class="n tnum">${x.n}</span><span class="l">${esc(x.l)}</span></div>`)
    .join("");
}

function renderBanner() {
  const b = $("#banner");
  const notices = [];
  for (const s of sheets) for (const n of s.notices || []) notices.push(`${s.label}: ${n}`);

  if (!D.eco) {
    if (!notices.length) return b.classList.add("hide");
    b.className = "banner info";
    b.innerHTML = `<div><b>Worth knowing</b><ul>${notices.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div>`;
    return;
  }

  const c = D.eco.counts;
  const bits = [];
  if (c.unlisted) {
    bits.push(
      `<b>${c.unlisted} change${c.unlisted === 1 ? "" : "s"} nobody asked for.</b> ` +
        `${c.listed} of the ${c.items} requested change${c.items === 1 ? " was" : "s were"} found` +
        (c.routine ? `, and ${c.routine} title block or revision entr${c.routine === 1 ? "y was" : "ies were"} set aside.` : "."),
    );
    bits.push(
      "<ul>" +
        D.eco.unlisted
          .slice(0, 3)
          .map(
            (u) =>
              `<li><a href="#" data-sheet="${esc(u.sheet)}" data-n="${u.n == null ? "" : u.n}">${esc(u.sheet)}${u.n ? " #" + u.n : ""}</a> — ${esc(u.summary)}</li>`,
          )
          .join("") +
        (D.eco.unlisted.length > 3 ? `<li>and ${D.eco.unlisted.length - 3} more, tagged in the change list</li>` : "") +
        "</ul>",
    );
  } else {
    bits.push(`<b>Every change is on the change order.</b> ${c.listed} of ${c.items} requested changes found.`);
  }
  if (c.notDone) {
    bits.push(
      `<b>Not done:</b><ul>${D.eco.notDone.map((i) => `<li>${esc(i.text)}</li>`).join("")}</ul>`,
    );
  }
  b.className = "banner " + (c.unlisted || c.notDone ? "warn" : "ok");
  b.innerHTML = `<div>${bits.join("")}</div>`;
  for (const a of b.querySelectorAll("a[data-sheet]")) {
    a.onclick = (e) => {
      e.preventDefault();
      const i = sheets.findIndex((s) => s.label === a.dataset.sheet);
      if (i >= 0) {
        si = i;
        sel = a.dataset.n ? +a.dataset.n : null;
        renderSheets();
        showSheet();
      }
    };
  }
}

function renderSheets() {
  $("#sheets").innerHTML = sheets
    .map((s, i) => {
      const n = (s.regions || []).length;
      const tag = s.status === "added" ? "new sheet" : s.status === "removed" ? "dropped" : n ? "" : "identical";
      const pages = (s.newPage ? "p" + s.newPage : "—") + (s.oldPage && s.oldPage !== s.newPage ? " ← p" + s.oldPage : "");
      return (
        `<div class="sheet-row${i === si ? " on" : ""}" data-i="${i}" tabindex="0">` +
        `<div class="nm">${esc(s.label)}<div class="sub">${esc(pages)}${tag ? " · " + tag : ""}</div></div>` +
        `<span class="count ${n ? "hot" : "zero"}">${s.status === "compared" ? n : "—"}</span></div>`
      );
    })
    .join("");
  for (const el of $$(".sheet-row")) {
    const go = () => {
      si = +el.dataset.i;
      sel = null;
      renderSheets();
      showSheet();
    };
    el.onclick = go;
    el.onkeydown = (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        go();
      }
    };
  }
}

function visible() {
  const s = sheet();
  if (!s.regions) return [];
  return s.regions.filter((r) => !filters.cats.size || filters.cats.has(r.category));
}

function renderCats() {
  const s = sheet();
  const cats = [...new Set((s.regions || []).map((r) => r.category))].sort();
  $("#cats").innerHTML = cats.length
    ? cats
        .map((c) => {
          const n = s.regions.filter((r) => r.category === c).length;
          const on = !filters.cats.size || filters.cats.has(c);
          return `<span class="chip ${on ? "on" : ""}" data-c="${esc(c)}" role="button" tabindex="0">${esc(c)} ${n}</span>`;
        })
        .join("")
    : '<span class="chip">no changes</span>';
  for (const el of $$("#cats .chip[data-c]")) {
    el.onclick = () => {
      const c = el.dataset.c;
      if (filters.cats.has(c)) filters.cats.delete(c);
      else filters.cats.add(c);
      if (filters.cats.size === new Set((sheet().regions || []).map((r) => r.category)).size) filters.cats.clear();
      renderCats();
      renderList();
      draw();
    };
  }
}

function inlineHtml(ev) {
  if (!ev.inline) return "";
  return ev.inline
    .map((p) =>
      p.type === "same" ? esc(p.text) : p.type === "del" ? `<del>${esc(p.text)}</del>` : `<ins>${esc(p.text)}</ins>`,
    )
    .join(" ");
}

function renderList() {
  const s = sheet();
  const rows = visible();
  if (!rows.length) {
    $("#list").innerHTML =
      s.status === "added"
        ? '<p class="empty">This sheet is new at this revision — there is nothing to compare it with.</p>'
        : s.status === "removed"
          ? '<p class="empty">This sheet was dropped at this revision.</p>'
          : '<p class="empty">Nothing changed on this sheet.</p>';
    return;
  }
  $("#list").innerHTML = rows
    .map((r) => {
      const ev = (r.events || []).find((e) => e.inline);
      const body = ev ? inlineHtml(ev) : esc(r.summary);
      const tags = [`<span class="tag">${esc(r.category)}</span>`];
      if (r.textOnly) tags.push('<span class="tag">text only</span>');
      if (r.eco) {
        if (r.eco.status === "unlisted") tags.push('<span class="tag unlisted">not on the change order</span>');
        else if (r.eco.status === "listed") tags.push(`<span class="tag listed">change order item ${r.eco.item}</span>`);
        else tags.push('<span class="tag routine">routine</span>');
      }
      // where to look on the plot, measured from the top left of the sheet
      const mm = r.mm ? `x ${r.mm.x} · y ${r.mm.y} mm` : "";
      const crops =
        sel === r.n && r.crops && (r.crops.before || r.crops.after)
          ? `<div class="crops${r.crops.wide ? " stack" : ""}">` +
            (r.crops.before ? `<figure><img src="${r.crops.before}" alt="before"><figcaption>Previous</figcaption></figure>` : "") +
            (r.crops.after ? `<figure><img src="${r.crops.after}" alt="after"><figcaption>New</figcaption></figure>` : "") +
            "</div>"
          : "";
      return (
        `<div class="change ${esc(r.type)}${sel === r.n ? " on" : ""}" data-n="${r.n}" tabindex="0">` +
        `<div class="top"><span class="n tnum">${r.n}</span><span class="sum">${body}</span></div>` +
        `<div class="meta">${tags.join("")}${mm ? `<span>${esc(mm)}</span>` : ""}</div>${crops}</div>`
      );
    })
    .join("");
  for (const el of $$(".change")) {
    const pick = () => select(+el.dataset.n);
    el.onclick = pick;
    el.onkeydown = (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        pick();
      }
    };
  }
}

function select(n, scroll) {
  sel = n;
  renderList();
  const r = (sheet().regions || []).find((x) => x.n === n);
  if (r) zoomTo(r.box);
  else draw();
  if (scroll !== false) {
    const el = $(`.change[data-n="${n}"]`);
    if (el) el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}

// ---------------------------------------------------------------- viewer ---
function load(src) {
  return new Promise((res) => {
    if (!src) return res(null);
    if (imgs[src]) return res(imgs[src]);
    const i = new Image();
    i.onload = () => {
      imgs[src] = i;
      res(i);
    };
    i.onerror = () => res(null);
    i.src = src;
  });
}

function tinted(img, colour) {
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const x = c.getContext("2d");
  // Push the greys towards black and white first. Multiplying two anti-aliased
  // grey layers turns every line edge muddy; near-binary layers give the clean
  // black, red and blue an overlay is read for.
  if ("filter" in x) x.filter = "contrast(5)";
  x.drawImage(img, 0, 0);
  x.filter = "none";
  x.globalCompositeOperation = "screen";
  x.fillStyle = colour;
  x.fillRect(0, 0, c.width, c.height);
  return c;
}

async function showSheet() {
  const s = sheet();
  tints = null;
  renderCats();
  renderList();
  const note = (s.notices || []).join(" ");
  $("#snote").hidden = !note;
  $("#snote").textContent = note;
  const both = s.image && s.image.old;
  for (const b of $$("#modes button")) b.disabled = !both && b.dataset.m !== "new" && b.dataset.m !== "changes";
  if (!both && (mode === "old" || mode === "overlay" || mode === "swipe")) setMode("new");
  resize();
  if (s.image) {
    await Promise.all([load(s.image.new), load(s.image.old), load(s.image.mask)]);
    fit();
  } else {
    draw();
  }
}

function resize() {
  const r = cv.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.max(1, Math.round(r.width * dpr));
  cv.height = Math.max(1, Math.round(r.height * dpr));
  draw();
}

function fit() {
  const s = sheet();
  if (!s.image) return draw();
  const dpr = window.devicePixelRatio || 1;
  const k = Math.min(cv.width / (s.image.w * dpr), cv.height / (s.image.h * dpr)) * 0.95;
  view = { k, x: (cv.width / dpr - s.image.w * k) / 2, y: (cv.height / dpr - s.image.h * k) / 2 };
  draw();
}

function zoomTo(box) {
  const s = sheet();
  if (!s.image || !box) return draw();
  const sc = s.image.scale;
  const dpr = window.devicePixelRatio || 1;
  const cw = cv.width / dpr;
  const ch = cv.height / dpr;
  const pad = 40;
  // keep a hand's width of sheet in view, and never zoom past twice the
  // resolution of the page image: the before/after crops carry the detail
  const minSpan = (34 / 25.4) * D.options.dpi;
  const bw = Math.max(box.w, minSpan) * sc;
  const bh = Math.max(box.h, minSpan * 0.6) * sc;
  const k = Math.min(cw / (bw + pad * 2), ch / (bh + pad * 2), 2 / sc);
  view = { k, x: cw / 2 - (box.x + box.w / 2) * sc * k, y: ch / 2 - (box.y + box.h / 2) * sc * k };
  draw();
}

function draw() {
  if (!sheets.length) return;
  const s = sheet();
  const p = colours();
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, cv.width, cv.height);
  const nw = s.image ? imgs[s.image.new] : null;
  if (!nw) return hud();
  const ow = s.image.old ? imgs[s.image.old] : null;
  const mk = imgs[s.image.mask];

  ctx.setTransform(dpr * view.k, 0, 0, dpr * view.k, dpr * view.x, dpr * view.y);
  ctx.imageSmoothingEnabled = true;
  const W = s.image.w;
  const H = s.image.h;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, H);

  if (mode === "overlay" && ow) {
    if (!tints) tints = { o: tinted(ow, "#ff0000"), n: tinted(nw, "#0000ff") };
    ctx.drawImage(tints.o, 0, 0);
    ctx.globalCompositeOperation = "multiply";
    ctx.drawImage(tints.n, 0, 0);
    ctx.globalCompositeOperation = "source-over";
  } else if (mode === "old" && ow) {
    ctx.drawImage(ow, 0, 0);
  } else if (mode === "swipe" && ow) {
    const cut = W * swipe;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, cut, H);
    ctx.clip();
    ctx.drawImage(ow, 0, 0);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.rect(cut, 0, W - cut, H);
    ctx.clip();
    ctx.drawImage(nw, 0, 0);
    ctx.restore();
    ctx.strokeStyle = p.accent;
    ctx.lineWidth = 2 / view.k;
    ctx.beginPath();
    ctx.moveTo(cut, 0);
    ctx.lineTo(cut, H);
    ctx.stroke();
  } else {
    ctx.drawImage(nw, 0, 0);
    if (mode === "changes" && $("#fade").checked) {
      ctx.fillStyle = "rgba(255,255,255,.52)";
      ctx.fillRect(0, 0, W, H);
    }
    if (mode === "changes" && mk) ctx.drawImage(mk, 0, 0);
  }

  if ($("#markers").checked && s.regions) {
    const sc = s.image.scale;
    const lw = Math.max(1.1 / view.k, 0.6);
    for (const r of visible()) {
      const on = sel === r.n;
      ctx.strokeStyle = on
        ? p.accent
        : r.type === "added"
          ? p.add
          : r.type === "removed"
            ? p.del
            : r.type === "moved"
              ? p.sky
              : p.mod;
      ctx.lineWidth = on ? lw * 2.4 : lw;
      const pad = 5 / view.k;
      ctx.strokeRect(r.box.x * sc - pad, r.box.y * sc - pad, r.box.w * sc + pad * 2, r.box.h * sc + pad * 2);
      if (view.k * sc > 0.22 || on) {
        const fs = Math.max(10, 12 / view.k);
        ctx.font = `700 ${fs}px "Manrope", system-ui, sans-serif`;
        const label = String(r.n);
        const tw = ctx.measureText(label).width;
        const bx = r.box.x * sc - pad;
        const by = r.box.y * sc - pad - fs * 1.35;
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fillRect(bx, by, tw + fs * 0.6, fs * 1.3);
        ctx.fillStyle = "#fff";
        ctx.fillText(label, bx + fs * 0.3, by + fs);
      }
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  hud();
  legend();
}

function hud() {
  const s = sheet();
  $("#hud").textContent = s.image
    ? `${Math.round(view.k * 100)}%  ·  ${s.image.fullW}×${s.image.fullH} px`
    : s.status === "added"
      ? "new sheet"
      : "no image";
}

function legend() {
  const items =
    mode === "overlay"
      ? [["#ff0000", "previous"], ["#0000ff", "new"], ["#000", "unchanged"]]
      : mode === "changes"
        ? [[colours().add, "added at this revision"], [colours().del, "removed since the last"]]
        : mode === "swipe"
          ? []
          : [];
  $("#legend").style.display = items.length ? "flex" : "none";
  $("#legend").innerHTML = items
    .map(([c, t]) => `<span><i style="background:${c}"></i>${esc(t)}</span>`)
    .join("");
}

function setMode(m) {
  mode = m;
  for (const b of $$("#modes button")) b.classList.toggle("on", b.dataset.m === m);
  draw();
}
for (const b of $$("#modes button")) b.onclick = () => setMode(b.dataset.m);
$("#fade").onchange = draw;
$("#markers").onchange = draw;
$("#fit").onclick = fit;
addEventListener("resize", () => {
  if ($("#results").classList.contains("on")) resize();
});

// pan, zoom, and the swipe divider
let drag = null;
const pointers = new Map();
let pinch = null;

cv.addEventListener("pointerdown", (e) => {
  cv.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: view.k };
    drag = null;
    return;
  }
  const s = sheet();
  if (mode === "swipe" && s.image) {
    drag = { kind: "swipe" };
    moveSwipe(e);
  } else {
    drag = { kind: "pan", x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
    cv.classList.add("drag");
  }
});

function moveSwipe(e) {
  const s = sheet();
  const r = cv.getBoundingClientRect();
  const px = (e.clientX - r.left - view.x) / view.k;
  swipe = Math.max(0, Math.min(1, px / s.image.w));
  draw();
}

cv.addEventListener("pointermove", (e) => {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    const r = cv.getBoundingClientRect();
    const mx = (a.x + b.x) / 2 - r.left;
    const my = (a.y + b.y) / 2 - r.top;
    zoomAt(mx, my, (pinch.k * d) / pinch.d / view.k);
    return;
  }
  if (!drag) return;
  if (drag.kind === "swipe") return moveSwipe(e);
  view.x = drag.vx + (e.clientX - drag.x);
  view.y = drag.vy + (e.clientY - drag.y);
  draw();
});

function endPointer(e) {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinch = null;
  if (!pointers.size) {
    drag = null;
    cv.classList.remove("drag");
  }
}
cv.addEventListener("pointerup", endPointer);
cv.addEventListener("pointercancel", endPointer);

function zoomAt(mx, my, factor) {
  const k = Math.max(0.02, Math.min(40, view.k * factor));
  const f = k / view.k;
  view.x = mx - (mx - view.x) * f;
  view.y = my - (my - view.y) * f;
  view.k = k;
  draw();
}

cv.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const r = cv.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
  },
  { passive: false },
);
cv.addEventListener("dblclick", fit);

addEventListener("keydown", (e) => {
  if (!$("#results").classList.contains("on")) return;
  const t = e.target;
  if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.tagName === "SELECT")) return;
  const rows = visible();
  const at = rows.findIndex((r) => r.n === sel);
  if (e.key === "ArrowDown" || e.key === "j") {
    e.preventDefault();
    if (rows.length) select(rows[Math.min(rows.length - 1, at + 1)].n);
  } else if (e.key === "ArrowUp" || e.key === "k") {
    e.preventDefault();
    if (rows.length) select(rows[Math.max(0, at <= 0 ? 0 : at - 1)].n);
  } else if (e.key === "]" || e.key === "}") {
    si = Math.min(sheets.length - 1, si + 1);
    sel = null;
    renderSheets();
    showSheet();
  } else if (e.key === "[" || e.key === "{") {
    si = Math.max(0, si - 1);
    sel = null;
    renderSheets();
    showSheet();
  } else if (e.key === "f") {
    fit();
  } else if (e.key === "Escape") {
    sel = null;
    renderList();
    draw();
  } else if (/^[1-5]$/.test(e.key)) {
    const m = ["changes", "new", "old", "overlay", "swipe"][+e.key - 1];
    const b = $$("#modes button").find((x) => x.dataset.m === m);
    if (b && !b.disabled) setMode(m);
  }
});

/**
 * Saving, in the desktop app only: the single-file report, the new PDF with
 * every change boxed and numbered, or the was/is table.
 */
async function save(kind) {
  if (!native || !D) return;
  const btn = $("#saveBtns [data-save='" + kind + "']");
  const was = btn ? btn.textContent : "";
  if (btn) btn.textContent = "Saving…";
  try {
    const to = await native.save(kind);
    if (btn) btn.textContent = to ? "Saved" : was;
  } catch (e) {
    if (btn) btn.textContent = "Could not save";
    failed(e && e.message ? e.message : String(e), "The comparison is still on screen.");
  }
  if (btn) setTimeout(() => (btn.textContent = was), 2000);
}

if (native) {
  // the Copy button is for a page that cannot write files; this one can
  $("#copyCsv").remove();
  const bar = document.createElement("span");
  bar.id = "saveBtns";
  bar.style.display = "contents";
  bar.innerHTML = [
    ["report", "Save report", "One HTML file with every crop in it, to send to anyone"],
    ["pdf", "Save PDF", "The new drawing with every change boxed and numbered"],
    ["csv", "Save table", "The was/is list, for a checking sheet"],
  ]
    .map(([k, l, t]) => `<button class="btn ghost small" data-save="${k}" title="${t}">${l}</button>`)
    .join("");
  $("#restart").before(bar);
  for (const b of bar.querySelectorAll("button")) b.onclick = () => save(b.dataset.save);
}

if ($("#copyCsv"))
  $("#copyCsv").onclick = async (e) => {
  const btn = e.currentTarget;
  try {
    await navigator.clipboard.writeText(D.csv);
    btn.textContent = "Copied";
  } catch {
    btn.textContent = "Could not copy";
  }
  setTimeout(() => (btn.textContent = "Copy table"), 1600);
};

// On its own — as the artifact and as the desktop app — the page opens on the
// worked example, so it shows a real comparison rather than an empty shell.
// On the website it opens on the hero instead: a visitor has come to read
// about the thing before handing it a drawing, and running a comparison at
// them unasked would bury the page.
if (document.documentElement.dataset.site === "1") show("setup");
else loadExample();
