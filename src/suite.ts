// Validation suite as structured results (no console / no process), so the SAME
// tests run both headless (validate.ts) and in-browser via the worker.

import type { Material } from "./materials.js";
import { kInf } from "./materials.js";
import { uniformGrid, ALL_REFLECTIVE, ALL_VACUUM } from "./geometry.js";
import { runKEigenvalue, runFreeRunning } from "./keff.js";

export interface TestResult {
  name: string;
  pass: boolean;
  summary: string; // one-line verdict
  rows: string[]; // detail lines (the actual numbers)
}

const fuel: Material = { name: "fuel", Sigma_s: 0.3, Sigma_c: 0.1, Sigma_f: 0.1, nu: 2.5 };
const subFuel: Material = { name: "subfuel", Sigma_s: 0.3, Sigma_c: 0.17, Sigma_f: 0.08, nu: 2.5 };

// TEST 1 — INFINITE MEDIUM. All-reflective single material => MC k_eff must match
// analytic k_inf = nu*Sigma_f/Sigma_a within 3 standard errors.
export function testInfiniteMedium(): TestResult {
  const grid = uniformGrid(10, 10, 1, 1, [fuel], 0, ALL_REFLECTIVE);
  const r = runKEigenvalue(grid, { N: 10000, inactive: 30, active: 120, seed: 0x1234abcd });
  const analytic = kInf(fuel);
  const sig = r.kStdErr > 0 ? Math.abs(r.kMean - analytic) / r.kStdErr : Infinity;
  const pass = sig <= 3;
  return {
    name: "Infinite medium (k_inf)",
    pass,
    summary: `MC ${r.kMean.toFixed(5)} ± ${r.kStdErr.toFixed(5)}  vs  analytic ${analytic.toFixed(5)}  (${sig.toFixed(2)}σ)`,
    rows: [
      "all-reflective single fuel cell == infinite medium",
      `analytic  k_inf = ν·Σf/Σa = ${analytic.toFixed(5)}`,
      `MC        k_eff = ${r.kMean.toFixed(5)} ± ${r.kStdErr.toFixed(5)}  →  ${sig.toFixed(2)} σ  (criterion ≤ 3)`,
    ],
  };
}

// TEST 2 — LEAKAGE TREND. Vacuum boundaries: k_eff must rise monotonically toward
// k_inf as the system grows, and stay below k_inf (bare reactor: k = k_inf·P_NL).
export function testLeakageTrend(): TestResult {
  const sizes = [4, 6, 10, 16, 26, 40];
  const analytic = kInf(fuel);
  const ks: number[] = [];
  const errs: number[] = [];
  const rows: string[] = ["vacuum bdry; k_eff must rise monotonically toward k_inf=1.250:"];
  for (let i = 0; i < sizes.length; i++) {
    const L = sizes[i];
    const g = uniformGrid(L, L, 1, 1, [fuel], 0, ALL_VACUUM);
    const r = runKEigenvalue(g, { N: 8000, inactive: 30, active: 100, seed: 0xc0ffee + i });
    ks.push(r.kMean);
    errs.push(r.kStdErr);
    rows.push(`  L=${String(L).padStart(2)}  k=${r.kMean.toFixed(4)} ± ${r.kStdErr.toFixed(4)}   gap ${(analytic - r.kMean).toFixed(4)}`);
  }
  let monotonic = true;
  for (let i = 1; i < ks.length; i++) if (ks[i] <= ks[i - 1]) monotonic = false;
  let belowKinf = true;
  for (let i = 0; i < ks.length; i++) if (ks[i] > analytic + 3 * errs[i]) belowKinf = false;
  const approaches = analytic - ks[ks.length - 1] < analytic - ks[0];
  const pass = monotonic && belowKinf && approaches;
  rows.push(`monotonic: ${monotonic ? "yes" : "NO"}   all < k_inf: ${belowKinf ? "yes" : "NO"}   approaches k_inf: ${approaches ? "yes" : "NO"}`);
  return {
    name: "Leakage trend (vacuum size sweep)",
    pass,
    summary: `monotonic ${ks[0].toFixed(3)} → ${ks[ks.length - 1].toFixed(3)}, all below k_inf`,
    rows,
  };
}

// TEST 3 — CONTROL. Free-running (no renormalization): k<1 must die out, k>1 grow.
export function testControl(): TestResult {
  const rows: string[] = [];

  const subGrid = uniformGrid(10, 10, 1, 1, [subFuel], 0, ALL_REFLECTIVE);
  const subA = kInf(subFuel);
  const subR = runFreeRunning(subGrid, { N0: 2000, generations: 30, seed: 0xbeef01 });
  const subEnd = subR.populations[subR.populations.length - 1];
  const subDecays = subEnd < subR.populations[0] * 0.25;
  const subKok = subR.kObserved < 1 && Math.abs(subR.kObserved - subA) < 0.15;
  rows.push(`k<1  (k_inf=${subA.toFixed(2)}):  pop ${subR.populations[0]} → ${subEnd}${subR.extinct ? "  EXTINCT" : ""}   observed k=${subR.kObserved.toFixed(3)}`);

  const supGrid = uniformGrid(10, 10, 1, 1, [fuel], 0, ALL_REFLECTIVE);
  const supA = kInf(fuel);
  const supR = runFreeRunning(supGrid, { N0: 200, generations: 20, seed: 0xbeef02, cap: 200000 });
  const supEnd = supR.populations[supR.populations.length - 1];
  const supGrows = supEnd > supR.populations[0] * 4;
  const supKok = supR.kObserved > 1 && Math.abs(supR.kObserved - supA) < 0.15;
  rows.push(`k>1  (k_inf=${supA.toFixed(2)}):  pop ${supR.populations[0]} → ${supEnd}   observed k=${supR.kObserved.toFixed(3)}`);

  const pass = subDecays && subKok && supGrows && supKok;
  return {
    name: "Control (k<1 dies / k>1 grows)",
    pass,
    summary: `k<1 ${subR.extinct ? "extinct" : "decayed"}, k>1 grew ×${(supEnd / supR.populations[0]).toFixed(0)}`,
    rows,
  };
}

export function runSuite(): TestResult[] {
  return [testInfiniteMedium(), testLeakageTrend(), testControl()];
}
