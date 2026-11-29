// 2D MODEL ERROR of the BROWSER engine (headless). Run with:  npm run model2d
//
// The LA-13511 benchmarks verify the benchmark harness (src/bench/onegroup.ts),
// which moves neutrons in 3D. The browser engine (src/transport.ts + keff.ts)
// moves them only in the x-y plane. This script measures how much that changes
// the answer, using the browser engine UNMODIFIED on the same bare slabs:
//
//   1. k_eff of the browser engine at the 3D analytic critical half-thickness r_c
//      (a correct 3D code gives exactly 1 there);
//   2. the half-thickness a* at which the browser engine itself gives k_eff = 1;
//   3. the ratio a* / r_c — how much thicker the 2D model needs the slab to be.
//
// Slab in the browser engine: vacuum on the left/right edges (the slab faces),
// reflective on top/bottom (infinite extent in y). The slab is one homogeneous
// material, so one grid cell spans the whole slab; the cell count has no effect
// on k_eff (it only changes the flux-tally resolution).
//
// Cylinders are not measured: the browser engine has only a square grid, so a
// circle would be a staircase and the result would mix two different errors.
//
// Root finding follows verify.ts: bisection to bracket a*, then two
// high-statistics runs give k(a0) and the local slope s = dk/da, and
//   a* = a0 + (1 - k0) / s.
// Unlike verify.ts, the uncertainty here also propagates the slope's error:
//   sigma_a^2 = (sigma_k0 / s)^2 + ((1 - k0) / s^2 * sigma_s)^2,
//   sigma_s   = sqrt(sigma_k0^2 + sigma_k1^2) / (a1 - a0).
// r_c is an exact analytic value, so sigma_ratio = sigma_a / r_c.
//
// Writes verification/data/model2d.json (read by the web page).

import { writeFileSync, mkdirSync } from "node:fs";
import { uniformGrid } from "../geometry.js";
import type { Edges } from "../geometry.js";
import { runKEigenvalue } from "../keff.js";
import { BENCHMARKS } from "./benchmarks.js";
import type { Benchmark } from "./benchmarks.js";

const SLAB_EDGES: Edges = { left: "vacuum", right: "vacuum", top: "reflective", bottom: "reflective" };
const BISECT = { N: 6000, inactive: 30, active: 40 };
const FINAL = { N: 20000, inactive: 30, active: 200 };
const BISECT_STEPS = 12;
const SLOPE_STEP = 1.03; // second point 3% thicker, as in verify.ts

function kBrowser(b: Benchmark, a: number, stats: typeof FINAL, seed: number) {
  const g = uniformGrid(1, 1, 2 * a, 1, [b.material], 0, { ...SLAB_EDGES });
  const r = runKEigenvalue(g, { ...stats, seed });
  return { k: r.kMean, err: r.kStdErr };
}

export interface Model2DRow {
  id: string;
  material: string;
  rcCm: number; // 3D analytic critical half-thickness (LA-13511)
  kAtRc: number; // browser-engine k at r_c
  kAtRcErr: number;
  aStarCm: number; // browser-engine critical half-thickness
  aStarErrCm: number;
  ratio: number; // aStar / rc
  ratioErr: number;
  kAtAStar: number; // independent check: browser-engine k at a*, fresh seed (should be 1)
  kAtAStarErr: number;
}

function measure(b: Benchmark, seed: number): Model2DRow {
  const atRc = kBrowser(b, b.rcCm, FINAL, seed);

  let lo = b.rcCm; // k < 1 here (2D leaks more), checked below
  let hi = 2 * b.rcCm;
  if (atRc.k >= 1) throw new Error(`${b.id}: expected k < 1 at r_c, got ${atRc.k}`);
  if (kBrowser(b, hi, BISECT, seed + 1).k <= 1) throw new Error(`${b.id}: k(2 r_c) <= 1, bracket failed`);
  for (let i = 0; i < BISECT_STEPS; i++) {
    const mid = 0.5 * (lo + hi);
    if (kBrowser(b, mid, BISECT, seed + 10 + i).k > 1) hi = mid;
    else lo = mid;
  }

  const a0 = 0.5 * (lo + hi);
  const a1 = a0 * SLOPE_STEP;
  const r0 = kBrowser(b, a0, FINAL, seed + 100);
  const r1 = kBrowser(b, a1, FINAL, seed + 101);
  const s = (r1.k - r0.k) / (a1 - a0);
  const sErr = Math.sqrt(r0.err ** 2 + r1.err ** 2) / (a1 - a0);
  const aStar = a0 + (1 - r0.k) / s;
  const aStarErr = Math.sqrt((r0.err / s) ** 2 + (((1 - r0.k) / (s * s)) * sErr) ** 2);
  const check = kBrowser(b, aStar, FINAL, seed + 200);

  return {
    id: b.id,
    material: b.material.name,
    rcCm: b.rcCm,
    kAtRc: atRc.k,
    kAtRcErr: atRc.err,
    aStarCm: aStar,
    aStarErrCm: aStarErr,
    ratio: aStar / b.rcCm,
    ratioErr: aStarErr / b.rcCm,
    kAtAStar: check.k,
    kAtAStarErr: check.err,
  };
}

function main() {
  console.log("\nCRITICALITY — 2D model error of the browser engine (bare slabs)\n");
  const rows: Model2DRow[] = [];
  let seed = 0x2d0001;
  for (const b of BENCHMARKS.filter((x) => x.geometry === "slab")) {
    process.stdout.write(`  ${b.id} … `);
    const r = measure(b, (seed += 0x1000));
    rows.push(r);
    console.log("done");
  }
  console.log("\ncase         3D r_c (cm)   browser k @ r_c      browser a* (cm)     a*/r_c            check: k @ a*");
  console.log("-".repeat(104));
  for (const r of rows) {
    console.log(
      `${r.id.padEnd(12)} ${r.rcCm.toFixed(6)}    ${r.kAtRc.toFixed(5)} ± ${r.kAtRcErr.toFixed(5)}   ` +
        `${r.aStarCm.toFixed(4)} ± ${r.aStarErrCm.toFixed(4)}   ${r.ratio.toFixed(4)} ± ${r.ratioErr.toFixed(4)}   ` +
        `${r.kAtAStar.toFixed(5)} ± ${r.kAtAStarErr.toFixed(5)}`,
    );
  }
  const checkOk = rows.every((r) => Math.abs(r.kAtAStar - 1) <= 3 * r.kAtAStarErr);
  console.log(`\nCheck (k at a* within 3σ of 1, independent seed): ${checkOk ? "PASS" : "FAIL"}`);
  console.log("\nThe browser engine is a 2D model: it needs a thicker slab to reach k = 1.");
  console.log("This is a property of the model, not a bug, and it is why the LA-13511");
  console.log("results (3D harness) must not be read as verifying the browser engine.\n");

  mkdirSync("verification/data", { recursive: true });
  const out = {
    engine: "browser engine (src/transport.ts, src/keff.ts): 2D in-plane directions",
    geometry: "bare slab: vacuum left/right, reflective top/bottom",
    stats: { bisect: BISECT, final: FINAL, bisectSteps: BISECT_STEPS },
    rows,
  };
  writeFileSync("verification/data/model2d.json", JSON.stringify(out, null, 2) + "\n");
  console.log("wrote verification/data/model2d.json");
  process.exit(checkOk ? 0 : 1);
}

main();
