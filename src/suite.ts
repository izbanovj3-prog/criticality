// Self-consistency checks of the browser engine, as structured results (no
// console / no process), so the SAME tests run both headless (validate.ts) and
// in-browser via the worker.

import type { Material } from "./materials.js";
import { kInf } from "./materials.js";
import { uniformGrid, ALL_REFLECTIVE, ALL_VACUUM } from "./geometry.js";
import { runKEigenvalue, runFreeRunning } from "./keff.js";
import { runPointKinetics, inhourOmega, betaTotal, collapseToOneGroup, U235_THERMAL_1G, U235_THERMAL_6G } from "./kinetics.js";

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

// Linear interpolation on the (decimated) kinetics samples.
function nAt(t: Float64Array, n: Float64Array, tq: number): number {
  if (tq <= t[0]) return n[0];
  for (let i = 1; i < t.length; i++) {
    if (t[i] >= tq) {
      const f = (tq - t[i - 1]) / (t[i] - t[i - 1]);
      return n[i - 1] + f * (n[i] - n[i - 1]);
    }
  }
  return n[n.length - 1];
}

// TEST 4 — POINT KINETICS (delayed neutrons must govern the transient).
// For a small reactivity step rho << beta the response must be the SLOW
// delayed-neutron growth of the inhour equation (stable period ~100 s here,
// set by the precursor decay constant), NOT a prompt exponential on the
// Lambda/rho (~0.15 s) timescale. This is the direct check that delayed
// neutrons actually hold the transient back rather than being cosmetic.
export function testPointKinetics(): TestResult {
  const p = U235_THERMAL_6G;
  const beta = betaTotal(p);
  const rows: string[] = [];

  // (0) data integrity: the six-group set must carry the documented beta_total,
  // and collapsing it back to one group must reproduce the one-group lambda_eff
  // the model used before. This is what stops the delayed-neutron table from
  // drifting unnoticed if someone edits it.
  const col = collapseToOneGroup(p);
  const lam1g = U235_THERMAL_1G.groups[0].lambda;
  const betaOk = Math.abs(col.beta - 0.0065) < 1e-9;
  const collapseErr = Math.abs(col.lambdaEff - lam1g) / lam1g;
  const collapseOk = collapseErr < 0.005;
  rows.push(
    `data: ${p.groups.length} groups, β=${col.beta.toFixed(5)} (${betaOk ? "ok" : "WRONG"}); ` +
      `collapse λ_eff=${col.lambdaEff.toFixed(5)} vs 1-group ${lam1g} (Δ ${(collapseErr * 100).toFixed(2)}%)`,
  );
  rows.push(
    `      λ_i = ${p.groups.map((g) => g.lambda).join(", ")} s⁻¹  (T½ 55.7…0.23 s, Keepin U-235 thermal)`,
  );

  // (a) critical equilibrium is a fixed point: rho = 0 -> n(t) stays at 1.
  const eq = runPointKinetics({ params: p, rho: 0, simTime: 10, dt: 1e-3 });
  const eqDrift = Math.abs(eq.n[eq.n.length - 1] - 1);
  const eqOk = eqDrift < 1e-6;
  rows.push(`rho=0 equilibrium: |n(10 s) - 1| = ${eqDrift.toExponential(2)}  (fixed point: ${eqOk ? "yes" : "NO"})`);

  // (b) small step rho = 0.1*beta (= 0.1 $): prompt jump to ~beta/(beta-rho),
  // but NO prompt explosion (prompt-only growth would be e^(t/(Lambda/rho))).
  const rho = 0.1 * beta;
  // Simulated long enough to actually reach the asymptotic mode: with six groups
  // the sub-dominant roots interlace the -lambda_i, so the slowest transient
  // decays like exp(-lambda_1 t) with lambda_1 = 0.0124 s^-1 (a ~80 s time
  // constant). Measuring the growth rate at 30-55 s — fine for the one-group
  // collapse, which has no such mode — is still ~30 % contaminated here.
  const r = runPointKinetics({ params: p, rho, simTime: 300, dt: 1e-4 });
  const jump = beta / (beta - rho); // prompt-jump approximation
  const promptEfold = p.Lambda / rho; // prompt-only e-folding time [s]
  const n1 = nAt(r.t, r.n, 1);
  const promptOk = n1 > 1.02 && n1 < 1.5;
  rows.push(
    `step rho=0.1β: n(1 s) = ${n1.toFixed(4)}  (prompt-jump approx ${jump.toFixed(4)}; ` +
      `prompt-only would be e^(1/${promptEfold.toFixed(3)}) ≈ ${Math.exp(1 / promptEfold).toExponential(1)})`,
  );

  // (c) asymptotic growth rate must match the inhour-equation dominant root,
  // measured late enough that the exp(-lambda_1 t) transient has died away.
  const w = Math.log(nAt(r.t, r.n, 300) / nAt(r.t, r.n, 250)) / 50;
  const wA = inhourOmega(p, rho);
  const wErr = Math.abs(w - wA) / wA;
  const omegaOk = wErr < 0.02;
  rows.push(`asymptotic omega: measured ${w.toExponential(4)} /s vs inhour ${wA.toExponential(4)} /s  (Δ ${(wErr * 100).toFixed(2)}%)`);

  // (d) the period must be delayed-neutron slow: >> the prompt timescale.
  const period = 1 / w;
  const ratio = period / promptEfold;
  const slowOk = ratio > 100;
  rows.push(`stable period ${period.toFixed(1)} s = ${ratio.toFixed(0)}× the prompt timescale ${promptEfold.toFixed(3)} s  (delayed dominate: ${slowOk ? "yes" : "NO"})`);

  // (e) the short-lived groups must actually act: the 6-group response over the
  // first seconds is faster than the 1-group collapse, which has no short-lived
  // precursors. Same beta and same sum(beta_i/lambda_i), so this difference is
  // purely the group structure — if it vanished, the extra groups would be inert.
  const r1 = runPointKinetics({ params: U235_THERMAL_1G, rho, simTime: 60, dt: 1e-4 });
  const n6_1s = nAt(r.t, r.n, 1);
  const n1_1s = nAt(r1.t, r1.n, 1);
  const structureOk = n6_1s > n1_1s;
  rows.push(
    `group structure: n(1 s) 6-group ${n6_1s.toFixed(4)} vs 1-group ${n1_1s.toFixed(4)} ` +
      `(short-lived precursors respond first: ${structureOk ? "yes" : "NO"})`,
  );

  const pass = betaOk && collapseOk && eqOk && promptOk && omegaOk && slowOk && structureOk;
  return {
    name: "Point kinetics (6-group delayed neutrons)",
    pass,
    summary: `6 groups, β=0.0065; ρ=0.1β: period ${period.toFixed(0)} s (inhour ${(1 / wA).toFixed(0)} s), ${ratio.toFixed(0)}× slower than prompt`,
    rows,
  };
}

export function runSuite(): TestResult[] {
  return [testInfiniteMedium(), testLeakageTrend(), testControl(), testPointKinetics()];
}
