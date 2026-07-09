// Phase 5B — critical-size search. Bisection on the system dimension to find
// where k_eff = 1, then a high-statistics linear refinement that converts the
// k standard error into a dimension uncertainty via the local slope dk/dd.
//
// Reporting convention (Phase 5): reactivity in pcm, 1 pcm = 1e-5 in k. The
// slope dk/dd is the criticality sensitivity; sigma_d = sigma_k / |dk/dd|.

import type { Material } from "../materials.js";
import { runKEig } from "./onegroup.js";
import type { Geometry } from "./onegroup.js";

export interface SearchConfig {
  N: number; // neutrons/gen during bisection
  inactive: number;
  active: number;
  seed: number;
  lo: number; // initial bracket guesses (dimension, cm)
  hi: number;
  dimTol: number; // bisection stops when hi-lo <= dimTol [cm]
  maxIter: number;
  finalN: number; // high-statistics settings for the final slope/root
  finalInactive: number;
  finalActive: number;
}

export interface SearchEval {
  dim: number;
  k: number;
  kerr: number;
  phase: "bracket" | "bisect" | "final";
}

export interface SearchResult {
  dimCritical: number; // d* where k=1 [cm]
  dimStdErr: number; // sigma_d [cm]
  kAtCritical: number; // k(d*) — should be 1 within error
  kStdErrAtCritical: number;
  slope: number; // dk/dd [1/cm]
  slopePcmPerCm: number; // dk/dd in pcm/cm
  bracket: [number, number];
  evals: SearchEval[];
  runtimeMs: number;
}

export function criticalSearch(makeGeo: (d: number) => Geometry, m: Material, cfg: SearchConfig): SearchResult {
  const t0 = Date.now();
  const evals: SearchEval[] = [];
  let evalCount = 0;

  function evalK(dim: number, N: number, inactive: number, active: number, phase: SearchEval["phase"]) {
    const r = runKEig(makeGeo(dim), m, { N, inactive, active, seed: cfg.seed + ++evalCount });
    evals.push({ dim, k: r.kMean, kerr: r.kStdErr, phase });
    return r;
  }

  // --- bracket so that k(lo) < 1 < k(hi) ---
  let lo = cfg.lo;
  let hi = cfg.hi;
  let klo = evalK(lo, cfg.N, cfg.inactive, cfg.active, "bracket").kMean;
  let khi = evalK(hi, cfg.N, cfg.inactive, cfg.active, "bracket").kMean;
  let guard = 0;
  while (klo >= 1 && guard++ < 25) {
    hi = lo;
    khi = klo;
    lo = lo * 0.6;
    klo = evalK(lo, cfg.N, cfg.inactive, cfg.active, "bracket").kMean;
  }
  while (khi <= 1 && guard++ < 50) {
    lo = hi;
    klo = khi;
    hi = hi * 1.5;
    khi = evalK(hi, cfg.N, cfg.inactive, cfg.active, "bracket").kMean;
  }

  // --- bisection on the dimension ---
  let it = 0;
  while (hi - lo > cfg.dimTol && it++ < cfg.maxIter) {
    const mid = 0.5 * (lo + hi);
    const k = evalK(mid, cfg.N, cfg.inactive, cfg.active, "bisect").kMean;
    if (k > 1) {
      hi = mid;
      khi = k;
    } else {
      lo = mid;
      klo = k;
    }
  }

  // --- high-statistics refinement: local slope + root + uncertainty ---
  const rLo = evalK(lo, cfg.finalN, cfg.finalInactive, cfg.finalActive, "final");
  const rHi = evalK(hi, cfg.finalN, cfg.finalInactive, cfg.finalActive, "final");
  const slope = (rHi.kMean - rLo.kMean) / (hi - lo); // dk/dd, locally linear
  const dStar = lo + (1 - rLo.kMean) / slope; // linear-interpolated root
  const rStar = evalK(dStar, cfg.finalN, cfg.finalInactive, cfg.finalActive, "final");
  const dimStdErr = slope !== 0 ? rStar.kStdErr / Math.abs(slope) : Infinity;

  return {
    dimCritical: dStar,
    dimStdErr,
    kAtCritical: rStar.kMean,
    kStdErrAtCritical: rStar.kStdErr,
    slope,
    slopePcmPerCm: slope * 1e5,
    bracket: [lo, hi],
    evals,
    runtimeMs: Date.now() - t0,
  };
}
