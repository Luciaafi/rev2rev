/**
 * Capture the home page's view-switcher animation, by driving the real thing.
 *
 *   cd desktop && npx --no-install electron ../tools/capture-views.js
 *       [--page ../site/index.html] [--out ../site-src/shots/views]
 *       [--theme dark] [--pick 7] [--zoom-out 1] [--width 1600] [--height 1000] [--scale 2]
 *
 * `npm run capture:views` passes the framing the page actually ships.
 *
 * Run tools/build-site.js first; this drives what that produced. Electron
 * lives in desktop/node_modules, which is why the command starts there.
 *
 * The frames are photographs of the application, not drawings of it. The page
 * is loaded, "Load the example" is clicked, the comparison runs for real, and
 * the viewer is captured once per view mode. Nothing here is staged: if a mode
 * ever stops rendering the way the page claims it does, the picture on the
 * page changes with it the next time this is run.
 *
 * --pick selects a change before capturing, because the view it zooms to is
 * what the frames show, and --zoom-out then backs off from it. Choosing those
 * two is the whole job. Fitting the whole sheet puts the drawing at about a
 * quarter size, where the five modes are too small to tell apart. Landing on a
 * dimension or a reworded note is worse: Changes view draws the old text and
 * the new text over one another, so what should be the clearest frame comes
 * out as a red and green smear. What works is a change that is geometry — a
 * hole added or taken away — far enough out that a second, opposite change is
 * in the picture beside it and no text is.
 *
 * Output is one PNG per mode in site-src/shots/views/, which is gitignored:
 * tools/build-shots.js encodes those into site-src/shots/web/view-*, and it is
 * those the site serves and the repository keeps. The frames the page is
 * showing are therefore always in the repository, and re-running this is how
 * they are replaced, not how they are restored.
 */

import { app, BrowserWindow, screen } from "electron";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

app.disableHardwareAcceleration();

// Piping this into head, or closing the terminal mid-run, shuts stdout before
// the last line is written. Electron turns the resulting EPIPE into an uncaught
// exception and puts a dialog on the screen, which for a script whose whole job
// is to take pictures of a window is a poor way to end.
process.stdout.on("error", (e) => {
  if (e.code !== "EPIPE") throw e;
});

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const page = path.resolve(flag("page", path.join(root, "site", "index.html")));
const out = path.resolve(flag("out", path.join(root, "site-src", "shots", "views")));
const theme = flag("theme", "dark");
const pick = flag("pick", "6");
const zoomOut = +flag("zoom-out", 1);
const width = +flag("width", 1600);
const height = +flag("height", 1000);
// How many device pixels to render each CSS pixel as. The frames are line art
// shown at their CSS size, so on a 2x display a 1x capture is upscaled and the
// strokes go ragged; rendering at 2 gives the page something to downsample.
//
// It is done by telling the page it is on a retina display, which is what it
// is: the viewer sizes its canvas by window.devicePixelRatio, so the drawing
// itself is rasterised at the higher ratio rather than merely photographed
// larger. The CSS viewport stays width x height, so the viewer lays out and
// fits the sheet exactly as it always did.
//
// --scale is the least that will do, not an instruction, because Chromium
// cannot reliably be told what ratio to paint at from here. A zoom factor
// changes the CSS viewport and reframes the shot. An offscreen window ignores
// --force-device-scale-factor and always hands back a 1x bitmap, whatever
// ratio it reports. Page.captureScreenshot would respect an emulated ratio
// but never returns for an offscreen window, there being no surface to read.
// And the switch on an ordinary window compounds with the desktop's own
// scaling rather than replacing it, so asking a 200% desktop for 2 yields 4.
//
// What an ordinary window does do is paint at the desktop's ratio and give
// those pixels up, so the frames come out larger than life on a scaled
// desktop. The ratio is therefore measured off the result rather than
// dictated, recorded in meta.json, and build-shots.js resamples from it to
// the sizes the page serves. Any ratio at or above --scale will do; a higher
// one only means a better downsample.
//
// The cost of not being offscreen is that the window's own units are not CSS
// pixels on a scaled desktop, so the viewport is measured and corrected below
// instead of being assumed.
const scale = +flag("scale", 1);

// The five modes, named as the page's own buttons name them.
const MODES = ["changes", "new", "old", "overlay", "swipe"];

/** Run a snippet in the page and wait for the promise it ends with. */
const run = (win, js) => win.webContents.executeJavaScript(js);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const fail = (message) => {
  console.error(`capture-views: ${message}`);
  process.exitCode = 1;
  app.quit();
};

app.whenReady().then(async () => {
  if (!fs.existsSync(page))
    return fail(`no page at ${page} — run tools/build-site.js first`);

  const win = new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,
    backgroundColor: "#1b1d27",
  });

  await win.loadFile(page);

  // On a scaled desktop the window's units are not CSS pixels, so asking for
  // 1460 can yield a 723-pixel viewport. Rather than work out the conversion,
  // measure what the page got and correct until it matches. A wrong viewport
  // would not fail loudly, it would quietly reframe every shot.
  const viewport = () =>
    run(win, `({ w: window.innerWidth, h: window.innerHeight })`);
  // A scaled desktop can only land on whole device pixels, so the viewport
  // steps in twos and an exact match is not always reachable. Two pixels out
  // does not move the layout; ten would.
  const off = (v) => Math.abs(v.w - width) + Math.abs(v.h - height);
  let vp = await viewport();
  for (let i = 0; i < 5 && off(vp) > 0; i++) {
    const [cw, ch] = win.getContentSize();
    win.setContentSize(
      Math.round((cw * width) / vp.w),
      Math.round((ch * height) / vp.h),
    );
    await wait(150);
    const next = await viewport();
    if (off(next) >= off(vp)) break;
    vp = next;
  }
  if (off(vp) > 2)
    return fail(
      `wanted a ${width}x${height} viewport and settled at ${vp.w}x${vp.h}`,
    );

  // capturePage takes its rectangle in the window's units, which are not CSS
  // pixels on a scaled desktop: ask for a 1096-wide crop there and you get
  // roughly half the page you meant, from the wrong place. The factor is
  // measured here rather than assumed, by comparing the window's own content
  // size with the viewport the page reports.
  const dip = win.getContentSize()[0] / vp.w;
  if (!Number.isFinite(dip) || dip <= 0) return fail("could not measure the window scale");

  const buttons = await run(
    win,
    `[...document.querySelectorAll('#modes button')].map(b => b.dataset.m)`,
  );
  const missing = MODES.filter((m) => !buttons.includes(m));
  if (missing.length)
    return fail(
      `the page has no ${missing.join(", ")} button — the view modes have ` +
        `changed, so this script and the copy beside the picture both need a look`,
    );

  await run(
    win,
    `document.documentElement.dataset.theme = ${JSON.stringify(theme)};
     document.getElementById("demo").click();
     new Promise(r => setTimeout(r, 400));`,
  );

  // The comparison runs in a worker; give it as long as it needs, within reason.
  let ready = false;
  for (let i = 0; i < 120 && !ready; i++) {
    ready = await run(
      win,
      `document.getElementById("results").classList.contains("on")`,
    );
    if (!ready) await wait(500);
  }
  if (!ready) return fail("the example never finished comparing");

  await run(
    win,
    `document.getElementById("results").scrollIntoView({block:"start"});
     document.getElementById("fit").click();
     new Promise(r => setTimeout(r, 900));`,
  );
  await run(
    win,
    `(() => { const el = document.querySelector('.change[data-n="${pick}"]');
       if (el) el.click(); })();
     new Promise(r => setTimeout(r, 900));`,
  );

  // Selecting a change zooms tight onto it, which for a hole or a dimension is
  // far too close: in Changes view the old text and the new text are drawn over
  // one another, and at that magnification a reworded note is a red and green
  // smear across the frame. Backing off keeps the change in the middle and lets
  // the drawing around it carry the picture. The viewer zooms on wheel events,
  // so that is what this sends — one, at the middle of the canvas.
  if (zoomOut > 1) {
    await run(
      win,
      `(() => {
         const cv = document.getElementById("cv");
         const r = cv.getBoundingClientRect();
         cv.dispatchEvent(new WheelEvent("wheel", {
           deltaY: Math.log(${zoomOut}) / 0.0015,
           clientX: r.left + r.width / 2,
           clientY: r.top + r.height / 2,
           bubbles: true, cancelable: true,
         }));
       })();
       new Promise(r => setTimeout(r, 600));`,
    );
  }

  const state = await run(
    win,
    `(() => {
       const s = document.querySelector(".stage").getBoundingClientRect();
       const c = document.getElementById("cv").getBoundingClientRect();
       return { x: Math.round(s.x), y: Math.round(s.y),
                w: Math.round(s.width), h: Math.round(s.height),
                cx: Math.round(c.x + c.width / 2),
                cy: Math.round(c.y + c.height / 2),
                sheets: document.querySelectorAll(".sheet-row").length,
                changes: document.querySelectorAll(".change").length,
                hud: (document.getElementById("hud") || {}).textContent || "" };
     })()`,
  );
  if (!state.changes)
    return fail("the example compared without finding a single change");
  if (!state.hud.includes("%"))
    console.warn("capture-views: the viewer reported no zoom level");
  console.log(
    `example compared: ${state.sheets} sheets, ${state.changes} changes, ` +
      `viewer at ${state.hud.trim()}  ·  stage ${state.w}x${state.h} at ${state.x},${state.y}`,
  );
  // Width only, and against the viewport the window settled on rather than
  // the one asked for. The stage's own box ends one pixel below the viewport
  // at every height, so a height check here would always refuse; what that
  // last pixel actually means is that capturePage clips the final row, which
  // is why the frames come out a pixel shorter than the stage measures.
  if (state.x < 0 || state.y < 0 || state.x + state.w > vp.w)
    return fail(
      `the viewer sits at ${state.x},${state.y} and is ${state.w}x${state.h}, ` +
        `which does not fit a ${vp.w}x${vp.h} viewport — pass a larger ` +
        `--width and --height`,
    );

  fs.mkdirSync(out, { recursive: true });
  let shot = 0,
    seen = null;
  for (const m of MODES) {
    await run(
      win,
      `document.querySelector('#modes button[data-m="${m}"]').click();
       new Promise(r => setTimeout(r, 700));`,
    );
    const on = await run(
      win,
      `document.querySelector('#modes button[data-m="${m}"]').classList.contains("on")`,
    );
    if (!on) return fail(`clicking ${m} did not select it`);

    // The divider sits at a fraction of the whole sheet, so once the viewer is
    // zoomed into one change it is usually outside the frame, and Swipe comes
    // out looking exactly like Old. Put it down the middle of what is on screen,
    // the way a reader would drag it. The viewer captures the pointer on
    // pointerdown, which a synthetic event cannot satisfy, so this has to be a
    // real mouse press.
    if (m === "swipe") {
      for (const type of ["mouseDown", "mouseUp"])
        win.webContents.sendInputEvent({
          type,
          x: state.cx,
          y: state.cy,
          button: "left",
          clickCount: 1,
        });
      await wait(500);
      const at = await run(win, `document.getElementById("hud").textContent`);
      if (!at.includes("%")) return fail("the swipe drag lost the viewer");
    }

    // The crop is in CSS pixels; toPNG is told the ratio because it hands back
    // the 1x representation unless asked for the one actually painted.
    const img = await win.webContents.capturePage({
      x: Math.round(state.x * dip),
      y: Math.round(state.y * dip),
      width: Math.round(state.w * dip),
      height: Math.round(state.h * dip),
    });
    const png = img.toPNG();
    const file = path.join(out, `${m}.png`);
    fs.writeFileSync(file, png);

    // Read off the file's own header rather than worked out from what was
    // asked for. Every attempt at this that silently stayed 1x read fine in
    // the log, because the log was doing the multiplication itself.
    const got = { w: png.readUInt32BE(16), h: png.readUInt32BE(20) };
    // From the width, which is never clipped. The height is taken from the
    // file too rather than from the crop that was asked for, so the clipped
    // last row is recorded as the frames' real size instead of a size they
    // do not have.
    const ratio = got.w / state.w;
    if (!Number.isInteger(ratio) || !Number.isInteger(got.h / ratio))
      return fail(
        `${m}.png is ${got.w}x${got.h} for a ${state.w}x${state.h} crop, ` +
          `which is not a whole ratio`,
      );
    const css = { w: got.w / ratio, h: got.h / ratio };
    if (seen && (css.w !== seen.w || css.h !== seen.h))
      return fail(
        `${m}.png is ${css.w}x${css.h} css where the frames before it are ` +
          `${seen.w}x${seen.h}`,
      );
    seen = css;
    if (ratio < scale)
      return fail(
        `${m}.png came out at ${ratio}x and the frames need at least ` +
          `${scale}x. This desktop is scaled ${screen.getPrimaryDisplay().scaleFactor}x; ` +
          `raise it, or run this on a high-resolution display.`,
      );
    if (shot && ratio !== shot)
      return fail(`${m}.png is ${ratio}x where the frames before it are ${shot}x`);
    shot = ratio;
    console.log(
      `  ${m.padEnd(8)} ${css.w}x${css.h} css  ${got.w}x${got.h} px (${ratio}x)  ${file}`,
    );
  }

  // What the frames are, for build-shots.js: the size the page lays them out
  // at, and the ratio they were painted at. Without this the encoder would
  // have to guess which of the two it had been handed.
  fs.writeFileSync(
    path.join(out, "meta.json"),
    JSON.stringify({ css: seen, dpr: shot }, null, 2) + "\n",
  );
  console.log(`\n  meta.json  ${seen.w}x${seen.h} css at ${shot}x`);

  console.log("\nnow run: node tools/build-shots.js");
  app.quit();
});
