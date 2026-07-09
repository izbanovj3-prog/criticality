// Phase 5C core, as a reusable function shared by the console driver (step3)
// and the report generator (step5). Evaluates k_eff at a benchmark's analytic
// critical dimension and converts the result into a reactivity bias (pcm) and
// an MC critical dimension via the local slope dk/dd.

import { runKEig } from "./onegroup.js";
import type { Geometry } from "./onegroup.js";
import type { Benchmark } from "./benchmarks.js";

export interface VerifyStats {
  N: number;
  inactive: number;
  active: number;
}

export interface VerifyRow {
  id: string;
  problem: number;
  geometry: "slab" | "cylinder";
  material: string;
  rcCm: number;
  rcMfp: number;
  kAtRc: number;
  kErr: number;
  biasPcm: number;
  biasErrPcm: number;
  dMc: number;
  dMcErr: number;
  slopePcmPerCm: number;
  pass: boolean;
}

function makeGeo(b: Benchmark, dim: number): Geometry {
  return b.geometry === "slab" ? { kind: "slab", halfThickness: dim } : { kind: "cylinder", radius: dim };
}

export function verifyBenchmark(b: Benchmark, primary: VerifyStats, slopeStats: VerifyStats, seed: number, passPcm: number): VerifyRow {
  // k at the analytic critical dimension (should be exactly 1)
  const r0 = runKEig(makeGeo(b, b.rcCm), b.material, { ...primary, seed });
  // local slope dk/dd from a point 3% larger
  const d1 = b.rcCm * 1.03;
  const r1 = runKEig(makeGeo(b, d1), b.material, { ...slopeStats, seed: seed + 7 });
  const slope = (r1.kMean - r0.kMean) / (d1 - b.rcCm);

  const biasPcm = (r0.kMean - 1) * 1e5;
  const biasErrPcm = r0.kStdErr * 1e5;
  const dMc = b.rcCm + (1 - r0.kMean) / slope;
  const dMcErr = slope !== 0 ? r0.kStdErr / Math.abs(slope) : Infinity;
  return {
    id: b.id,
    problem: b.problem,
    geometry: b.geometry,
    material: b.material.name,
    rcCm: b.rcCm,
    rcMfp: b.rcMfp,
    kAtRc: r0.kMean,
    kErr: r0.kStdErr,
    biasPcm,
    biasErrPcm,
    dMc,
    dMcErr,
    slopePcmPerCm: slope * 1e5,
    pass: Math.abs(biasPcm) <= passPcm,
  };
}
