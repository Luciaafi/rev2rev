let VERBOSE = true;

export function setQuiet(q) {
  VERBOSE = !q;
}

export function log(...a) {
  if (VERBOSE) process.stderr.write(a.join(" ") + "\n");
}

let lastStep = null;
export function step(msg) {
  if (!VERBOSE) return;
  lastStep = { msg, t: Date.now() };
  process.stderr.write("  " + msg + " ... ");
}

export function done(extra) {
  if (!VERBOSE) return;
  const ms = lastStep ? Date.now() - lastStep.t : 0;
  process.stderr.write((extra ? extra + " " : "") + dim(`(${fmtMs(ms)})`) + "\n");
  lastStep = null;
}

const useColour = process.stderr.isTTY && !process.env.NO_COLOR;
const wrap = (code) => (s) => (useColour ? `\u001b[${code}m${s}\u001b[0m` : String(s));
export const dim = wrap(2);
export const bold = wrap(1);
export const red = wrap(31);
export const green = wrap(32);
export const yellow = wrap(33);
export const cyan = wrap(36);

export function fmtMs(ms) {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

export function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function round(v, p = 2) {
  const m = 10 ** p;
  return Math.round(v * m) / m;
}

/** Mean + median of a numeric array (median copies and sorts). */
export function stats(arr) {
  if (!arr.length) return { mean: 0, median: 0 };
  let sum = 0;
  for (const v of arr) sum += v;
  const s = [...arr].sort((a, b) => a - b);
  return { mean: sum / arr.length, median: s[s.length >> 1] };
}

export class Timer {
  constructor() {
    this.t0 = Date.now();
    this.marks = {};
  }
  mark(name) {
    this.marks[name] = (this.marks[name] || 0) + (Date.now() - this.t0);
    this.t0 = Date.now();
  }
  get total() {
    return Object.values(this.marks).reduce((a, b) => a + b, 0);
  }
}
