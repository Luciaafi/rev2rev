/**
 * The comparison, off the main thread.
 *
 * The page sends two files' bytes; this sends back the change list and the
 * images as Blobs. Nothing here touches the network — the only things it
 * loads are the engine and pdf.js, both served with the page.
 */

import { compare } from "./engine/compare.js";
import { checkChangeOrder } from "./engine/eco.js";
import { toCsv } from "./engine/csv.js";
import { setLogSink } from "./engine/util.js";

setLogSink((e) => postMessage({ type: "progress", ...e }));

/**
 * compare() writes each image through this, exactly as the CLI writes them to
 * disk. Here they are kept as Blobs under a key, and the page turns them into
 * object URLs — a blob URL made in a worker is not reliably readable from the
 * document.
 */
function store() {
  const blobs = {};
  return {
    blobs,
    async put(name, data) {
      blobs[name] = await data;
      return name;
    },
  };
}

onmessage = async (ev) => {
  const { id, oldFile, newFile, options, changeOrder, ecoOptions } = ev.data || {};
  try {
    const assets = store();
    const result = await compare(oldFile, newFile, options || {}, assets);
    if (changeOrder && changeOrder.trim()) {
      checkChangeOrder(result, changeOrder, ecoOptions || {});
    }
    const csv = toCsv(result);
    // the file bytes came in through here; don't send them back
    delete result.old.file;
    delete result.new.file;
    postMessage({ type: "done", id, result, csv, blobs: assets.blobs });
  } catch (e) {
    postMessage({
      type: "error",
      id,
      message: e && e.message ? e.message : String(e),
      stack: e && e.stack ? String(e.stack) : "",
    });
  }
};
