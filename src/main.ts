// UI thread: geometry editor + controls + render. ALL transport runs in the
// Web Worker (worker.ts); this file never does physics.

import type { Grid, Edges, BoundaryType } from "./geometry.js";
import type { Material } from "./materials.js";
import { kInf } from "./materials.js";
import { U235_THERMAL_6G, betaTotal, reactivityFromK } from "./kinetics.js";
import type { ToWorker, FromWorker, WireConfig } from "./protocol.js";
import type { TestResult } from "./suite.js";

// ---- material palette -------------------------------------------------------
interface MatDef {
  key: string;
  label: string;
  color: string;
  mat: Material;
}
const MATERIALS: MatDef[] = [
  { key: "fuel", label: "Fuel", color: "#f0a830", mat: { name: "fuel", Sigma_s: 0.3, Sigma_c: 0.1, Sigma_f: 0.1, nu: 2.5 } },
  { key: "moderator", label: "Mod", color: "#2e8bc0", mat: { name: "moderator", Sigma_s: 0.6, Sigma_c: 0.01, Sigma_f: 0, nu: 0 } },
  { key: "reflector", label: "Refl", color: "#7b9e87", mat: { name: "reflector", Sigma_s: 0.9, Sigma_c: 0.02, Sigma_f: 0, nu: 0 } },
  { key: "control", label: "Ctrl", color: "#d0455b", mat: { name: "control", Sigma_s: 0.1, Sigma_c: 0.9, Sigma_f: 0, nu: 0 } },
  { key: "void", label: "Void", color: "#11161d", mat: { name: "void", Sigma_s: 0, Sigma_c: 0, Sigma_f: 0, nu: 0 } },
];
const FUEL = 0;
const REFLECTOR = 2;
const CONTROL = 3;
const MAT_LIST = MATERIALS.map((m) => m.mat);
const MAT_RGB = MATERIALS.map((m) => hexToRgb(m.color));

function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---- DOM --------------------------------------------------------------------
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const editor = $("editor") as HTMLCanvasElement;
const heat = $("heat") as HTMLCanvasElement;
const plot = $("plot") as HTMLCanvasElement;
const ectx = editor.getContext("2d")!;
const hctx = heat.getContext("2d")!;
const pctx = plot.getContext("2d")!;
const elN = $("inN") as HTMLInputElement;
const elInactive = $("inInactive") as HTMLInputElement;
const elActive = $("inActive") as HTMLInputElement;
const elSeed = $("inSeed") as HTMLInputElement;
const elPreset = $("preset") as HTMLSelectElement;
const paletteEl = $("palette");
const edgesEl = $("edges");
const suiteEl = $("suite");
const btnRun = $("run") as HTMLButtonElement;
const btnStop = $("stop") as HTMLButtonElement;
const btnValidate = $("validate") as HTMLButtonElement;
const readK = $("readK");
const readGen = $("readGen");
const readPop = $("readPop");
const readStatus = $("readStatus");
// transient (point-kinetics) panel
const elMode = $("mode") as HTMLSelectElement;
const kinPanel = $("kinPanel");
const elDrho = $("inDrho") as HTMLInputElement;
const elKinTime = $("inKinTime") as HTMLInputElement;
const elKinDt = $("inKinDt") as HTMLInputElement;
const btnRunKin = $("runKin") as HTMLButtonElement;
const kinPlot = $("kinPlot") as HTMLCanvasElement;
const kctx = kinPlot.getContext("2d")!;
// live diagnostics panels (entropy + 1/sqrt(N) convergence)
const entPlot = $("entPlot") as HTMLCanvasElement;
const convPlot = $("convPlot") as HTMLCanvasElement;
const enctx = entPlot.getContext("2d")!;
const cvctx = convPlot.getContext("2d")!;
const readH = $("readH");
const readHplateau = $("readHplateau");
const readHmax = $("readHmax");
const readHsettle = $("readHsettle");
const readSigma = $("readSigma");
const readSlope = $("readSlope");
const readHist = $("readHist");
const readRhoBase = $("readRhoBase");
const readRhoTot = $("readRhoTot");
const readPeriod = $("readPeriod");
const readNend = $("readNend");
const kinStatus = $("kinStatus");

const eoff = document.createElement("canvas");
const eoffctx = eoff.getContext("2d")!;
const hoff = document.createElement("canvas");
const hoffctx = hoff.getContext("2d")!;

// ---- geometry state ---------------------------------------------------------
const N = 40; // grid is N x N cells, dx = dy = 1 cm
const cells = new Int32Array(N * N);
let activeMat = FUEL;
const edges: Edges = { left: "vacuum", right: "vacuum", top: "vacuum", bottom: "vacuum" };

function inBox(ix: number, iy: number, lo: number, hi: number): boolean {
  return ix >= lo && ix < hi && iy >= lo && iy < hi;
}

function applyPreset(name: string) {
  cells.fill(REFLECTOR);
  setEdges("vacuum");
  if (name === "infinite") {
    cells.fill(FUEL);
    setEdges("reflective");
  } else if (name === "bare") {
    cells.fill(FUEL);
    setEdges("vacuum");
  } else if (name === "reflected") {
    for (let iy = 0; iy < N; iy++) for (let ix = 0; ix < N; ix++) if (inBox(ix, iy, 10, 30)) cells[iy * N + ix] = FUEL;
  } else if (name === "control") {
    for (let iy = 0; iy < N; iy++) {
      for (let ix = 0; ix < N; ix++) {
        if (inBox(ix, iy, 10, 30)) cells[iy * N + ix] = FUEL;
      }
    }
    // insert a control cross through the core
    for (let iy = 10; iy < 30; iy++) for (let ix = 19; ix < 21; ix++) cells[iy * N + ix] = CONTROL;
    for (let ix = 10; ix < 30; ix++) for (let iy = 19; iy < 21; iy++) cells[iy * N + ix] = CONTROL;
  }
  drawEditor();
  renderEdges();
  invalidateStaticK(); // geometry changed -> stored k_eff is stale
}

function setEdges(b: BoundaryType) {
  edges.left = edges.right = edges.top = edges.bottom = b;
}

function currentGrid(): Grid {
  return { nx: N, ny: N, dx: 1, dy: 1, cells: Int32Array.from(cells), materials: MAT_LIST, edges: { ...edges } };
}

// ---- palette + edges UI -----------------------------------------------------
function renderPalette() {
  paletteEl.innerHTML = "";
  MATERIALS.forEach((m, i) => {
    const el = document.createElement("div");
    el.className = "swatch" + (i === activeMat ? " active" : "");
    el.innerHTML = `<div class="chip" style="background:${m.color}"></div><span>${m.label}</span>`;
    el.addEventListener("click", () => {
      activeMat = i;
      renderPalette();
    });
    paletteEl.appendChild(el);
  });
}

const EDGE_KEYS: Array<keyof Edges> = ["top", "bottom", "left", "right"];
function renderEdges() {
  edgesEl.innerHTML = "";
  for (const k of EDGE_KEYS) {
    const refl = edges[k] === "reflective";
    const b = document.createElement("button");
    b.className = "edge " + (refl ? "refl" : "vac");
    b.textContent = `${k[0].toUpperCase()}: ${refl ? "refl" : "vac"}`;
    b.addEventListener("click", () => {
      edges[k] = refl ? "vacuum" : "reflective";
      renderEdges();
      invalidateStaticK(); // boundary changed -> stored k_eff is stale
    });
    edgesEl.appendChild(b);
  }
}

// ---- editor rendering + painting -------------------------------------------
function drawEditor() {
  eoff.width = N;
  eoff.height = N;
  const img = eoffctx.createImageData(N, N);
  for (let i = 0; i < N * N; i++) {
    const [r, g, b] = MAT_RGB[cells[i]];
    img.data[i * 4] = r;
    img.data[i * 4 + 1] = g;
    img.data[i * 4 + 2] = b;
    img.data[i * 4 + 3] = 255;
  }
  eoffctx.putImageData(img, 0, 0);
  ectx.imageSmoothingEnabled = false;
  ectx.drawImage(eoff, 0, 0, editor.width, editor.height);
}

let painting = false;
function paintAt(e: MouseEvent) {
  const r = editor.getBoundingClientRect();
  const ix = Math.min(N - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * N)));
  const iy = Math.min(N - 1, Math.max(0, Math.floor(((e.clientY - r.top) / r.height) * N)));
  if (cells[iy * N + ix] !== activeMat) {
    cells[iy * N + ix] = activeMat;
    drawEditor();
    invalidateStaticK(); // geometry changed -> stored k_eff is stale
  }
}
editor.addEventListener("mousedown", (e) => {
  painting = true;
  paintAt(e);
});
editor.addEventListener("mousemove", (e) => {
  if (painting) paintAt(e);
});
window.addEventListener("mouseup", () => (painting = false));

// ---- flux color map: graphite -> cherenkov blue -> amber (white-hot) --------
function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}
function fluxColor(v: number): [number, number, number] {
  const stops: Array<[number, [number, number, number]]> = [
    [0.0, [14, 17, 22]],
    [0.18, [20, 52, 92]],
    [0.45, [63, 208, 255]],
    [0.78, [255, 179, 0]],
    [1.0, [255, 244, 214]],
  ];
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      const t = (v - t0) / (t1 - t0 || 1);
      return [lerp(c0[0], c1[0], t), lerp(c0[1], c1[1], t), lerp(c0[2], c1[2], t)];
    }
  }
  return stops[stops.length - 1][1];
}

let lastFlux: { flux: Float64Array; nx: number; ny: number } | null = null;
function renderHeat() {
  hctx.fillStyle = "#0e1116";
  hctx.fillRect(0, 0, heat.width, heat.height);
  if (!lastFlux) return;
  const { flux, nx, ny } = lastFlux;
  let max = 0;
  for (let i = 0; i < flux.length; i++) if (flux[i] > max) max = flux[i];
  if (max <= 0) return;
  hoff.width = nx;
  hoff.height = ny;
  const img = hoffctx.createImageData(nx, ny);
  for (let i = 0; i < flux.length; i++) {
    const v = Math.sqrt(flux[i] / max); // sqrt lifts dim reflector flux into view
    const [r, g, b] = fluxColor(v);
    img.data[i * 4] = r;
    img.data[i * 4 + 1] = g;
    img.data[i * 4 + 2] = b;
    img.data[i * 4 + 3] = 255;
  }
  hoffctx.putImageData(img, 0, 0);
  hctx.imageSmoothingEnabled = false;
  hctx.drawImage(hoff, 0, 0, heat.width, heat.height);
}

// ---- live k_eff plot --------------------------------------------------------
interface GenRec { gen: number; k: number; isActive: boolean; kMean: number; kStdErr: number; }
let gens: GenRec[] = [];
let totalGens = 0;
let kInfHint = 0;

function firstActiveGen(): number {
  const g = gens.find((x) => x.isActive);
  return g ? g.gen : 0;
}

function renderPlot() {
  const W = plot.width;
  const H = plot.height;
  const padL = 48;
  const padR = 12;
  const padT = 12;
  const padB = 24;
  pctx.fillStyle = "#0e1116";
  pctx.fillRect(0, 0, W, H);
  if (gens.length === 0) return;

  let kmin = Infinity;
  let kmax = -Infinity;
  for (const g of gens) {
    kmin = Math.min(kmin, g.k);
    kmax = Math.max(kmax, g.k);
  }
  if (kInfHint > 0) {
    kmin = Math.min(kmin, kInfHint);
    kmax = Math.max(kmax, kInfHint);
  }
  const span = Math.max(kmax - kmin, 0.05);
  kmin -= span * 0.15;
  kmax += span * 0.15;
  const xN = Math.max(totalGens, gens.length, 1);
  const px = (gen: number) => padL + (gen / Math.max(xN - 1, 1)) * (W - padL - padR);
  const py = (k: number) => padT + (1 - (k - kmin) / (kmax - kmin)) * (H - padT - padB);

  const inact = firstActiveGen();
  if (inact > 0) {
    pctx.fillStyle = "rgba(255,255,255,0.04)";
    pctx.fillRect(padL, padT, px(inact) - padL, H - padT - padB);
    pctx.strokeStyle = "rgba(127,160,190,0.5)";
    pctx.setLineDash([4, 4]);
    pctx.beginPath();
    pctx.moveTo(px(inact), padT);
    pctx.lineTo(px(inact), H - padT - padB);
    pctx.stroke();
    pctx.setLineDash([]);
  }

  pctx.strokeStyle = "#243140";
  pctx.lineWidth = 1;
  pctx.strokeRect(padL, padT, W - padL - padR, H - padT - padB);
  pctx.fillStyle = "#6b7c8f";
  pctx.font = "10px ui-monospace, monospace";
  for (let t = 0; t <= 4; t++) {
    const kv = kmin + (t / 4) * (kmax - kmin);
    const y = py(kv);
    pctx.fillText(kv.toFixed(3), 6, y + 3);
    pctx.strokeStyle = "rgba(36,49,64,0.6)";
    pctx.beginPath();
    pctx.moveTo(padL, y);
    pctx.lineTo(W - padR, y);
    pctx.stroke();
  }

  if (kInfHint > 0) {
    pctx.strokeStyle = "rgba(63,208,255,0.5)";
    pctx.setLineDash([2, 3]);
    pctx.beginPath();
    pctx.moveTo(padL, py(kInfHint));
    pctx.lineTo(W - padR, py(kInfHint));
    pctx.stroke();
    pctx.setLineDash([]);
  }

  pctx.fillStyle = "rgba(127,160,190,0.55)";
  for (const g of gens) pctx.fillRect(px(g.gen) - 1, py(g.k) - 1, 2, 2);

  const act = gens.filter((g) => g.isActive && Number.isFinite(g.kMean));
  if (act.length > 1) {
    pctx.fillStyle = "rgba(255,179,0,0.18)";
    pctx.beginPath();
    for (let i = 0; i < act.length; i++) pctx.lineTo(px(act[i].gen), py(act[i].kMean + act[i].kStdErr));
    for (let i = act.length - 1; i >= 0; i--) pctx.lineTo(px(act[i].gen), py(act[i].kMean - act[i].kStdErr));
    pctx.closePath();
    pctx.fill();

    pctx.strokeStyle = "#ffb300";
    pctx.lineWidth = 1.5;
    pctx.beginPath();
    for (let i = 0; i < act.length; i++) {
      const x = px(act[i].gen);
      const y = py(act[i].kMean);
      i === 0 ? pctx.moveTo(x, y) : pctx.lineTo(x, y);
    }
    pctx.stroke();
  }
}

// ---- live diagnostics: source entropy + 1/sqrt(N) convergence ----------------
// Both were previously offline-only (the verification harness in src/bench/).
// These render the SAME diagnostics live, from the per-generation worker stream.
interface EntRec { gen: number; h: number; }
interface ConvRec { m: number; sigma: number; } // m = active generations so far
let entHist: EntRec[] = [];
let convHist: ConvRec[] = [];
let entMax = 0;

const PLOT_BG = "#0e1116";
const PLOT_FRAME = "#243140";
const PLOT_MUTED = "#6b7c8f";

// Shared frame + grid so both diagnostic plots read as one instrument.
function plotFrame(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  pad: { l: number; r: number; t: number; b: number },
  yTicks: Array<{ y: number; label: string }>,
  xTicks: Array<{ x: number; label: string }>,
) {
  ctx.fillStyle = PLOT_BG;
  ctx.fillRect(0, 0, W, H);
  ctx.font = "10px ui-monospace, monospace";
  for (const t of yTicks) {
    ctx.strokeStyle = "rgba(36,49,64,0.6)";
    ctx.beginPath();
    ctx.moveTo(pad.l, t.y);
    ctx.lineTo(W - pad.r, t.y);
    ctx.stroke();
    ctx.fillStyle = PLOT_MUTED;
    ctx.fillText(t.label, 4, t.y + 3);
  }
  for (const t of xTicks) {
    ctx.strokeStyle = "rgba(36,49,64,0.45)";
    ctx.beginPath();
    ctx.moveTo(t.x, pad.t);
    ctx.lineTo(t.x, H - pad.b);
    ctx.stroke();
    ctx.fillStyle = PLOT_MUTED;
    ctx.fillText(t.label, t.x - 8, H - pad.b + 14);
  }
  ctx.strokeStyle = PLOT_FRAME;
  ctx.lineWidth = 1;
  ctx.strokeRect(pad.l, pad.t, W - pad.l - pad.r, H - pad.t - pad.b);
}

// Plateau = mean H over the converged tail; settle = first generation from which
// H stays within 1% of that plateau (same rule as the offline entropy study).
function entropyStats(): { plateau: number; settle: number } | null {
  if (entHist.length < 6) return null;
  const tail = entHist.slice(Math.floor(entHist.length * 0.7)).map((e) => e.h);
  const plateau = tail.reduce((a, b) => a + b, 0) / tail.length;
  const band = 0.01 * plateau;
  let settle = entHist.length - 1;
  for (let i = entHist.length - 1; i >= 0; i--) {
    if (Math.abs(entHist[i].h - plateau) <= band) settle = i;
    else break;
  }
  return { plateau, settle: entHist[settle].gen };
}

function renderEntropyPlot() {
  const W = entPlot.width;
  const H = entPlot.height;
  const pad = { l: 40, r: 12, t: 12, b: 24 };
  if (entHist.length === 0) {
    plotFrame(enctx, W, H, pad, [], []);
    return;
  }
  const hi = Math.max(entMax, ...entHist.map((e) => e.h)) * 1.06 || 1;
  const gMax = Math.max(totalGens, entHist.length, 2);
  const px = (g: number) => pad.l + (g / (gMax - 1)) * (W - pad.l - pad.r);
  const py = (h: number) => pad.t + (1 - h / hi) * (H - pad.t - pad.b);

  const yTicks = [];
  for (let b = 0; b <= Math.ceil(hi); b++) yTicks.push({ y: py(b), label: String(b) });
  const xTicks = [];
  const step = gMax <= 60 ? 10 : gMax <= 200 ? 40 : 100;
  for (let g = 0; g < gMax; g += step) xTicks.push({ x: px(g), label: String(g) });
  plotFrame(enctx, W, H, pad, yTicks, xTicks);

  // inactive-generation shading: the region whose k is discarded
  const inact = firstActiveGen();
  if (inact > 0) {
    enctx.fillStyle = "rgba(255,255,255,0.04)";
    enctx.fillRect(pad.l, pad.t, px(inact) - pad.l, H - pad.t - pad.b);
  }

  // H_max reference (uniform source)
  if (entMax > 0) {
    enctx.strokeStyle = "rgba(107,124,143,0.9)";
    enctx.setLineDash([3, 3]);
    enctx.beginPath();
    enctx.moveTo(pad.l, py(entMax));
    enctx.lineTo(W - pad.r, py(entMax));
    enctx.stroke();
    enctx.setLineDash([]);
  }

  // plateau + settle marker
  const st = entropyStats();
  if (st) {
    enctx.strokeStyle = "#3fd0ff";
    enctx.lineWidth = 1.2;
    enctx.setLineDash([3, 3]);
    enctx.beginPath();
    enctx.moveTo(pad.l, py(st.plateau));
    enctx.lineTo(W - pad.r, py(st.plateau));
    enctx.stroke();
    if (st.settle > 0) {
      enctx.beginPath();
      enctx.moveTo(px(st.settle), pad.t);
      enctx.lineTo(px(st.settle), H - pad.b);
      enctx.stroke();
    }
    enctx.setLineDash([]);
    enctx.fillStyle = "#3fd0ff";
    enctx.fillText(`plateau ${st.plateau.toFixed(2)}`, W - pad.r - 78, py(st.plateau) - 4);
  }

  // entropy curve
  enctx.strokeStyle = "#ffb300";
  enctx.lineWidth = 1.6;
  enctx.beginPath();
  entHist.forEach((e, i) => {
    const x = px(e.gen);
    const y = py(e.h);
    i === 0 ? enctx.moveTo(x, y) : enctx.lineTo(x, y);
  });
  enctx.stroke();
}

// Least-squares slope of log10(sigma) vs log10(m).
//
// sigma_m = s_m / sqrt(m) is only a 1/sqrt(m) law once the per-generation spread
// s_m has itself converged. Early active generations still carry correlation
// with the initial source, so s_m is still growing there and the running sigma
// falls SLOWER than 1/sqrt(m) — a real pre-asymptotic effect, not a bug. The fit
// therefore uses a fixed, disclosed asymptotic window (the most recent half of
// the points, floor 10), and the UI reports which window was used.
function convFit(): { slope: number; lo: number; n: number } {
  const valid = convHist.filter((p) => p.sigma > 0);
  if (valid.length < 6) return { slope: NaN, lo: 0, n: 0 };
  const mMax = valid[valid.length - 1].m;
  const lo = Math.max(10, Math.floor(mMax / 2));
  const pts = valid.filter((p) => p.m >= lo);
  if (pts.length < 4) return { slope: NaN, lo, n: pts.length };
  const xs = pts.map((p) => Math.log10(p.m));
  const ys = pts.map((p) => Math.log10(p.sigma));
  const n = xs.length;
  const sx = xs.reduce((a, b) => a + b, 0);
  const sy = ys.reduce((a, b) => a + b, 0);
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += xs[i] * xs[i];
    sxy += xs[i] * ys[i];
  }
  return { slope: (n * sxy - sx * sy) / (n * sxx - sx * sx), lo, n };
}

function renderConvPlot() {
  const W = convPlot.width;
  const H = convPlot.height;
  const pad = { l: 52, r: 12, t: 12, b: 24 };
  const pts = convHist.filter((p) => p.m >= 2 && p.sigma > 0);
  if (pts.length < 2) {
    plotFrame(cvctx, W, H, pad, [], []);
    return;
  }
  const lx = pts.map((p) => Math.log10(p.m));
  const ly = pts.map((p) => Math.log10(p.sigma));
  const x0 = Math.min(...lx) - 0.05;
  const x1 = Math.max(...lx) + 0.05;
  const y0 = Math.min(...ly) - 0.12;
  const y1 = Math.max(...ly) + 0.12;
  const px = (v: number) => pad.l + ((v - x0) / (x1 - x0 || 1)) * (W - pad.l - pad.r);
  const py = (v: number) => pad.t + (1 - (v - y0) / (y1 - y0 || 1)) * (H - pad.t - pad.b);

  const yTicks = [];
  for (const pcm of [10, 20, 50, 100, 200, 500, 1000, 2000]) {
    const y = py(Math.log10(pcm / 1e5));
    if (y > pad.t && y < H - pad.b) yTicks.push({ y, label: `${pcm}` });
  }
  const xTicks = [];
  for (const m of [2, 5, 10, 20, 50, 100, 200, 500, 1000]) {
    const x = px(Math.log10(m));
    if (x > pad.l && x < W - pad.r) xTicks.push({ x, label: String(m) });
  }
  plotFrame(cvctx, W, H, pad, yTicks, xTicks);

  cvctx.fillStyle = PLOT_MUTED;
  cvctx.fillText("σ (pcm)", 4, pad.t - 2);

  // ideal -1/2 reference anchored at the last point
  const lastX = lx[lx.length - 1];
  const lastY = ly[ly.length - 1];
  const refY = (x: number) => lastY - 0.5 * (x - lastX);
  cvctx.strokeStyle = "rgba(107,124,143,0.9)";
  cvctx.setLineDash([4, 3]);
  cvctx.beginPath();
  cvctx.moveTo(px(x0), py(refY(x0)));
  cvctx.lineTo(px(x1), py(refY(x1)));
  cvctx.stroke();
  cvctx.setLineDash([]);

  // fitted line, drawn only across the asymptotic window it was fitted over
  const f = convFit();
  if (Number.isFinite(f.slope)) {
    const xLo = Math.log10(f.lo);
    const fitY = (x: number) => lastY + f.slope * (x - lastX);
    cvctx.strokeStyle = "#3fd0ff";
    cvctx.lineWidth = 2.2;
    cvctx.beginPath();
    cvctx.moveTo(px(xLo), py(fitY(xLo)));
    cvctx.lineTo(px(x1), py(fitY(x1)));
    cvctx.stroke();
    cvctx.fillStyle = "#3fd0ff";
    cvctx.fillText(`fit ${f.slope.toFixed(3)}`, px(xLo) + 4, py(fitY(xLo)) - 6);
    // mark where the fit window starts
    cvctx.strokeStyle = "rgba(63,208,255,0.35)";
    cvctx.setLineDash([2, 3]);
    cvctx.beginPath();
    cvctx.moveTo(px(xLo), pad.t);
    cvctx.lineTo(px(xLo), H - pad.b);
    cvctx.stroke();
    cvctx.setLineDash([]);
  }

  // measured points
  cvctx.fillStyle = "#ffb300";
  for (let i = 0; i < pts.length; i++) cvctx.fillRect(px(lx[i]) - 1.5, py(ly[i]) - 1.5, 3, 3);
}

function resetDiagnostics() {
  entHist = [];
  convHist = [];
  entMax = 0;
  readH.textContent = "—";
  readHplateau.textContent = "—";
  readHmax.textContent = "—";
  readHsettle.textContent = "—";
  readSigma.textContent = "—";
  readSlope.textContent = "—";
  readHist.textContent = "—";
  renderEntropyPlot();
  renderConvPlot();
}

// ---- transient (point-kinetics) state ----------------------------------------
// Reactivity for the transient comes from the LAST COMPLETED static run:
// rho = (k_eff - 1)/k_eff. Kinetics never re-computes k. Geometry edits
// invalidate the stored k so the transient can't silently use a stale value.
let lastStaticK: number | null = null;
let kinData: { t: Float64Array; n: Float64Array } | null = null;
const KIN_BETA = betaTotal(U235_THERMAL_6G);

function fmtRho(rho: number): string {
  return `${(rho * 1e5).toFixed(0)} pcm (${(rho / KIN_BETA).toFixed(2)} $)`;
}

function currentRhoTotal(): number | null {
  if (lastStaticK === null) return null;
  const drho = (parseFloat(elDrho.value) || 0) * 1e-5; // pcm -> absolute
  return reactivityFromK(lastStaticK) + drho;
}

function updateKinReadouts() {
  if (lastStaticK === null) {
    readRhoBase.textContent = "—";
    readRhoTot.textContent = "—";
    btnRunKin.disabled = true;
    kinStatus.textContent = "run Static first to compute k_eff";
    return;
  }
  const rhoTot = currentRhoTotal()!;
  readRhoBase.textContent = fmtRho(reactivityFromK(lastStaticK));
  readRhoTot.textContent = fmtRho(rhoTot);
  btnRunKin.disabled = false;
  kinStatus.textContent =
    rhoTot >= KIN_BETA
      ? `⚠ ρ ≥ β — super-prompt-critical excursion (k_eff = ${lastStaticK.toFixed(5)})`
      : `ready — using k_eff = ${lastStaticK.toFixed(5)} from static run`;
}

function invalidateStaticK() {
  lastStaticK = null;
  updateKinReadouts();
}

function renderKinPlot() {
  const W = kinPlot.width;
  const H = kinPlot.height;
  const padL = 48;
  const padR = 12;
  const padT = 12;
  const padB = 24;
  kctx.fillStyle = "#0e1116";
  kctx.fillRect(0, 0, W, H);
  if (!kinData) return;
  const { t, n } = kinData;
  const tMax = t[t.length - 1];
  let nMin = Infinity;
  let nMax = -Infinity;
  for (let i = 0; i < n.length; i++) {
    nMin = Math.min(nMin, n[i]);
    nMax = Math.max(nMax, n[i]);
  }
  // log y-scale once the excursion spans decades, linear otherwise
  const useLog = nMax / Math.max(nMin, 1e-300) > 100;
  const tf = (v: number) => (useLog ? Math.log10(Math.max(v, 1e-300)) : v);
  let yLo = tf(Math.min(nMin, 1));
  let yHi = tf(Math.max(nMax, 1));
  const span = Math.max(yHi - yLo, useLog ? 0.1 : 0.05);
  yLo -= span * 0.1;
  yHi += span * 0.1;
  const px = (tt: number) => padL + (tt / Math.max(tMax, 1e-12)) * (W - padL - padR);
  const py = (v: number) => padT + (1 - (tf(v) - yLo) / (yHi - yLo)) * (H - padT - padB);

  kctx.strokeStyle = "#243140";
  kctx.lineWidth = 1;
  kctx.strokeRect(padL, padT, W - padL - padR, H - padT - padB);
  kctx.font = "10px ui-monospace, monospace";
  for (let i = 0; i <= 4; i++) {
    const yv = yLo + (i / 4) * (yHi - yLo);
    const y = padT + (1 - i / 4) * (H - padT - padB);
    kctx.fillStyle = "#6b7c8f";
    kctx.fillText(useLog ? `1e${yv.toFixed(1)}` : yv.toFixed(2), 6, y + 3);
    kctx.strokeStyle = "rgba(36,49,64,0.6)";
    kctx.beginPath();
    kctx.moveTo(padL, y);
    kctx.lineTo(W - padR, y);
    kctx.stroke();
  }
  kctx.fillStyle = "#6b7c8f";
  for (let i = 0; i <= 4; i++) {
    const tt = (i / 4) * tMax;
    kctx.fillText(`${tt >= 10 ? tt.toFixed(0) : tt.toFixed(1)}s`, px(tt) - 8, H - 8);
  }
  // n/n0 = 1 reference line
  kctx.strokeStyle = "rgba(63,208,255,0.5)";
  kctx.setLineDash([2, 3]);
  kctx.beginPath();
  kctx.moveTo(padL, py(1));
  kctx.lineTo(W - padR, py(1));
  kctx.stroke();
  kctx.setLineDash([]);
  // n(t)/n0 curve
  kctx.strokeStyle = "#ffb300";
  kctx.lineWidth = 1.5;
  kctx.beginPath();
  for (let i = 0; i < t.length; i++) {
    const x = px(t[i]);
    const y = py(n[i]);
    i === 0 ? kctx.moveTo(x, y) : kctx.lineTo(x, y);
  }
  kctx.stroke();
}

// ---- worker wiring ----------------------------------------------------------
let worker: Worker | null = null;
function killWorker() {
  if (worker) {
    worker.terminate();
    worker = null;
  }
}
function newWorker(onMsg: (m: FromWorker) => void): Worker {
  killWorker();
  worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<FromWorker>) => onMsg(e.data);
  return worker;
}

function clampInt(s: string, lo: number, hi: number, dflt: number): number {
  const v = parseInt(s, 10);
  if (!Number.isFinite(v)) return dflt;
  return Math.min(hi, Math.max(lo, v));
}

function clampFloat(s: string, lo: number, hi: number, dflt: number): number {
  const v = parseFloat(s);
  if (!Number.isFinite(v)) return dflt;
  return Math.min(hi, Math.max(lo, v));
}

function handleRun(m: FromWorker) {
  if (m.type === "gen") {
    totalGens = m.inactive + m.active;
    gens.push({ gen: m.gen, k: m.k, isActive: m.isActive, kMean: m.kMean, kStdErr: m.kStdErr });
    renderPlot();

    // --- live diagnostics ---
    entMax = m.entropyMax;
    entHist.push({ gen: m.gen, h: m.entropy });
    renderEntropyPlot();
    readH.textContent = `${m.entropy.toFixed(3)} bits`;
    readHmax.textContent = `${m.entropyMax.toFixed(2)} bits`;
    const st = entropyStats();
    readHplateau.textContent = st ? `${st.plateau.toFixed(3)} bits` : "—";
    // settle == 0 is a real result, not a missing one: the uniform initial source
    // is already at the fundamental mode for this geometry.
    readHsettle.textContent = st ? (st.settle === 0 ? "0 — start already at plateau" : String(st.settle)) : "—";

    if (m.isActive && m.kStdErr > 0) {
      const activeSoFar = gens.filter((x) => x.isActive).length;
      convHist.push({ m: activeSoFar, sigma: m.kStdErr });
      renderConvPlot();
      readSigma.textContent = `${(m.kStdErr * 1e5).toFixed(0)} pcm`;
      const f = convFit();
      readSlope.textContent = Number.isFinite(f.slope) ? `${f.slope.toFixed(3)} (m ≥ ${f.lo})` : "—";
      readHist.textContent = (activeSoFar * m.population).toLocaleString("en-US");
    }
    readGen.textContent = `${m.gen + 1} / ${totalGens}  (${m.isActive ? "active" : "inactive"})`;
    readPop.textContent = `${m.population} → ${m.produced}`;
    readK.textContent =
      m.isActive && Number.isFinite(m.kMean)
        ? `${m.kMean.toFixed(5)} ± ${m.kStdErr.toFixed(5)}`
        : `${m.k.toFixed(5)} (converging…)`;
  } else if (m.type === "flux") {
    lastFlux = m;
    renderHeat();
  } else if (m.type === "done") {
    readStatus.textContent = `done — k_eff = ${m.kMean.toFixed(5)} ± ${m.kStdErr.toFixed(5)}  (${m.runtimeMs} ms)`;
    lastStaticK = m.kMean; // transient mode reuses this k, never re-computes it
    setBusy(false);
    updateKinReadouts();
  }
}

function startRun() {
  setBusy(true);
  gens = [];
  lastFlux = null;
  totalGens = 0;
  renderHeat();
  renderPlot();
  resetDiagnostics();
  kInfHint = kInf(MAT_LIST[FUEL]);

  const cfg: WireConfig = {
    N: clampInt(elN.value, 100, 200000, 5000),
    inactive: clampInt(elInactive.value, 0, 2000, 30),
    active: clampInt(elActive.value, 1, 5000, 120),
    seed: (parseInt(elSeed.value, 10) || 1) >>> 0,
  };
  const msg: ToWorker = { type: "run", grid: currentGrid(), cfg };
  newWorker(handleRun).postMessage(msg);
  readStatus.textContent = `running… ${cfg.inactive} inactive + ${cfg.active} active gens, N=${cfg.N}`;
}

// ---- transient run ------------------------------------------------------------
function handleKin(m: FromWorker) {
  if (m.type !== "kineticsResult") return;
  kinData = { t: m.t, n: m.n };
  renderKinPlot();
  readPeriod.textContent = Number.isFinite(m.omega) && m.omega > 0 ? `${(1 / m.omega).toFixed(1)} s` : "—";
  const nEnd = m.n[m.n.length - 1];
  readNend.textContent = nEnd >= 1000 || nEnd < 0.01 ? nEnd.toExponential(2) : nEnd.toFixed(3);
  kinStatus.textContent =
    m.termination === "completed"
      ? `done — ρ=${fmtRho(m.rhoTotal)}, dt=${(m.dtUsed * 1e3).toFixed(3)} ms  (${m.runtimeMs} ms)`
      : `⚠ stopped at t=${m.t[m.t.length - 1].toFixed(3)} s: ${m.termination === "overflow" ? "n > 10¹²·n₀ (excursion)" : "n < 10⁻¹²·n₀"}`;
  setBusy(false);
}

function startKinetics() {
  const rhoTot = currentRhoTotal();
  if (rhoTot === null) return; // no completed static run to take k_eff from
  setBusy(true);
  kinData = null;
  renderKinPlot();
  const msg: ToWorker = {
    type: "kinetics",
    cfg: {
      params: U235_THERMAL_6G,
      rho: rhoTot,
      simTime: clampFloat(elKinTime.value, 0.1, 3600, 60),
      dt: clampFloat(elKinDt.value, 0.01, 1000, 1) * 1e-3, // ms -> s
    },
  };
  newWorker(handleKin).postMessage(msg);
  kinStatus.textContent = `integrating point kinetics… ρ = ${fmtRho(rhoTot)}`;
}

// ---- self-consistency checks (browser engine; NOT the benchmark verification)
function tagHtml(pass: boolean) {
  return `<span class="tag ${pass ? "pass" : "fail"}">${pass ? "PASS" : "FAIL"}</span>`;
}
function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function appendTest(r: TestResult) {
  const div = document.createElement("div");
  div.className = "test";
  div.innerHTML =
    `<div class="head">${tagHtml(r.pass)}<span class="name">${escapeHtml(r.name)}</span></div>` +
    `<div class="summary">${escapeHtml(r.summary)}</div>` +
    `<pre>${escapeHtml(r.rows.join("\n"))}</pre>`;
  suiteEl.appendChild(div);
}

function startValidation() {
  setBusy(true);
  suiteEl.innerHTML = "";
  readStatus.textContent = "running self-consistency checks (4 tests)…";
  newWorker((m) => {
    if (m.type === "suiteTest") {
      appendTest(m.result);
    } else if (m.type === "suiteDone") {
      readStatus.textContent = m.allPass ? "self-consistency checks: all passed ✓" : "self-consistency checks: SOME FAILED ✗";
      setBusy(false);
    }
  }).postMessage({ type: "validate" } satisfies ToWorker);
}

// ---- run state --------------------------------------------------------------
function setBusy(busy: boolean) {
  btnRun.disabled = busy;
  btnValidate.disabled = busy;
  btnRunKin.disabled = busy || lastStaticK === null;
  btnStop.disabled = !busy;
  if (!busy) killWorker();
}

btnRun.addEventListener("click", startRun);
btnValidate.addEventListener("click", startValidation);
btnStop.addEventListener("click", () => {
  killWorker();
  setBusy(false);
  readStatus.textContent = "stopped";
});
elPreset.addEventListener("change", () => applyPreset(elPreset.value));
// transient panel
elMode.addEventListener("change", () => kinPanel.classList.toggle("hidden", elMode.value !== "transient"));
elDrho.addEventListener("input", updateKinReadouts);
btnRunKin.addEventListener("click", startKinetics);

// ---- init -------------------------------------------------------------------
renderPalette();
applyPreset("reflected");
renderHeat();
renderPlot();
resetDiagnostics();
readStatus.textContent = "ready — paint geometry, then Run";
