/**
 * drawdiff, as a desktop app.
 *
 * The window shows the same interface as the web version. The difference is
 * what sits behind it: the Node engine, which is faster, can write the
 * single-file report and the marked-up PDF, and reads the drawings straight
 * from disk. The comparison runs in a worker thread so the window keeps
 * drawing while it works.
 *
 * Nothing here opens a socket. The app never asks for the network.
 */

import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from "electron";
import path from "path";
import fs from "fs";
import os from "os";
import { fileURLToPath, pathToFileURL } from "url";
import { Worker } from "worker_threads";

const here = path.dirname(fileURLToPath(import.meta.url));
const EXAMPLE = [
  path.join(here, "example", "NE-2043-revA.pdf"),
  path.join(here, "example", "NE-2043-revB.pdf"),
];

let win = null;
let last = null; // { result, csv, dir, newPath }

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: "#ffffff",
    title: "drawdiff",
    show: false,
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });
  win.once("ready-to-show", () => win.show());
  win.loadFile(path.join(here, "renderer", "index.html"));

  // Nothing in this app needs the network, and a drawing must never reach it.
  win.webContents.session.webRequest.onBeforeRequest((details, cb) => {
    cb({ cancel: /^https?:/i.test(details.url) });
  });
  // links in the interface open in the browser, not in the app's own window
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
}

// ------------------------------------------------------------------ menu ---
function buildMenu() {
  const send = (what) => () => win && win.webContents.send("menu", what);
  const template = [
    {
      label: "&File",
      submenu: [
        { label: "Open previous revision…", accelerator: "CmdOrCtrl+O", click: send("open-old") },
        { label: "Open new revision…", accelerator: "CmdOrCtrl+Shift+O", click: send("open-new") },
        { label: "Load the example", click: send("example") },
        { type: "separator" },
        { label: "Compare", accelerator: "CmdOrCtrl+Return", click: send("compare") },
        { type: "separator" },
        { label: "Save report…", accelerator: "CmdOrCtrl+S", click: send("save-report") },
        { label: "Save marked-up PDF…", click: send("save-pdf") },
        { label: "Save change table…", click: send("save-csv") },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "&View",
      submenu: [
        { role: "reload" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        { role: "toggleDevTools" },
      ],
    },
    {
      label: "&Help",
      submenu: [
        {
          label: "About drawdiff",
          click: () =>
            dialog.showMessageBox(win, {
              type: "info",
              title: "drawdiff",
              message: `drawdiff ${app.getVersion()}`,
              detail:
                "Compares two revisions of an engineering drawing and lists what changed.\n\n" +
                "Everything happens on this computer. The app makes no network requests, " +
                "and no drawing is ever uploaded.\n\n" +
                "Keys: ↑ and ↓ step through the changes, [ and ] through the sheets, " +
                "1–5 switch view, F fits the sheet.",
              buttons: ["Close"],
            }),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ------------------------------------------------------------ comparing ---
function scratch() {
  const dir = path.join(os.tmpdir(), "drawdiff", String(Date.now()));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Run one comparison in a worker thread, reporting progress as it goes. */
function compareInWorker(job) {
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(here, "engine-worker.js"), { workerData: job });
    w.on("message", (m) => {
      if (m.type === "progress") {
        if (win) win.webContents.send("progress", m);
      } else if (m.type === "done") {
        resolve(m);
        w.terminate();
      } else if (m.type === "error") {
        reject(new Error(m.message));
        w.terminate();
      }
    });
    w.on("error", reject);
    w.on("exit", (code) => {
      if (code !== 0) reject(new Error(`the comparison stopped unexpectedly (${code})`));
    });
  });
}

ipcMain.handle("compare", async (_e, req) => {
  const dir = scratch();
  const oldPath = req.old.path;
  const newPath = req.new.path;
  if (!oldPath || !newPath) throw new Error("could not find one of the files on disk");
  const m = await compareInWorker({
    oldFile: oldPath,
    newFile: newPath,
    outDir: dir,
    options: req.options || {},
    changeOrder: req.changeOrder || "",
  });
  // What is kept keeps the image references as written — "assets/x.jpg",
  // relative to the scratch folder — because that is what the report writer
  // needs to inline them later. The window gets its own copy, with those
  // references turned into URLs it can load.
  last = { result: m.result, csv: m.csv, dir, newPath };
  const forWindow = structuredClone(m.result);
  const url = (ref) => (ref ? pathToFileURL(path.join(dir, ref)).href : null);
  for (const s of forWindow.sheets) {
    if (s.image) {
      s.image.old = url(s.image.old);
      s.image.new = url(s.image.new);
      s.image.mask = url(s.image.mask);
    }
    for (const r of s.regions || []) {
      if (r.crops) {
        r.crops.before = url(r.crops.before);
        r.crops.after = url(r.crops.after);
      }
    }
  }
  return { result: forWindow, csv: m.csv };
});

ipcMain.handle("example", async () => EXAMPLE.map((p) => ({ name: path.basename(p), path: p })));

ipcMain.handle("pick", async (_e, title) => {
  const r = await dialog.showOpenDialog(win, {
    title,
    properties: ["openFile"],
    filters: [{ name: "Drawings", extensions: ["pdf"] }],
  });
  if (r.canceled || !r.filePaths.length) return null;
  return { name: path.basename(r.filePaths[0]), path: r.filePaths[0] };
});

// --------------------------------------------------------------- saving ---
const stem = () => {
  if (!last) return "comparison";
  const a = path.basename(last.result.old.name || "old", ".pdf");
  const b = path.basename(last.result.new.name || "new", ".pdf");
  return `${a} to ${b}`.replace(/[\\/:*?"<>|]/g, "-");
};

ipcMain.handle("save", async (_e, kind) => {
  if (!last) throw new Error("there is nothing to save yet");
  const specs = {
    report: { name: `${stem()} report.html`, filters: [{ name: "Report", extensions: ["html"] }] },
    pdf: { name: `${stem()} marked up.pdf`, filters: [{ name: "PDF", extensions: ["pdf"] }] },
    csv: { name: `${stem()}.csv`, filters: [{ name: "Table", extensions: ["csv"] }] },
  };
  const spec = specs[kind];
  if (!spec) throw new Error(`unknown thing to save: ${kind}`);
  const r = await dialog.showSaveDialog(win, { defaultPath: spec.name, filters: spec.filters });
  if (r.canceled || !r.filePath) return null;

  const m = await new Promise((resolve, reject) => {
    const w = new Worker(path.join(here, "engine-worker.js"), {
      workerData: {
        write: kind,
        result: last.result,
        csv: last.csv,
        dir: last.dir,
        newFile: last.newPath,
        to: r.filePath,
      },
    });
    w.on("message", (x) => (x.type === "error" ? reject(new Error(x.message)) : resolve(x)));
    w.on("error", reject);
  });
  if (kind !== "csv") shell.showItemInFolder(m.file || r.filePath);
  return m.file || r.filePath;
});

// ------------------------------------------------------------------ app ---
app.whenReady().then(() => {
  buildMenu();
  createWindow();
  app.on("activate", () => {
    if (!BrowserWindow.getAllWindows().length) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("quit", () => {
  // the scratch images were only ever for this session
  try {
    if (last && last.dir) fs.rmSync(last.dir, { recursive: true, force: true });
  } catch {
    /* the operating system will clear its own temp folder */
  }
});
