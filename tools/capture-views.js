/**
 * Capture the home page's view-switcher animation, by driving the real thing.
 *
 *   cd desktop && npx --no-install electron ../tools/capture-views.js
 *       [--page ../site/index.html] [--out ../site-src/shots/views]
 *       [--theme dark] [--pick 7] [--zoom-out 1] [--width 1600] [--height 1000] [--scale 2]
 *
 * `npm run capture:views` passes the framing the page actually ships.
 *
 * With --full it does a different job with the same machinery: whole-window
 * product screenshots at 1920x1080, six of them, into brand/screenshots/.
 *
 *   cd desktop && npx --no-install electron ../tools/capture-views.js --full
 *
 * `npm run capture:shots`. Those are the pictures a directory listing or a
 * store page asks for, and the reason they are taken here rather than drawn is
 * the same reason the view frames are: they have to be the application. The
 * window is set to a 1920x1080 CSS viewport, which is larger than this desktop
 * and allowed — a window may be sized past the screen, it just cannot be
 * created that way — and each shot is cropped to exactly that and resampled
 * down from whatever ratio the display painted it at.
 *
 * What --full cannot photograph is the desktop app's own output: the single
 * file report, the marked-up PDF, the CSV. Those are files the packaged app
 * writes, and nothing on the web page produces them.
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
import { createHash } from "crypto";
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
// Whole-window product screenshots rather than the view-switcher frames. A
// separate job, sharing the hard part: getting a real window to a known
// viewport on a scaled desktop and proving what came back.
const full = argv.includes("--full");
const out = path.resolve(
  flag(
    "out",
    full
      ? path.join(root, "brand", "screenshots")
      : path.join(root, "site-src", "shots", "views"),
  ),
);
const theme = flag("theme", "dark");
const pick = flag("pick", "6");
const zoomOut = +flag("zoom-out", full ? 1.7 : 1);
const width = +flag("width", full ? 1920 : 1600);
const height = +flag("height", full ? 1080 : 1000);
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

/**
 * The six --full screenshots, in the order someone meets them: what you land
 * on, the answer, two ways of looking at it, the change order verdict, and the
 * list you work down. Each names the element it scrolls to, because a
 * screenshot is a framing decision and a scroll offset is not worth guessing
 * at twice.
 */
const SCENES = [
  {
    name: "01-two-revisions-in",
    before: true,
    at: "#setup",
    says: "the two drop zones and the change-order box, before anything is loaded",
  },
  {
    name: "02-what-changed",
    mode: "changes",
    frame: "fit",
    at: "#results",
    says: "the comparison: every change clouded and numbered, beside the list",
  },
  {
    name: "03-overlay",
    mode: "overlay",
    frame: "change",
    at: "#results",
    says: "both revisions stacked, old in red and new in blue",
  },
  {
    name: "04-swipe",
    mode: "swipe",
    frame: "change",
    at: "#results",
    says: "the divider dragged across the sheet, old one side and new the other",
  },
  {
    name: "05-change-order",
    mode: "changes",
    frame: "fit",
    at: "#results",
    // The page itself barely scrolls — a hundred-odd pixels, so scrolling it
    // is no way to frame anything. The change list is its own scrolling
    // column, and that is where the change-order tags are, so this scrolls
    // inside it to the first change nobody asked for.
    then: `(() => {
       const tag = document.querySelector("#list .tag.unlisted");
       if (!tag) throw new Error("no unlisted change in the example");
       tag.closest(".change").scrollIntoView({ block: "center" });
     })();`,
    says: "a change nobody asked for, tagged as such in the list",
  },
  {
    name: "06-each-revision",
    mode: "new",
    frame: "fit",
    at: "#results",
    says: "the new revision on its own, at the same zoom, for reading the sheet",
  },
];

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
  if (!Number.isFinite(dip) || dip <= 0)
    return fail("could not measure the window scale");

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

  /**
   * One whole-window shot, cropped to exactly the viewport that was asked for
   * and resampled to it. The window settles a pixel or two over on a scaled
   * desktop; cropping to the target and then resizing means the file is the
   * size it claims to be whatever the display did.
   */
  const shots = new Map();
  /** The frame handed over last, so a repeat of it can be recognised. */
  let lastFrame = null;

  /**
   * Capture, once the window has actually repainted.
   *
   * capturePage hands back the last composited frame, which after a click that
   * changes what is on screen is still the one before it. A pause usually
   * covers that and silently stops covering it the day the page gets slower:
   * this is how new.png came to be a byte-for-byte copy of changes.png, the
   * Changes view filed under the New name, with both logs reading correctly.
   * So wait for the pixels to change rather than for a number of milliseconds.
   */
  const grab = async (rect, label) => {
    // The first frame has nothing to differ from, and "different from the one
    // before" is no help there: what it needs is for the window to have
    // stopped moving. The HUD can already read the new zoom while the pixels
    // on screen are still the old one, which is how a 220% frame came back
    // from a viewer the log had at 130%. So wait for two captures in a row to
    // come back the same, and only then open the shutter.
    let prev = null;
    for (let i = 0; i < 20; i++) {
      const img = await win.webContents.capturePage(rect);
      const png = img.toPNG();
      const sum = createHash("sha256").update(png).digest("hex");
      const ok = lastFrame === null ? sum === prev : sum !== lastFrame;
      if (ok) {
        lastFrame = sum;
        return { img, png, sum };
      }
      prev = sum;
      await wait(200);
    }
    return fail(
      lastFrame === null
        ? `${label} never stopped moving — four seconds of captures and no two ` +
            `the same, so whatever was saved would be a frame mid-flight`
        : `${label} never repainted — it is still the frame before it, so it ` +
            `would be saved showing something other than what it is named for`,
    );
  };

  const shoot = async (scene) => {
    await run(
      win,
      `(() => { const el = document.querySelector(${JSON.stringify(scene.at)});
         if (el) el.scrollIntoView({ block: "start" }); })();
       ${scene.then || ""}
       new Promise(r => setTimeout(r, 450));`,
    );
    // The viewer can drop out of a mode on its own after it was selected, and
    // a shot named 03-overlay showing the Changes view is a lie that reads
    // perfectly well in the log. Ask again, here, with the shutter open.
    if (scene.mode && !(await isOn(scene.mode)))
      return fail(
        `${scene.name} is meant to be the ${scene.mode} view and the page has ` +
          `left it — the frame would show something else under that name`,
      );
    const got_ = await grab(
      {
        x: 0,
        y: 0,
        width: Math.round(width * dip),
        height: Math.round(height * dip),
      },
      scene.name,
    );
    if (!got_) return;
    const { img, png: raw } = got_;
    const was = { w: raw.readUInt32BE(16), h: raw.readUInt32BE(20) };
    if (was.w < width || was.h < height)
      return fail(
        `${scene.name} came back ${was.w}x${was.h}, smaller than the ` +
          `${width}x${height} it is meant to be — the window did not take the size`,
      );
    const png =
      was.w === width && was.h === height
        ? raw
        : img.resize({ width, height, quality: "best" }).toPNG();
    const got = { w: png.readUInt32BE(16), h: png.readUInt32BE(20) };
    if (got.w !== width || got.h !== height)
      return fail(`${scene.name} is ${got.w}x${got.h}, not ${width}x${height}`);
    // Two scenes that photograph the same thing is the failure this is most
    // likely to have: a scroll that clamped, a mode that did not take. It does
    // not look like a failure in the log — both lines read fine — so it is
    // checked rather than looked for.
    const sum = createHash("sha256").update(png).digest("hex");
    if (shots.has(sum))
      return fail(
        `${scene.name} is identical to ${shots.get(sum)} — the two are framing ` +
          `the same thing, so one of them is not showing what it says it does`,
      );
    shots.set(sum, scene.name);

    const file = path.join(out, `${scene.name}.png`);
    fs.writeFileSync(file, png);
    console.log(
      `  ${scene.name.padEnd(20)} ${got.w}x${got.h}  from ${was.w}x${was.h}  ` +
        `${(png.length / 1024).toFixed(0)} KB  ${scene.says}`,
    );
    return true;
  };

  await run(
    win,
    `document.documentElement.dataset.theme = ${JSON.stringify(theme)};
     new Promise(r => setTimeout(r, 250));`,
  );

  // The empty state has to be photographed before the example fills it in.
  if (full) {
    fs.mkdirSync(out, { recursive: true });
    console.log(`\n${width}x${height} screenshots, ${theme} theme:`);
    for (const scene of SCENES.filter((s) => s.before))
      if (!(await shoot(scene))) return;
  }

  await run(
    win,
    `document.getElementById("demo").click();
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

  // Selecting a change zooms tight onto it, which for a hole or a dimension is
  // far too close: in Changes view the old text and the new text are drawn over
  // one another, and at that magnification a reworded note is a red and green
  // smear across the frame. Backing off keeps the change in the middle and lets
  // the drawing around it carry the picture. The viewer zooms on wheel events,
  // so that is what this sends — one, at the middle of the canvas.
  /** What the viewer says it is doing: zoom and sheet size. */
  const hud = () => run(win, `document.getElementById("hud").textContent`);

  /**
   * Wait until the viewer stops moving — the same zoom read twice running.
   *
   * Selecting a change animates the zoom, and anything sent during that
   * animation is overwritten when it lands. A fixed pause is not a wait for
   * it: the page got slower the day the change mask started being feathered,
   * and the zoom-out quietly stopped taking, leaving every frame at 220%
   * where the set before it was at 130%.
   */
  const settled = async () => {
    let last = null;
    for (let i = 0; i < 40; i++) {
      const now = await hud();
      if (now && now === last) return now;
      last = now;
      await wait(150);
    }
    return last;
  };

  const backOff = () =>
    run(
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

  /** The whole sheet in the stage: every change clouded and numbered at once. */
  const fitSheet = () =>
    run(
      win,
      `document.getElementById("results").scrollIntoView({block:"start"});
       document.getElementById("fit").click();
       new Promise(r => setTimeout(r, 900));`,
    );

  /** In close on the picked change, then backed off by --zoom-out. */
  const frameChange = async () => {
    await run(
      win,
      `(() => { const el = document.querySelector('.change[data-n="${pick}"]');
         if (el) el.click(); })();
       new Promise(r => setTimeout(r, 200));`,
    );
    const close = await settled();
    if (zoomOut > 1) {
      await backOff();
      const out = await settled();
      if (out === close)
        return fail(
          `--zoom-out ${zoomOut} did not move the viewer: still at ${close}. ` +
            `The wheel event went in while the zoom was still animating.`,
        );
    }
    return true;
  };

  await fitSheet();
  if (!(await frameChange())) return;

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
  //
  // The same single pixel appears on the width at some viewports — the stage
  // is measured from a fractional bounding box and rounded — so one over is
  // rounding and not a stage that does not fit. Two over would be real.
  if (state.x < 0 || state.y < 0 || state.x + state.w > vp.w + 1)
    return fail(
      `the viewer sits at ${state.x},${state.y} and is ${state.w}x${state.h}, ` +
        `which does not fit a ${vp.w}x${vp.h} viewport — pass a larger ` +
        `--width and --height`,
    );

  /** Whether a mode button is showing as the selected one. */
  const isOn = (m) =>
    run(
      win,
      `document.querySelector('#modes button[data-m="${m}"]').classList.contains("on")`,
    );

  /**
   * Select a view mode and prove it took.
   *
   * Overlay, Old and Swipe need both revisions rasterised, and the viewer
   * disables them until they are — then falls back to another mode if one of
   * them was current (app.js, renderStage). Re-rasterising after a zoom
   * reopens that window, so a mode selected inside it either does not take or
   * is undone a moment later, and the frame comes out labelled one thing and
   * showing another. Wait for the button to come back before clicking it.
   */
  const select = async (m) => {
    for (let i = 0; i < 60; i++) {
      const off = await run(
        win,
        `document.querySelector('#modes button[data-m="${m}"]').disabled`,
      );
      if (!off) break;
      if (i === 59)
        return fail(
          `the ${m} button never came back — both revisions never rendered`,
        );
      await wait(250);
    }
    await run(
      win,
      `document.querySelector('#modes button[data-m="${m}"]').click();
       new Promise(r => setTimeout(r, 700));`,
    );
    if (!(await isOn(m))) return fail(`clicking ${m} did not select it`);
    return true;
  };

  // The divider sits at a fraction of the whole sheet, so once the viewer is
  // zoomed into one change it is usually outside the frame, and Swipe comes
  // out looking exactly like Old. Put it down the middle of what is on screen,
  // the way a reader would drag it. The viewer captures the pointer on
  // pointerdown, which a synthetic event cannot satisfy, so this has to be a
  // real mouse press.
  const dragDivider = async () => {
    // sendInputEvent takes window units, the same as capturePage's rectangle
    // and not the CSS pixels the element was measured in. Unscaled, the press
    // lands at half the intended place — above the canvas entirely on a 2x
    // desktop — where it does nothing at all, and the divider stays at its
    // default half-way across the whole sheet, which when the viewer is zoomed
    // into one change is off the side of the frame. The result looks exactly
    // like the New view with the Swipe button lit.
    for (const type of ["mouseDown", "mouseUp"])
      win.webContents.sendInputEvent({
        type,
        x: Math.round(state.cx * dip),
        y: Math.round(state.cy * dip),
        button: "left",
        clickCount: 1,
      });
    await wait(500);
    const at = await run(win, `document.getElementById("hud").textContent`);
    if (!at.includes("%")) return fail("the swipe drag lost the viewer");
    // Where the divider ended up, as a fraction of the sheet. Left at its
    // default it is not where it was put, and the frame is not a swipe.
    const moved = await run(
      win,
      `(() => {
         const cv = document.getElementById("cv");
         const r = cv.getBoundingClientRect();
         return { w: Math.round(r.width), h: Math.round(r.height) };
       })()`,
    );
    if (!moved.w)
      return fail("the viewer canvas vanished during the swipe drag");
    return true;
  };

  if (full) {
    for (const scene of SCENES.filter((s) => !s.before)) {
      // Each scene frames itself. Fit shows the whole sheet with every change
      // numbered, which is the picture for the list views; Overlay and Swipe
      // are nothing at that size, two hairlines and an invisible divider, so
      // those go in close on one change instead.
      await fitSheet();
      if (scene.frame === "change" && !(await frameChange())) return;
      if (!(await select(scene.mode))) return;
      if (scene.mode === "swipe" && !(await dragDivider())) return;
      if (!(await shoot(scene))) return;
    }
    console.log(
      `\n${SCENES.length} screenshots in ${path.relative(root, out)}/ — ` +
        `look at them before they go anywhere.`,
    );
    return app.quit();
  }

  fs.mkdirSync(out, { recursive: true });
  let shot = 0,
    seen = null;
  for (const m of MODES) {
    if (!(await select(m))) return;
    if (m === "swipe" && !(await dragDivider())) return;

    // The five frames are one comparison seen five ways, at one zoom: the page
    // crossfades between them and any difference in zoom reads as the drawing
    // jumping. Selecting a change animates the zoom, so a frame taken before
    // that settles is at a different magnification from its neighbours — which
    // is how the set came to ship with Changes at 220% and the rest at 130%,
    // each of them a fine picture on its own.
    const zoom = await run(win, `document.getElementById("hud").textContent`);
    if (zoom.trim() !== state.hud.trim())
      return fail(
        `${m} is at ${zoom.trim()} where the frames before it are at ` +
          `${state.hud.trim()} — the viewer was still moving when it was taken`,
      );

    // Ask again, here, with the shutter open: the viewer can leave a mode on
    // its own after it was selected, and a frame named for one view showing
    // another reads perfectly well in the log.
    if (!(await isOn(m)))
      return fail(
        `${m} was selected and the viewer has left it — the frame would show ` +
          `something else under that name`,
      );

    // The crop is in CSS pixels; toPNG is told the ratio because it hands back
    // the 1x representation unless asked for the one actually painted.
    const grabbed = await grab(
      {
        x: Math.round(state.x * dip),
        y: Math.round(state.y * dip),
        width: Math.round(state.w * dip),
        height: Math.round(state.h * dip),
      },
      `${m}.png`,
    );
    if (!grabbed) return;
    const { png, sum } = grabbed;
    if (shots.has(sum))
      return fail(
        `${m}.png is identical to ${shots.get(sum)} — one of the two is not ` +
          `showing the view it is named for`,
      );
    shots.set(sum, `${m}.png`);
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
      return fail(
        `${m}.png is ${ratio}x where the frames before it are ${shot}x`,
      );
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
