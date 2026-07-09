// One-group benchmark transport for ANALYTIC critical geometries (Phase 5A).
//
// Unlike the UI engine (2D Cartesian grid, in-plane directions), this harness is
// built to reproduce PUBLISHED one-group analytic criticality benchmarks, so it
// must match their exact definitions:
//   * isotropic directions in 3D (mu = z-cosine uniform on [-1,1]),
//   * bare homogeneous convex regions with a vacuum surface,
//   * infinite extent in the transverse direction(s).
// Geometry is analytic (no staircasing), which matters for pcm-level accuracy.
//
// Transport is DELTA-TRACKING on a majorant >= Sigma_t. For a single homogeneous
// material with majorant == Sigma_t there are no virtual collisions (it reduces
// to analog free-flight); setting majorant > Sigma_t introduces virtual
// collisions and MUST leave k_eff unchanged (a delta-tracking self-check).

import { mulberry32 } from "../rng.js";
import type { RNG } from "../rng.js";
import type { Material } from "../materials.js";
import { Sigma_t } from "../materials.js";

export type Geometry =
  | { kind: "infinite" } // no leakage -> k_inf
  | { kind: "slab"; halfThickness: number } // |x| < a ; infinite in y,z
  | { kind: "cylinder"; radius: number }; // x^2 + y^2 < R^2 ; infinite in z

export interface Site {
  x: number;
  y: number;
}

// c = (nu*Sigma_f + Sigma_s) / Sigma_t : mean secondaries produced per collision.
// c > 1 is necessary for a finite critical size to exist.
export function secondariesPerCollision(m: Material): number {
  return (m.nu * m.Sigma_f + m.Sigma_s) / Sigma_t(m);
}

// Mean free path [cm].
export function meanFreePath(m: Material): number {
  return 1 / Sigma_t(m);
}

function inside(g: Geometry, x: number, y: number): boolean {
  switch (g.kind) {
    case "infinite":
      return true;
    case "slab":
      return Math.abs(x) < g.halfThickness;
    case "cylinder":
      return x * x + y * y < g.radius * g.radius;
  }
}

// Isotropic direction on the unit sphere: cos(theta)=2u-1, phi uniform.
function isotropic3D(rng: RNG): [number, number, number] {
  const w = 2 * rng() - 1; // z-cosine
  const s = Math.sqrt(Math.max(0, 1 - w * w));
  const phi = 2 * Math.PI * rng();
  return [s * Math.cos(phi), s * Math.sin(phi), w];
}

export type InitialSource = "uniform" | "point";

// Initial fission source. "uniform" fills the region; "point" places every
// neutron at one off-centre location so source convergence (and its Shannon
// entropy) visibly climbs to the fundamental-mode plateau.
function sampleSource(g: Geometry, n: number, rng: RNG, mode: InitialSource): Site[] {
  if (mode === "point") {
    let x = 0;
    let y = 0;
    if (g.kind === "slab") x = 0.7 * g.halfThickness;
    else if (g.kind === "cylinder") x = 0.7 * g.radius;
    const src: Site[] = new Array(n);
    for (let i = 0; i < n; i++) src[i] = { x, y };
    return src;
  }
  const src: Site[] = new Array(n);
  for (let i = 0; i < n; i++) {
    if (g.kind === "slab") {
      src[i] = { x: (2 * rng() - 1) * g.halfThickness, y: 0 };
    } else if (g.kind === "cylinder") {
      const r = g.radius * Math.sqrt(rng()); // uniform in disk
      const phi = 2 * Math.PI * rng();
      src[i] = { x: r * Math.cos(phi), y: r * Math.sin(phi) };
    } else {
      src[i] = { x: 0, y: 0 };
    }
  }
  return src;
}

// Shannon entropy H = -sum p_i log2(p_i) of the fission-source spatial
// distribution over a fixed mesh (slab: bins in x; cylinder: bins^2 in x-y).
// Standard OpenMC/MCNP source-convergence diagnostic. Max is log2(#bins).
function shannonEntropy(g: Geometry, bank: Site[], bins: number): number {
  if (bank.length === 0 || g.kind === "infinite") return 0;
  let counts: Float64Array;
  if (g.kind === "slab") {
    const a = g.halfThickness;
    counts = new Float64Array(bins);
    for (const s of bank) {
      let b = Math.floor(((s.x + a) / (2 * a)) * bins);
      b = b < 0 ? 0 : b >= bins ? bins - 1 : b;
      counts[b]++;
    }
  } else {
    const R = g.radius;
    counts = new Float64Array(bins * bins);
    for (const s of bank) {
      let ix = Math.floor(((s.x + R) / (2 * R)) * bins);
      let iy = Math.floor(((s.y + R) / (2 * R)) * bins);
      ix = ix < 0 ? 0 : ix >= bins ? bins - 1 : ix;
      iy = iy < 0 ? 0 : iy >= bins ? bins - 1 : iy;
      counts[iy * bins + ix]++;
    }
  }
  const total = bank.length;
  let H = 0;
  for (const c of counts) {
    if (c > 0) {
      const p = c / total;
      H -= p * Math.log2(p);
    }
  }
  return H;
}

// Transport one neutron (born isotropically at x0,y0) until it dies. Returns the
// fission sites banked for the next generation. The region is convex with a
// vacuum exterior, so a flight that ends outside the region has leaked.
function transport(g: Geometry, m: Material, majorant: number, rng: RNG, x0: number, y0: number): Site[] {
  const St = Sigma_t(m);
  const Ss = m.Sigma_s;
  const Sc = m.Sigma_c;
  let [ux, uy, uz] = isotropic3D(rng);
  let x = x0;
  let y = y0;
  let z = 0;
  const bank: Site[] = [];
  for (;;) {
    // Delta-tracking free flight: s = -ln(xi) / Sigma_majorant
    const s = -Math.log(rng()) / majorant;
    x += ux * s;
    y += uy * s;
    z += uz * s;
    if (!inside(g, x, y)) return bank; // crossed the vacuum surface -> leakage
    // Real-vs-virtual collision: real with prob Sigma_t / majorant.
    if (rng() * majorant >= St) continue; // virtual collision
    // Real collision: P_scatter=Ss/St, P_capture=Sc/St, P_fission=Sf/St.
    const xi = rng() * St;
    if (xi < Ss) {
      [ux, uy, uz] = isotropic3D(rng); // isotropic scatter
    } else if (xi < Ss + Sc) {
      return bank; // capture
    } else {
      // fission: bank floor(nu + xi) neutrons (unbiased, E[floor(nu+U)] = nu)
      const count = Math.floor(m.nu + rng());
      for (let i = 0; i < count; i++) bank.push({ x, y });
      return bank;
    }
  }
}

function renormalize(bank: Site[], N: number, rng: RNG): Site[] {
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

function stderr(a: number[]): number {
  if (a.length < 2) return 0;
  const m = mean(a);
  let v = 0;
  for (const x of a) v += (x - m) * (x - m);
  return Math.sqrt(v / (a.length - 1) / a.length);
}

export interface BenchConfig {
  N: number;
  inactive: number;
  active: number;
  seed: number;
  majorantFactor?: number; // majorant = Sigma_t * factor (>=1); default 1
  initialSource?: InitialSource; // default "uniform"
  entropyBins?: number; // if set, record per-generation source Shannon entropy
}

export interface BenchResult {
  kMean: number;
  kStdErr: number;
  kActive: number[];
  kPerGen: number[]; // k for every generation (inactive + active)
  entropyPerGen: number[]; // source Shannon entropy per generation (if entropyBins set)
  c: number;
  runtimeMs: number;
}

// k-eigenvalue by power iteration on an analytic bare geometry.
export function runKEig(g: Geometry, m: Material, cfg: BenchConfig): BenchResult {
  const t0 = Date.now();
  const rng = mulberry32(cfg.seed);
  const majorant = Sigma_t(m) * (cfg.majorantFactor ?? 1);
  let bank = sampleSource(g, cfg.N, rng, cfg.initialSource ?? "uniform");
  const kActive: number[] = [];
  const kPerGen: number[] = [];
  const entropyPerGen: number[] = [];
  const total = cfg.inactive + cfg.active;
  for (let gen = 0; gen < total; gen++) {
    if (cfg.entropyBins) entropyPerGen.push(shannonEntropy(g, bank, cfg.entropyBins));
    const started = bank.length;
    const next: Site[] = [];
    for (const site of bank) {
      const produced = transport(g, m, majorant, rng, site.x, site.y);
      for (const s of produced) next.push(s);
    }
    const k = started > 0 ? next.length / started : 0;
    kPerGen.push(k);
    if (gen >= cfg.inactive) kActive.push(k);
    bank = renormalize(next, cfg.N, rng);
  }
  return {
    kMean: mean(kActive),
    kStdErr: stderr(kActive),
    kActive,
    kPerGen,
    entropyPerGen,
    c: secondariesPerCollision(m),
    runtimeMs: Date.now() - t0,
  };
}
