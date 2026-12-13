/**
 * The HTML report: a change list beside a pan/zoom viewer.
 *
 * Self-contained by design — system fonts, inline CSS and JS, a content
 * security policy that forbids the page from reaching the network. It opens
 * from a file:// path with no server, which is the whole point for drawings
 * that are not allowed to leave the building.
 */

import fs from "fs";
import path from "path";

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const CSS = `
:root{
  --bg:#16181d; --panel:#1e2128; --panel2:#262a33; --line:#333945;
  --text:#e8eaee; --muted:#9aa3b2; --accent:#5aa7ff;
  --added:#2ea05a; --removed:#e0544e; --modified:#d9930b;
  --sheet:#ffffff;
}
*{box-sizing:border-box}
html,body{height:100%}
body{
  margin:0; background:var(--bg); color:var(--text);
  font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  overflow:hidden;
}
button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
header{
  display:flex;align-items:center;gap:16px;padding:10px 14px;
  background:var(--panel);border-bottom:1px solid var(--line);height:52px;
}
header h1{font-size:14px;margin:0;font-weight:600;letter-spacing:.2px;white-space:nowrap}
header h1 span{color:var(--muted);font-weight:400}
.files{display:flex;gap:10px;align-items:center;color:var(--muted);font-size:12px;min-width:0}
.files b{color:var(--text);font-weight:500}
.files .arrow{color:var(--accent)}
.spacer{flex:1}
.tally{display:flex;gap:6px;align-items:center;font-size:12px;white-space:nowrap}
.pill{padding:2px 8px;border-radius:10px;background:var(--panel2);border:1px solid var(--line)}
.pill.added{color:var(--added)} .pill.removed{color:var(--removed)} .pill.modified{color:var(--modified)}
main{display:flex;height:calc(100% - 52px)}
#side{
  width:380px;min-width:260px;max-width:60%;flex:0 0 auto;display:flex;flex-direction:column;
  background:var(--panel);border-right:1px solid var(--line);
}
#grip{width:5px;cursor:col-resize;background:var(--line);flex:0 0 auto}
#grip:hover{background:var(--accent)}
.sheets{border-bottom:1px solid var(--line);max-height:30%;overflow:auto}
.sheet-row{
  display:flex;gap:8px;align-items:center;padding:8px 12px;cursor:pointer;
  border-left:3px solid transparent;
}
.sheet-row:hover{background:var(--panel2)}
.sheet-row.on{background:var(--panel2);border-left-color:var(--accent)}
.sheet-row .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sheet-row .sub{color:var(--muted);font-size:11px}
.count{font-variant-numeric:tabular-nums;font-size:11px;color:var(--muted);
  background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:1px 7px}
.count.hot{color:#fff;background:#3b4150}
.count.zero{opacity:.45}
.tools{padding:8px 12px;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:7px}
.row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
input[type=search]{
  flex:1;min-width:80px;background:var(--bg);border:1px solid var(--line);border-radius:5px;
  color:var(--text);padding:5px 8px;font:inherit;
}
.chip{
  font-size:11px;padding:3px 8px;border-radius:11px;border:1px solid var(--line);
  background:var(--bg);color:var(--muted);user-select:none;
}
.chip.on{background:var(--panel2);color:var(--text);border-color:#4a515f}
.chip.off{opacity:.45;text-decoration:line-through}
#list{flex:1;overflow:auto;padding:4px 0 40px}
.item{border-bottom:1px solid var(--line);padding:9px 12px;cursor:pointer}
.item:hover{background:var(--panel2)}
.item.on{background:#2b303b}
.item .hd{display:flex;gap:8px;align-items:baseline}
.badge{
  flex:0 0 auto;min-width:22px;height:19px;border-radius:5px;font-size:11px;font-weight:600;
  display:inline-flex;align-items:center;justify-content:center;color:#0d0f12;padding:0 5px;
}
.badge.added{background:var(--added);color:#fff}
.badge.removed{background:var(--removed);color:#fff}
.badge.modified{background:var(--modified)}
.item .sum{flex:1;min-width:0}
.item .cat{font-size:10.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.4px}
.item .where{font-size:11px;color:var(--muted);margin-top:2px}
.q{color:var(--text)}
del{color:var(--removed);text-decoration:line-through;text-decoration-thickness:1px}
ins{color:var(--added);text-decoration:none;background:rgba(46,160,90,.14)}
.crops{display:none;gap:8px;margin-top:8px}
.crops.stack{flex-direction:column}
.item.on .crops{display:flex}
.crop{flex:1;min-width:0}
.crop figcaption{font-size:10.5px;color:var(--muted);margin:0 0 3px}
.crop img{width:100%;display:block;background:#fff;border:1px solid var(--line);border-radius:3px}
.empty{padding:22px 14px;color:var(--muted);text-align:center}
#stage{flex:1;position:relative;background:#0f1115;overflow:hidden;min-width:0}
#cv{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab}
#cv.drag{cursor:grabbing}
#bar{
  position:absolute;top:10px;left:50%;transform:translateX(-50%);display:flex;gap:4px;
  background:rgba(30,33,40,.94);border:1px solid var(--line);border-radius:7px;padding:4px;z-index:5;
  box-shadow:0 4px 18px rgba(0,0,0,.4);
}
#bar button{padding:4px 10px;border-radius:5px;font-size:12px;color:var(--muted)}
#bar button:hover{background:var(--panel2);color:var(--text)}
#bar button.on{background:var(--accent);color:#06121f;font-weight:600}
#bar .sep{width:1px;background:var(--line);margin:2px 3px}
#legend{
  position:absolute;left:12px;bottom:12px;background:rgba(30,33,40,.94);border:1px solid var(--line);
  border-radius:7px;padding:8px 11px;font-size:11.5px;z-index:5;line-height:1.7;
}
#legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}
#hud{
  position:absolute;right:12px;bottom:12px;background:rgba(30,33,40,.94);border:1px solid var(--line);
  border-radius:7px;padding:6px 10px;font-size:11.5px;color:var(--muted);z-index:5;
  font-variant-numeric:tabular-nums;
}
#notices{position:absolute;top:56px;left:12px;max-width:min(420px,38%);z-index:4;display:flex;flex-direction:column;gap:6px}
.notice{
  background:rgba(40,36,22,.95);border:1px solid #5c4f23;color:#e9d9a8;border-radius:6px;
  padding:6px 10px;font-size:11.5px;
}
.notice.info{background:rgba(24,36,48,.95);border-color:#2d4a63;color:#b8d6ea}
kbd{
  background:var(--panel2);border:1px solid var(--line);border-bottom-width:2px;border-radius:4px;
  padding:0 5px;font:11px ui-monospace,Consolas,monospace;
}
.foot{padding:10px 12px;color:var(--muted);font-size:11px;border-top:1px solid var(--line)}
.foot a{color:var(--accent)}
@media print{
  body{overflow:visible;background:#fff;color:#000}
  #stage,#grip,.tools,header .tally{display:none}
  #side{width:100%;max-width:100%;border:0;background:#fff}
  #list{overflow:visible;height:auto}
  .item{break-inside:avoid;border-color:#ccc}
  .crops{display:flex !important}
}
`;

const JS = String.raw`
const D = window.__DRAWDIFF__;
const $ = (s) => document.querySelector(s);
const sheets = D.sheets;
let si = 0, mode = "changes", fade = true, markers = true, sel = null, swipe = 0.5;
let view = { k: 1, x: 0, y: 0 }, fitted = false;
const filters = { cats: new Set(), text: "", hideRoutine: false };
const imgs = {}; let tints = null;

const cv = $("#cv"), ctx = cv.getContext("2d");

function sheet() { return sheets[si]; }
function visibleRegions() {
  const s = sheet(); if (!s.regions) return [];
  const q = filters.text.toLowerCase();
  return s.regions.filter((r) => {
    if (filters.cats.size && !filters.cats.has(r.category)) return false;
    if (filters.hideRoutine && (r.category === "revision" || r.category === "title block")) return false;
    if (q && !(r.summary + " " + r.category).toLowerCase().includes(q)) return false;
    return true;
  });
}

// ---- images ---------------------------------------------------------------
function load(src) {
  return new Promise((res, rej) => {
    if (!src) return res(null);
    if (imgs[src]) return res(imgs[src]);
    const i = new Image();
    i.onload = () => { imgs[src] = i; res(i); };
    i.onerror = () => rej(new Error("could not load " + src));
    i.src = src;
  });
}
function tinted(img, colour) {
  const c = document.createElement("canvas");
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const x = c.getContext("2d");
  // Push the greys towards black and white first. Multiplying two anti-aliased
  // grey layers turns every line edge muddy purple; near-binary layers give
  // the clean black / red / blue an overlay is read for.
  if ("filter" in x) x.filter = "contrast(5)";
  x.drawImage(img, 0, 0);
  x.filter = "none";
  x.globalCompositeOperation = "screen";
  x.fillStyle = colour;
  x.fillRect(0, 0, c.width, c.height);
  return c;
}
async function loadSheet() {
  const s = sheet(); tints = null;
  if (!s.image) return;
  await Promise.all([load(s.image.new), load(s.image.old), load(s.image.mask)]);
}

// ---- view -----------------------------------------------------------------
function resize() {
  const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
  draw();
}
function fit() {
  const s = sheet(); if (!s.image) return;
  const dpr = window.devicePixelRatio || 1;
  const k = Math.min(cv.width / (s.image.w * dpr), cv.height / (s.image.h * dpr)) * 0.96;
  view = { k, x: (cv.width / dpr - s.image.w * k) / 2, y: (cv.height / dpr - s.image.h * k) / 2 };
  fitted = true; draw();
}
function zoomTo(box, pad) {
  const s = sheet(); if (!s.image) return;
  const sc = s.image.scale, dpr = window.devicePixelRatio || 1;
  const cw = cv.width / dpr, ch = cv.height / dpr;
  const p = pad == null ? 40 : pad;
  // keep at least this much sheet in view, and never zoom past twice the
  // resolution of the page image — beyond that it is just big blurry pixels,
  // and the before/after crops carry the full-resolution detail anyway
  const minSpan = (34 / 25.4) * D.options.dpi;
  const bw = Math.max(box.w, minSpan) * sc, bh = Math.max(box.h, minSpan * 0.6) * sc;
  const k = Math.min(cw / (bw + p * 2), ch / (bh + p * 2), 2 / sc);
  view = { k, x: cw / 2 - (box.x + box.w / 2) * sc * k, y: ch / 2 - (box.y + box.h / 2) * sc * k };
  draw();
}
function draw() {
  const s = sheet(), dpr = window.devicePixelRatio || 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#0f1115"; ctx.fillRect(0, 0, cv.width, cv.height);
  const nw = s.image ? imgs[s.image.new] : null;
  if (!nw) { hud(); return; }               // first paint, before the sheet loads
  const ow = s.image.old ? imgs[s.image.old] : null, mk = imgs[s.image.mask];
  ctx.setTransform(dpr * view.k, 0, 0, dpr * view.k, dpr * view.x, dpr * view.y);
  ctx.imageSmoothingEnabled = true;
  const W = s.image.w, H = s.image.h;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H);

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
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, cut, H); ctx.clip(); ctx.drawImage(ow, 0, 0); ctx.restore();
    ctx.save(); ctx.beginPath(); ctx.rect(cut, 0, W - cut, H); ctx.clip(); ctx.drawImage(nw, 0, 0); ctx.restore();
    ctx.strokeStyle = "#5aa7ff"; ctx.lineWidth = 2 / view.k;
    ctx.beginPath(); ctx.moveTo(cut, 0); ctx.lineTo(cut, H); ctx.stroke();
  } else {
    ctx.drawImage(nw, 0, 0);
    if (mode === "changes" && fade) { ctx.fillStyle = "rgba(255,255,255,.5)"; ctx.fillRect(0, 0, W, H); }
    if (mode === "changes" && mk) ctx.drawImage(mk, 0, 0);
  }

  if (markers && s.regions) {
    const sc = s.image.scale, lw = Math.max(1.1 / view.k, 0.6);
    for (const r of visibleRegions()) {
      const on = sel === r.n;
      ctx.strokeStyle = on ? "#5aa7ff" : r.type === "added" ? "#2ea05a" : r.type === "removed" ? "#e0544e" : "#d9930b";
      ctx.lineWidth = on ? lw * 2.4 : lw;
      const pad = 5 / view.k;
      ctx.strokeRect(r.box.x * sc - pad, r.box.y * sc - pad, r.box.w * sc + pad * 2, r.box.h * sc + pad * 2);
      if (view.k * s.image.scale > 0.22 || on) {
        const fs = Math.max(10, 12 / view.k);
        ctx.font = "600 " + fs + "px ui-monospace,Consolas,monospace";
        const label = String(r.n), tw = ctx.measureText(label).width;
        const bx = r.box.x * sc - pad, by = r.box.y * sc - pad - fs * 1.35;
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fillRect(bx, by, tw + fs * 0.6, fs * 1.3);
        ctx.fillStyle = "#fff";
        ctx.fillText(label, bx + fs * 0.3, by + fs);
      }
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  hud();
}
function hud() {
  const s = sheet();
  $("#hud").textContent = s.image
    ? Math.round(view.k * 100) + "%  ·  " + s.image.fullW + "×" + s.image.fullH + " px @ " + D.options.dpi + " dpi"
    : "no image";
}

// ---- rendering the side panel ---------------------------------------------
function inlineHtml(ev) {
  if (!ev.inline) return "";
  return ev.inline
    .map((p) => (p.type === "same" ? esc(p.text) : p.type === "del" ? "<del>" + esc(p.text) + "</del>" : "<ins>" + esc(p.text) + "</ins>"))
    .join(" ");
}
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}
function renderSheets() {
  $("#sheets").innerHTML = sheets
    .map((s, i) => {
      const n = s.regions ? s.regions.length : 0;
      const tag = s.status === "added" ? "new sheet" : s.status === "removed" ? "dropped" : n ? "" : "identical";
      return (
        '<div class="sheet-row' + (i === si ? " on" : "") + '" data-i="' + i + '">' +
        '<div class="nm">' + esc(s.label) +
        '<div class="sub">' + (s.newPage ? "p" + s.newPage : "—") + (s.oldPage && s.oldPage !== s.newPage ? " ← p" + s.oldPage : "") +
        (tag ? " · " + tag : "") + "</div></div>" +
        '<span class="count ' + (n ? "hot" : "zero") + '">' + (s.status === "compared" ? n : "—") + "</span></div>"
      );
    })
    .join("");
  for (const el of document.querySelectorAll(".sheet-row")) {
    el.onclick = () => { si = +el.dataset.i; sel = null; fitted = false; show(); };
  }
}
function renderFilters() {
  const s = sheet(), cats = [...new Set((s.regions || []).map((r) => r.category))].sort();
  $("#cats").innerHTML = cats
    .map((c) => {
      const n = s.regions.filter((r) => r.category === c).length;
      const on = !filters.cats.size || filters.cats.has(c);
      return '<span class="chip ' + (on ? "on" : "off") + '" data-c="' + esc(c) + '">' + esc(c) + " " + n + "</span>";
    })
    .join("");
  for (const el of document.querySelectorAll("#cats .chip")) {
    el.onclick = () => {
      const c = el.dataset.c;
      if (!filters.cats.size) { for (const x of cats) filters.cats.add(x); }
      filters.cats.has(c) ? filters.cats.delete(c) : filters.cats.add(c);
      if (filters.cats.size === cats.length) filters.cats.clear();
      renderFilters(); renderList(); draw();
    };
  }
  $("#routine").className = "chip" + (filters.hideRoutine ? " on" : "");
}
function renderList() {
  const s = sheet(), rs = visibleRegions();
  if (s.status === "added" || s.status === "removed") {
    $("#list").innerHTML =
      '<div class="empty"><b>' + esc(s.label) + "</b> is " +
      (s.status === "added" ? "only in the new revision." : "only in the old revision — it was dropped.") +
      "</div>";
    return;
  }
  if (!rs.length) {
    $("#list").innerHTML = '<div class="empty">' +
      (s.regions.length ? "No changes match the filter." : "No differences found on this sheet.") + "</div>";
    return;
  }
  $("#list").innerHTML = rs
    .map((r) => {
      const events = (r.events || [])
        .map((ev) => {
          if (ev.type === "changed") return '<div class="where q">' + inlineHtml(ev) + "</div>";
          if (ev.type === "removed") return '<div class="where">removed <del>' + esc(ev.old) + "</del></div>";
          if (ev.type === "added") return '<div class="where">added <ins>' + esc(ev.new) + "</ins></div>";
          return '<div class="where">moved “' + esc(ev.new || ev.old) + "”" + (ev.distance ? " by " + ev.distance + " px" : "") + "</div>";
        })
        .join("");
      const crops = r.crops && (r.crops.before || r.crops.after)
        ? '<div class="crops' + (r.crops.wide ? ' stack' : '') + '">' +
          (r.crops.before ? '<figure class="crop"><figcaption>before</figcaption><img loading="lazy" src="' + esc(r.crops.before) + '"></figure>' : "") +
          (r.crops.after ? '<figure class="crop"><figcaption>after</figcaption><img loading="lazy" src="' + esc(r.crops.after) + '"></figure>' : "") +
          "</div>"
        : "";
      return (
        '<div class="item' + (sel === r.n ? " on" : "") + '" data-n="' + r.n + '">' +
        '<div class="hd"><span class="badge ' + r.type + '">' + r.n + "</span>" +
        '<div class="sum"><span class="cat">' + esc(r.category) + (r.textOnly ? " · text only" : "") + "</span>" +
        "<div>" + esc(r.summary) + "</div>" + events +
        '<div class="where">' + r.mm.w + " × " + r.mm.h + " mm at " + r.mm.x + ", " + r.mm.y + " mm</div>" +
        "</div></div>" + crops + "</div>"
      );
    })
    .join("");
  for (const el of document.querySelectorAll(".item")) {
    el.onclick = () => select(+el.dataset.n, true);
  }
}
function select(n, zoom) {
  const r = (sheet().regions || []).find((x) => x.n === n);
  sel = r ? n : null;
  renderList();
  const el = document.querySelector('.item[data-n="' + n + '"]');
  if (el) el.scrollIntoView({ block: "nearest" });
  if (r && zoom) zoomTo(r.box);
  else draw();
}
function stepChange(d) {
  const rs = visibleRegions(); if (!rs.length) return;
  let i = rs.findIndex((r) => r.n === sel);
  i = i < 0 ? (d > 0 ? 0 : rs.length - 1) : (i + d + rs.length) % rs.length;
  select(rs[i].n, true);
}
function renderNotices() {
  const s = sheet();
  $("#notices").innerHTML = (s.notices || [])
    .map((n) => '<div class="notice' + (/corrected before comparing|text only/.test(n) ? " info" : "") + '">' + esc(n) + "</div>")
    .join("");
}
function setMode(m) {
  const s = sheet();
  if ((m === "old" || m === "overlay" || m === "swipe") && (!s.image || !s.image.old)) return;
  mode = m;
  for (const b of document.querySelectorAll("#bar button[data-m]")) b.classList.toggle("on", b.dataset.m === m);
  draw();
}
async function show() {
  renderSheets(); renderFilters(); renderNotices();
  const s = sheet();
  for (const b of document.querySelectorAll("#bar button[data-m]")) {
    const need = b.dataset.m === "old" || b.dataset.m === "overlay" || b.dataset.m === "swipe";
    b.style.opacity = need && !(s.image && s.image.old) ? 0.35 : 1;
  }
  if (!(s.image && s.image.old) && mode !== "new" && mode !== "changes") mode = s.image ? "new" : mode;
  await loadSheet();
  renderList();
  if (!fitted) fit(); else draw();
}

// ---- input ----------------------------------------------------------------
let drag = null;
cv.addEventListener("pointerdown", (e) => {
  cv.setPointerCapture(e.pointerId);
  const dpr = window.devicePixelRatio || 1, s = sheet();
  if (mode === "swipe" && s.image) {
    const px = (e.offsetX - view.x) / view.k;
    if (Math.abs(px - s.image.w * swipe) < 14 / view.k) { drag = { kind: "swipe" }; return; }
  }
  drag = { kind: "pan", x: e.offsetX, y: e.offsetY, vx: view.x, vy: view.y, moved: 0 };
  cv.classList.add("drag");
});
cv.addEventListener("pointermove", (e) => {
  const s = sheet();
  if (!drag) return;
  if (drag.kind === "swipe") { swipe = Math.max(0, Math.min(1, ((e.offsetX - view.x) / view.k) / s.image.w)); draw(); return; }
  view.x = drag.vx + (e.offsetX - drag.x); view.y = drag.vy + (e.offsetY - drag.y);
  drag.moved += Math.abs(e.movementX) + Math.abs(e.movementY);
  draw();
});
cv.addEventListener("pointerup", (e) => {
  const was = drag; drag = null; cv.classList.remove("drag");
  if (!was || was.kind !== "pan" || was.moved > 4) return;
  const s = sheet(); if (!s.image || !s.regions) return;
  const px = (e.offsetX - view.x) / view.k / s.image.scale, py = (e.offsetY - view.y) / view.k / s.image.scale;
  const hit = visibleRegions()
    .filter((r) => px >= r.box.x - 8 && px <= r.box.x + r.box.w + 8 && py >= r.box.y - 8 && py <= r.box.y + r.box.h + 8)
    .sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h)[0];
  if (hit) select(hit.n, false);
});
cv.addEventListener("wheel", (e) => {
  e.preventDefault();
  const f = Math.exp(-e.deltaY * 0.0014), k = Math.max(0.02, Math.min(40, view.k * f));
  view.x = e.offsetX - ((e.offsetX - view.x) * k) / view.k;
  view.y = e.offsetY - ((e.offsetY - view.y) * k) / view.k;
  view.k = k; draw();
}, { passive: false });
cv.addEventListener("dblclick", () => fit());
window.addEventListener("resize", resize);
window.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT") return;
  const k = e.key.toLowerCase();
  if (k === "arrowright" || k === "n" || k === "j") { stepChange(1); e.preventDefault(); }
  else if (k === "arrowleft" || k === "p" || k === "k") { stepChange(-1); e.preventDefault(); }
  else if (k === "f") fit();
  else if (k === "c") setMode("changes");
  else if (k === "b") setMode("new");
  else if (k === "a") setMode("old");
  else if (k === "o") setMode("overlay");
  else if (k === "s") setMode("swipe");
  else if (k === "m") { markers = !markers; draw(); }
  else if (k === "d") { fade = !fade; draw(); }
  else if (k === "[") { si = Math.max(0, si - 1); sel = null; fitted = false; show(); }
  else if (k === "]") { si = Math.min(sheets.length - 1, si + 1); sel = null; fitted = false; show(); }
  else if (k === "?") $("#help").hidden = !$("#help").hidden;
});

// ---- csv ------------------------------------------------------------------
function csv() {
  const rows = [["sheet", "old page", "new page", "change", "type", "category", "x mm", "y mm", "w mm", "h mm", "summary", "was", "now"]];
  for (const s of sheets) {
    for (const r of s.regions || []) {
      const ev = (r.events || [])[0] || {};
      rows.push([s.label, s.oldPage || "", s.newPage || "", r.n, r.type, r.category, r.mm.x, r.mm.y, r.mm.w, r.mm.h, r.summary, ev.old || "", ev.new || ""]);
    }
  }
  const body = rows.map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([body], { type: "text/csv" }));
  a.download = "drawdiff-changes.csv";
  a.click();
}

// ---- boot -----------------------------------------------------------------
$("#find").addEventListener("input", (e) => { filters.text = e.target.value; renderList(); draw(); });
$("#routine").onclick = () => { filters.hideRoutine = !filters.hideRoutine; renderFilters(); renderList(); draw(); };
$("#csv").onclick = csv;
$("#fit").onclick = fit;
$("#prev").onclick = () => stepChange(-1);
$("#next").onclick = () => stepChange(1);
$("#helpBtn").onclick = () => { $("#help").hidden = !$("#help").hidden; };
for (const b of document.querySelectorAll("#bar button[data-m]")) b.onclick = () => setMode(b.dataset.m);
(function grip() {
  let on = false;
  $("#grip").addEventListener("pointerdown", (e) => { on = true; $("#grip").setPointerCapture(e.pointerId); });
  window.addEventListener("pointermove", (e) => {
    if (!on) return;
    $("#side").style.width = Math.max(240, Math.min(window.innerWidth * 0.6, e.clientX)) + "px";
    resize();
  });
  window.addEventListener("pointerup", () => { on = false; });
})();
resize();
show();
`;

export async function writeReport(result, outDir, { single = false } = {}) {
  const file = path.join(outDir, single ? "report.html" : "index.html");
  const t = result.totals;
  const LS = String.fromCharCode(0x2028);
  const PS = String.fromCharCode(0x2029);
  const data = JSON.stringify({ options: result.options, sheets: result.sheets, totals: t })
    .split("<").join("\\u003c")
    .split(LS).join("\\u2028")
    .split(PS).join("\\u2029");

  const title = `${result.old.name} → ${result.new.name} — drawdiff`;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data: blob: file:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>${esc(title)}</title>
<style>${CSS}</style>
</head>
<body>
<header>
  <h1>drawdiff <span>revision comparison</span></h1>
  <div class="files">
    <span>old <b>${esc(result.old.name)}</b></span>
    <span class="arrow">→</span>
    <span>new <b>${esc(result.new.name)}</b></span>
  </div>
  <div class="spacer"></div>
  <div class="tally">
    <span class="pill">${t.changes} change${t.changes === 1 ? "" : "s"}</span>
    <span class="pill added">${t.added} added</span>
    <span class="pill removed">${t.removed} removed</span>
    <span class="pill modified">${t.modified} modified</span>
    ${t.sheetsAdded ? `<span class="pill added">+${t.sheetsAdded} sheet</span>` : ""}
    ${t.sheetsRemoved ? `<span class="pill removed">−${t.sheetsRemoved} sheet</span>` : ""}
  </div>
  <button id="helpBtn" class="chip">keys</button>
</header>
<main>
  <div id="side">
    <div class="sheets" id="sheets"></div>
    <div class="tools">
      <div class="row">
        <input id="find" type="search" placeholder="filter changes…" aria-label="filter changes">
        <button id="prev" class="chip" title="previous change (←)">←</button>
        <button id="next" class="chip" title="next change (→)">→</button>
        <button id="csv" class="chip" title="export the change list">csv</button>
      </div>
      <div class="row" id="cats"></div>
      <div class="row"><span id="routine" class="chip">hide title block &amp; revision rows</span></div>
    </div>
    <div id="list"></div>
    <div class="foot">
      ${esc(result.totals.sheets)} sheet(s) · ${esc(result.options.dpi)} dpi · tolerance ${esc(result.options.tolerance)} px ·
      generated ${esc(new Date(result.generated).toLocaleString())}<br>
      Compared on this machine. The page loads nothing from the network.
    </div>
  </div>
  <div id="grip"></div>
  <div id="stage">
    <canvas id="cv"></canvas>
    <div id="bar">
      <button data-m="changes" class="on" title="changes highlighted (C)">changes</button>
      <button data-m="new" title="new revision (B)">new</button>
      <button data-m="old" title="old revision, aligned (A)">old</button>
      <button data-m="overlay" title="both, old red / new blue (O)">overlay</button>
      <button data-m="swipe" title="wipe between the two (S)">swipe</button>
      <span class="sep"></span>
      <button id="fit" title="fit to window (F)">fit</button>
    </div>
    <div id="notices"></div>
    <div id="legend">
      <div><i style="background:#2ea05a"></i>added in the new revision</div>
      <div><i style="background:#e0544e"></i>removed since the old one</div>
      <div><i style="background:#d9930b"></i>modified</div>
      <div style="color:#9aa3b2;margin-top:3px">overlay: <span style="color:#e0544e">old</span> / <span style="color:#5aa7ff">new</span></div>
    </div>
    <div id="hud"></div>
    <div id="help" hidden style="position:absolute;inset:auto 12px 56px auto;background:rgba(30,33,40,.97);border:1px solid #333945;border-radius:7px;padding:12px 14px;z-index:6;font-size:12px;line-height:1.9">
      <b>Keys</b><br>
      <kbd>←</kbd> <kbd>→</kbd> previous / next change<br>
      <kbd>[</kbd> <kbd>]</kbd> previous / next sheet<br>
      <kbd>C</kbd> changes &nbsp; <kbd>B</kbd> new &nbsp; <kbd>A</kbd> old<br>
      <kbd>O</kbd> overlay &nbsp; <kbd>S</kbd> swipe<br>
      <kbd>M</kbd> hide boxes &nbsp; <kbd>D</kbd> dim the sheet<br>
      <kbd>F</kbd> fit &nbsp; wheel zooms, drag pans
    </div>
  </div>
</main>
<script>window.__DRAWDIFF__ = ${data};</script>
<script>${JS}</script>
</body>
</html>
`;
  fs.writeFileSync(file, html);
  return file;
}
