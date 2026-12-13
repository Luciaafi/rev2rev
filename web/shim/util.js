/**
 * Browser stand-in for src/util.js.
 *
 * Same exports, but progress goes to a callback the worker forwards to the
 * page instead of to a terminal, and the ANSI colour helpers are no-ops.
 */

let sink = null;

/** @param {null|(e:{kind:string,text:string,ms?:number})=>void} fn */
export function setLogSink(fn) {
  sink = fn;
}

export function setQuiet() {
  /* the page decides what it shows */
}

function emit(kind, text, ms) {
  if (sink) {
    try {
      sink({ kind, text, ms });
    } catch {
      /* a broken sink must not stop the comparison */
    }
  }
}

export function log(...a) {
  emit("log", a.join(" "));
}

let lastStep = null;
export function step(msg) {
  lastStep = { msg, t: Date.now() };
  emit("step", msg);
}

export function done(extra) {
  const ms = lastStep ? Date.now() - lastStep.t : 0;
  emit("done", (lastStep ? lastStep.msg : "") + (extra ? " " + extra : ""), ms);
  lastStep = null;
}

const asis = (s) => String(s);
export const dim = asis;
export const bold = asis;
export const red = asis;
export const green = asis;
export const yellow = asis;
export const cyan = asis;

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
