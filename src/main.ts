// UI thread: geometry editor + controls + render. ALL transport runs in the
// Web Worker (worker.ts); this file never does physics.

import type { Grid, Edges, BoundaryType } from "./geometry.js";
import type { Material } from "./materials.js";
import { kInf } from "./materials.js";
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
const MODERATOR = 1;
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

function handleRun(m: FromWorker) {
  if (m.type === "gen") {
    totalGens = m.inactive + m.active;
    gens.push({ gen: m.gen, k: m.k, isActive: m.isActive, kMean: m.kMean, kStdErr: m.kStdErr });
    renderPlot();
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
    setBusy(false);
  }
}

function startRun() {
  setBusy(true);
  gens = [];
  lastFlux = null;
  totalGens = 0;
  renderHeat();
  renderPlot();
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

// ---- validation suite -------------------------------------------------------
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
  readStatus.textContent = "running validation suite (3 benchmark tests)…";
  newWorker((m) => {
    if (m.type === "suiteTest") {
      appendTest(m.result);
    } else if (m.type === "suiteDone") {
      readStatus.textContent = m.allPass ? "validation: ALL TESTS PASSED ✓" : "validation: SOME TESTS FAILED ✗";
      setBusy(false);
    }
  }).postMessage({ type: "validate" } satisfies ToWorker);
}

// ---- run state --------------------------------------------------------------
function setBusy(busy: boolean) {
  btnRun.disabled = busy;
  btnValidate.disabled = busy;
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

// ---- init -------------------------------------------------------------------
renderPalette();
applyPreset("reflected");
renderHeat();
renderPlot();
readStatus.textContent = "ready — paint geometry, then Run";
