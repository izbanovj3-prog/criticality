// Phase 5D — statistical-rigor studies, returned as plain data so both the
// console driver (step4) and the report renderer (step5) consume identical,
// deterministic results.

import { runKEig, meanFreePath } from "./onegroup.js";
import type { Geometry } from "./onegroup.js";
import type { Benchmark } from "./benchmarks.js";

function makeGeo(b: Benchmark, dim: number): Geometry {
  return b.geometry === "slab" ? { kind: "slab", halfThickness: dim } : { kind: "cylinder", radius: dim };
}

function mean(a: number[]): number {
  let s = 0;
  for (const v of a) s += v;
  return a.length ? s / a.length : 0;
}

// Ordinary least squares: y = intercept + slope*x, plus R^2.
function linfit(xs: number[], ys: number[]): { slope: number; intercept: number; r2: number } {
  const n = xs.length;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i];
    sy += ys[i];
    sxx += xs[i] * xs[i];
    sxy += xs[i] * ys[i];
  }
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  const intercept = (sy - slope * sx) / n;
  const my = sy / n;
  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < n; i++) {
    ssTot += (ys[i] - my) ** 2;
    ssRes += (ys[i] - (intercept + slope * xs[i])) ** 2;
  }
  return { slope, intercept, r2: 1 - ssRes / ssTot };
}

// ---- 1/sqrt(N) convergence study ----
export interface ConvergencePoint {
  N: number;
  stdErr: number;
  kMean: number;
  histories: number;
}
export interface ConvergenceStudy {
  caseId: string;
  active: number;
  inactive: number;
  points: ConvergencePoint[];
  slope: number; // d log10(stdErr) / d log10(N) — expect ~ -0.5
  intercept: number;
  r2: number;
}

export function convergenceStudy(b: Benchmark, Ns: number[], active: number, inactive: number, seed: number): ConvergenceStudy {
  const points: ConvergencePoint[] = Ns.map((N, i) => {
    const r = runKEig(makeGeo(b, b.rcCm), b.material, { N, inactive, active, seed: seed + i * 101 });
    return { N, stdErr: r.kStdErr, kMean: r.kMean, histories: N * active };
  });
  const xs = points.map((p) => Math.log10(p.N));
  const ys = points.map((p) => Math.log10(p.stdErr));
  const fit = linfit(xs, ys);
  return { caseId: b.id, active, inactive, points, slope: fit.slope, intercept: fit.intercept, r2: fit.r2 };
}

// ---- Shannon-entropy source-convergence study ----
export interface EntropyStudy {
  caseId: string;
  dimCm: number; // geometry dimension used for the study
  dimMfp: number;
  bins: number;
  hMax: number; // log2(number of mesh bins) — entropy of a perfectly uniform source
  entropy: number[]; // per generation, starting from a point source
  plateau: number; // mean entropy over the converged tail
  settleGen: number; // first generation from which entropy stays within band of plateau
  recommendedInactive: number;
}

// `dimCm` lets the caller use a larger, more loosely-coupled geometry than the
// (optically thin) critical size, so the source-convergence transient is visible.
export function entropyStudy(b: Benchmark, dimCm: number, generations: number, N: number, bins: number, seed: number): EntropyStudy {
  const r = runKEig(makeGeo(b, dimCm), b.material, {
    N,
    inactive: 0,
    active: generations,
    seed,
    initialSource: "point", // start localized so convergence is visible
    entropyBins: bins,
  });
  const H = r.entropyPerGen;
  const nbins = b.geometry === "slab" ? bins : bins * bins;
  const hMax = Math.log2(nbins);
  const tail = H.slice(Math.floor(H.length * 0.7));
  const plateau = mean(tail);
  const band = 0.01 * plateau; // within 1% of the plateau
  // first generation from which H stays inside the band for the rest of the run
  let settleGen = H.length;
  for (let i = H.length - 1; i >= 0; i--) {
    if (Math.abs(H[i] - plateau) <= band) settleGen = i;
    else break;
  }
  const recommendedInactive = Math.min(H.length, settleGen + 5);
  const mfp = meanFreePath(b.material);
  return { caseId: b.id, dimCm, dimMfp: dimCm / mfp, bins, hMax, entropy: H, plateau, settleGen, recommendedInactive };
}
