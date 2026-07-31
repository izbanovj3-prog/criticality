// k-eigenvalue via POWER ITERATION (fission-generation method), the approach
// MCNP/OpenMC use: transport a generation, count fission neutrons produced,
// renormalize, repeat. Discard inactive generations (source convergence),
// then average k over the active generations.

import type { Grid } from "./geometry.js";
import { majorant, clampCell } from "./geometry.js";
import type { Site } from "./transport.js";
import { transportNeutron } from "./transport.js";
import { mulberry32 } from "./rng.js";

// Per-generation snapshot, streamed to a live UI via the optional callback.
export interface GenInfo {
  gen: number; // 0-based generation index
  isActive: boolean;
  k: number; // this generation's k = produced / started
  started: number; // source neutrons started this generation
  produced: number; // fission neutrons banked this generation
  kMean: number; // running mean k over active generations so far (NaN if none)
  kStdErr: number; // running standard error over active generations so far
  entropy: number; // Shannon entropy of THIS generation's fission source [bits]
  entropyMax: number; // log2(mesh bins) — entropy of a perfectly uniform source
  flux: Float64Array; // live (un-normalized) track-length tally — caller snapshots
}

// Shannon entropy H = -sum p_i log2(p_i) of the fission-source spatial
// distribution over a coarse bins x bins mesh. Standard OpenMC/MCNP source-
// convergence diagnostic: H climbs from a localized source and plateaus once the
// fundamental mode is reached, which is what justifies the inactive-generation
// count. Purely a READ of the source bank — it draws no random numbers, so
// enabling it cannot perturb the transport results.
export function sourceEntropy(g: Grid, bank: Site[], bins: number): number {
  if (bank.length === 0) return 0;
  const W = g.nx * g.dx;
  const H = g.ny * g.dy;
  const counts = new Float64Array(bins * bins);
  for (const s of bank) {
    const ix = clampCell(Math.floor((s.x / W) * bins), bins);
    const iy = clampCell(Math.floor((s.y / H) * bins), bins);
    counts[iy * bins + ix]++;
  }
  const total = bank.length;
  let h = 0;
  for (const c of counts) {
    if (c > 0) {
      const p = c / total;
      h -= p * Math.log2(p);
    }
  }
  return h;
}

export interface KConfig {
  N: number; // neutrons per generation
  inactive: number; // discarded generations (converge spatial source)
  active: number; // tallied generations
  seed: number;
  entropyBins?: number; // coarse mesh side for the source-entropy diagnostic (default 8)
  // Optional live hook, called once per generation (used by the Web Worker).
  // Not cloneable across postMessage, so omit it when sending KConfig to a worker.
  onGeneration?: (info: GenInfo) => void;
}

export interface KResult {
  kMean: number; // mean k over active generations
  kStdErr: number; // standard error of the mean = std / sqrt(active)
  kInactive: number[]; // per-generation k, inactive (discarded)
  kActive: number[]; // per-generation k, active
  flux: Float64Array; // normalized track-length flux per cell
  runtimeMs: number;
}

// Initial fission source: N neutrons at random positions in the fissile region
// (any cell with Sigma_f > 0).
export function sampleInitialSource(g: Grid, N: number, rng: () => number): Site[] {
  const fissile: number[] = [];
  for (let i = 0; i < g.cells.length; i++) {
    if (g.materials[g.cells[i]].Sigma_f > 0) fissile.push(i);
  }
  const src: Site[] = [];
  if (fissile.length === 0) return src;
  for (let i = 0; i < N; i++) {
    const c = fissile[Math.floor(rng() * fissile.length)];
    const ix = c % g.nx;
    const iy = Math.floor(c / g.nx);
    src.push({ x: (ix + rng()) * g.dx, y: (iy + rng()) * g.dy });
  }
  return src;
}

// Renormalize the produced fission bank back to exactly N neutrons by resampling
// with replacement (keeps generation size constant; the spatial shape is what
// power iteration converges).
function renormalize(bank: Site[], N: number, rng: () => number): Site[] {
  if (bank.length === 0) return [];
  const out: Site[] = new Array(N);
  for (let i = 0; i < N; i++) {
    const s = bank[Math.floor(rng() * bank.length)];
    out[i] = { x: s.x, y: s.y };
  }
  return out;
}

function mean(a: number[]): number {
  let s = 0;
  for (const v of a) s += v;
  return a.length ? s / a.length : 0;
}

// Standard error of the mean using the sample standard deviation (n-1).
function stderr(a: number[]): number {
  if (a.length < 2) return 0;
  const m = mean(a);
  let v = 0;
  for (const x of a) v += (x - m) * (x - m);
  v /= a.length - 1;
  return Math.sqrt(v / a.length);
}

export function runKEigenvalue(g: Grid, cfg: KConfig): KResult {
  const t0 = Date.now();
  const rng = mulberry32(cfg.seed);
  const maj = majorant(g);

  let bank = sampleInitialSource(g, cfg.N, rng);
  const kInactive: number[] = [];
  const kActive: number[] = [];
  const flux = new Float64Array(g.nx * g.ny);
  let activeSource = 0; // total source neutrons across active generations

  const total = cfg.inactive + cfg.active;
  for (let gen = 0; gen < total; gen++) {
    const isActive = gen >= cfg.inactive;
    const tally = isActive ? flux : null;
    const started = bank.length;
    const next: Site[] = [];

    for (const site of bank) {
      // Each source neutron starts isotropic (2D: random angle).
      const th = 2 * Math.PI * rng();
      const n = { x: site.x, y: site.y, dirX: Math.cos(th), dirY: Math.sin(th) };
      const produced = transportNeutron(n, g, maj, rng, tally);
      for (const s of produced) next.push(s);
    }

    // k_eff(generation) = neutrons banked this generation / neutrons started.
    const k = started > 0 ? next.length / started : 0;
    if (isActive) {
      kActive.push(k);
      activeSource += started;
    } else {
      kInactive.push(k);
    }

    if (cfg.onGeneration) {
      // Entropy of the source that STARTED this generation (bank, pre-transport).
      const bins = cfg.entropyBins ?? 8;
      cfg.onGeneration({
        gen,
        isActive,
        k,
        started,
        produced: next.length,
        kMean: kActive.length ? mean(kActive) : NaN,
        kStdErr: kActive.length >= 2 ? stderr(kActive) : 0,
        entropy: sourceEntropy(g, bank, bins),
        entropyMax: Math.log2(bins * bins),
        flux,
      });
    }

    bank = renormalize(next, cfg.N, rng);
  }

  // Flux normalization: track-length / (cell area * total active source neutrons).
  const cellArea = g.dx * g.dy;
  if (activeSource > 0) {
    for (let i = 0; i < flux.length; i++) flux[i] /= cellArea * activeSource;
  }

  return {
    kMean: mean(kActive),
    kStdErr: stderr(kActive),
    kInactive,
    kActive,
    flux,
    runtimeMs: Date.now() - t0,
  };
}

// FREE-RUNNING evolution: like power iteration but with NO renormalization, so
// the neutron population is allowed to grow (k>1) or die out (k<1). This is the
// physical behaviour observed before renormalization — used by validation
// test #3 (the control / criticality check).
export interface FreeRunConfig {
  N0: number; // initial population
  generations: number; // max generations to evolve
  seed: number;
  cap?: number; // stop early if population exceeds this (avoid runaway memory)
}

export interface FreeRunResult {
  populations: number[]; // population at the start of each generation (+ final)
  ratios: number[]; // populations[i+1] / populations[i] (per-generation multiplication)
  kObserved: number; // mean ratio over generations with a healthy population
  extinct: boolean; // population reached zero
  runtimeMs: number;
}

export function runFreeRunning(g: Grid, cfg: FreeRunConfig): FreeRunResult {
  const t0 = Date.now();
  const rng = mulberry32(cfg.seed);
  const maj = majorant(g);
  const cap = cfg.cap ?? 200000;

  let bank = sampleInitialSource(g, cfg.N0, rng);
  const populations: number[] = [bank.length];
  let extinct = false;

  for (let gen = 0; gen < cfg.generations; gen++) {
    if (bank.length === 0) {
      extinct = true;
      break;
    }
    const next: Site[] = [];
    for (const site of bank) {
      const th = 2 * Math.PI * rng();
      const n = { x: site.x, y: site.y, dirX: Math.cos(th), dirY: Math.sin(th) };
      const produced = transportNeutron(n, g, maj, rng, null);
      for (const s of produced) next.push(s);
    }
    bank = next; // NO renormalization — population evolves freely
    populations.push(bank.length);
    if (bank.length > cap) break; // runaway growth — we've seen enough
  }
  if (bank.length === 0) extinct = true;

  const ratios: number[] = [];
  for (let i = 0; i + 1 < populations.length; i++) {
    ratios.push(populations[i] > 0 ? populations[i + 1] / populations[i] : 0);
  }
  // Observed k: mean per-generation ratio over generations whose starting
  // population is large enough that small-number noise doesn't dominate.
  const healthy: number[] = [];
  for (let i = 0; i + 1 < populations.length; i++) {
    if (populations[i] >= 100) healthy.push(populations[i + 1] / populations[i]);
  }
  const kObserved = healthy.length ? mean(healthy) : ratios.length ? ratios[ratios.length - 1] : 0;

  return { populations, ratios, kObserved, extinct, runtimeMs: Date.now() - t0 };
}
