// Phase 5A — geometry + transport checks (headless). Run with:
//   npx tsx src/bench/step1.ts
// Confirms (1) infinite-medium k_inf still matches analytic, (2) the analytic
// slab/cylinder geometries leak correctly (k rises monotonically toward k_inf),
// and (3) delta-tracking is majorant-invariant (virtual collisions don't change k).

import type { Material } from "../materials.js";
import { Sigma_a, Sigma_t, kInf } from "../materials.js";
import { runKEig, secondariesPerCollision, meanFreePath } from "./onegroup.js";
import type { Geometry } from "./onegroup.js";

// Reuse the validated one-group fuel (k_inf = nu*Sigma_f/Sigma_a = 1.25).
const fuel: Material = { name: "fuel", Sigma_s: 0.3, Sigma_c: 0.1, Sigma_f: 0.1, nu: 2.5 };

const RULE = "=".repeat(70);
function f(x: number, d = 5) {
  return x.toFixed(d);
}

function check1_infinite(): boolean {
  const g: Geometry = { kind: "infinite" };
  const r = runKEig(g, fuel, { N: 10000, inactive: 30, active: 120, seed: 0x1234abcd });
  const analytic = kInf(fuel);
  const sig = r.kStdErr > 0 ? Math.abs(r.kMean - analytic) / r.kStdErr : Infinity;
  const pass = sig <= 3;
  console.log(RULE);
  console.log("5A.1 — INFINITE MEDIUM (collision physics unchanged after 3D-direction upgrade)");
  console.log(RULE);
  console.log(`  Sigma_a=${f(Sigma_a(fuel), 3)}  Sigma_t=${f(Sigma_t(fuel), 3)}  mfp=${f(meanFreePath(fuel), 3)} cm`);
  console.log(`  c = (nu*Sigma_f + Sigma_s)/Sigma_t = ${f(secondariesPerCollision(fuel), 4)}`);
  console.log(`  analytic k_inf = ${f(analytic)}`);
  console.log(`  MC       k_eff = ${f(r.kMean)} ± ${f(r.kStdErr)}   (${f(sig, 2)} σ)`);
  console.log(`  RESULT: ${pass ? "PASS" : "FAIL"}\n`);
  return pass;
}

function check2_leakage(kind: "slab" | "cylinder", dims: number[]): boolean {
  const analytic = kInf(fuel);
  const label = kind === "slab" ? "half-thickness a" : "radius R";
  console.log(RULE);
  console.log(`5A.2 — BARE ${kind.toUpperCase()} leakage trend (vacuum surface; k must rise toward k_inf=${f(analytic, 3)})`);
  console.log(RULE);
  const ks: number[] = [];
  for (const d of dims) {
    const g: Geometry = kind === "slab" ? { kind: "slab", halfThickness: d } : { kind: "cylinder", radius: d };
    const r = runKEig(g, fuel, { N: 8000, inactive: 30, active: 100, seed: 0xc0ffee + Math.round(d * 7) });
    ks.push(r.kMean);
    const cross = r.kMean >= 1 ? "  <- supercritical" : "";
    console.log(`  ${label}=${String(d).padStart(4)} cm (${f(d / meanFreePath(fuel), 2)} mfp)   k=${f(r.kMean)} ± ${f(r.kStdErr)}${cross}`);
  }
  let mono = true;
  for (let i = 1; i < ks.length; i++) if (ks[i] <= ks[i - 1]) mono = false;
  const brackets = ks[0] < 1 && ks[ks.length - 1] > 1; // k=1 is bracketed -> a critical size exists
  const pass = mono && brackets;
  console.log(`  monotonic rise: ${mono ? "yes" : "NO"}   brackets k=1 (critical size exists): ${brackets ? "yes" : "NO"}`);
  console.log(`  RESULT: ${pass ? "PASS" : "FAIL"}\n`);
  return pass;
}

function check3_deltaTrackingInvariance(): boolean {
  // Same slab, two majorants. Virtual collisions (factor>1) must not bias k.
  const g: Geometry = { kind: "slab", halfThickness: 6 };
  const a = runKEig(g, fuel, { N: 10000, inactive: 30, active: 120, seed: 0x5151, majorantFactor: 1.0 });
  const b = runKEig(g, fuel, { N: 10000, inactive: 30, active: 120, seed: 0x5151, majorantFactor: 2.5 });
  const diff = Math.abs(a.kMean - b.kMean);
  const combErr = Math.sqrt(a.kStdErr ** 2 + b.kStdErr ** 2);
  const sig = combErr > 0 ? diff / combErr : Infinity;
  const pass = sig <= 3;
  console.log(RULE);
  console.log("5A.3 — DELTA-TRACKING majorant invariance (virtual collisions must not change k)");
  console.log(RULE);
  console.log(`  slab a=6 cm`);
  console.log(`  majorant = Sigma_t      : k=${f(a.kMean)} ± ${f(a.kStdErr)}   (analog, no virtual collisions)`);
  console.log(`  majorant = 2.5*Sigma_t  : k=${f(b.kMean)} ± ${f(b.kStdErr)}   (forces virtual collisions)`);
  console.log(`  |Δk| = ${f(diff)} = ${f(sig, 2)} σ`);
  console.log(`  RESULT: ${pass ? "PASS" : "FAIL"}\n`);
  return pass;
}

function main() {
  console.log("\nCRITICALITY — Phase 5A geometry & transport verification\n");
  const results: Array<[string, boolean]> = [];
  results.push(["5A.1 infinite-medium k_inf", check1_infinite()]);
  results.push(["5A.2 slab leakage trend", check2_leakage("slab", [2, 4, 6, 8, 12, 20])]);
  results.push(["5A.2 cylinder leakage trend", check2_leakage("cylinder", [2, 4, 6, 8, 12, 20])]);
  results.push(["5A.3 delta-tracking invariance", check3_deltaTrackingInvariance()]);

  console.log("SUMMARY");
  for (const [name, pass] of results) console.log(`  [${pass ? "PASS" : "FAIL"}]  ${name}`);
  const all = results.every(([, p]) => p);
  console.log(`\n${all ? "ALL 5A CHECKS PASSED" : "SOME 5A CHECKS FAILED"}\n`);
  process.exit(all ? 0 : 1);
}

main();
