/**
 * The only thing the window can reach outside itself.
 *
 * Five calls, each one the interface asks for by name. The page gets no file
 * system, no network and no Node — if it is ever pointed at something other
 * than our own interface, there is nothing here to take advantage of.
 */

const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("drawdiff", {
  /** Compare two drawings. Progress arrives through onProgress. */
  compare: (req) => ipcRenderer.invoke("compare", req),

  /** The two revisions of the worked example that ship with the app. */
  example: () => ipcRenderer.invoke("example"),

  /** Choose a PDF through the system dialog. */
  pick: (title) => ipcRenderer.invoke("pick", title),

  /** Write the report, the marked-up PDF or the table. Returns where it went. */
  save: (kind) => ipcRenderer.invoke("save", kind),

  /** Where a dropped file is on disk, which the page itself is not told. */
  pathFor: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return null;
    }
  },

  onProgress: (fn) => ipcRenderer.on("progress", (_e, m) => fn(m)),
  onMenu: (fn) => ipcRenderer.on("menu", (_e, what) => fn(what)),
});
