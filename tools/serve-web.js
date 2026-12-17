/**
 * Serve web/ for local testing. node tools/serve-web.js [port] [folder]
 * Module workers and ES modules need http, not file://.
 * The folder defaults to web/; pass site/ to test what a host would serve.
 */

import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.argv[2] || 8777);
const dir = path.join(here, "..", process.argv[3] || "web");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".pfb": "application/octet-stream",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  // Without these the demo film arrives as application/octet-stream, which is
  // not what a host sends, so testing it here would not test what ships.
  ".webm": "video/webm",
  ".mp4": "video/mp4",
};

http
  .createServer((req, res) => {
    const url = decodeURIComponent(req.url.split("?")[0]);
    const rel = url === "/" ? "index.html" : url.replace(/^\/+/, "");
    let file = path.join(dir, rel);
    // A folder means its index.html, the way a static host serves it, so
    // /pricing/ here is the same page it will be once deployed.
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end("not found");
      return;
    }
    res.writeHead(200, {
      "content-type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream",
      "cache-control": "no-store",
    });
    fs.createReadStream(file).pipe(res);
  })
  .listen(port, () => process.stdout.write(`http://localhost:${port}\n`));
