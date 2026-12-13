/**
 * Where generated images go: a folder next to the report, or inlined as data
 * URLs for a single file you can email.
 */

import fs from "fs";
import path from "path";

const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" };

export function folderAssets(outDir, sub = "assets") {
  const dir = path.join(outDir, sub);
  fs.mkdirSync(dir, { recursive: true });
  let bytes = 0;
  return {
    kind: "folder",
    get bytes() {
      return bytes;
    },
    async put(name, buf) {
      fs.writeFileSync(path.join(dir, name), buf);
      bytes += buf.length;
      return `${sub}/${name}`;
    },
  };
}

export function inlineAssets() {
  let bytes = 0;
  return {
    kind: "inline",
    get bytes() {
      return bytes;
    },
    async put(name, buf) {
      bytes += buf.length;
      const mime = MIME[path.extname(name).toLowerCase()] || "application/octet-stream";
      return `data:${mime};base64,${buf.toString("base64")}`;
    },
  };
}
