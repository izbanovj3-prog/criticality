// Phase 5B — critical-size bisection search (headless). Run with:
//   npx tsx src/bench/step2.ts
// Locates the critical half-thickness (slab) and radius (cylinder) where
// k_eff = 1, with a propagated dimension uncertainty.

import type { Material } from "../materials.js";
import { criticalSearch } from "./search.js";
import type { SearchConfig } from "./search.js";
import { meanFreePath, secondariesPerCollision } from "./onegroup.js";
import type { Geometry } from "./onegroup.js";

const fuel: Material = { name: "fuel", Sigma_s: 0.3, Sigma_c: 0.1, Sigma_f: 0.1, nu: 2.5 };
const mfp = meanFreePath(fuel);

const RULE = "=".repeat(72);
const f = (x: number, d = 4) => x.toFixed(d);

const baseCfg: Omit<SearchConfig, "lo" | "hi"> = {
  N: 6000,
  inactive: 20,
  active: 55,
  seed: 0xa11ce,
  dimTol: 0.05,
  maxIter: 14,
  finalN: 16000,
  finalInactive: 50,
  finalActive: 160,
};

function search(kind: "slab" | "cylinder", lo: number, hi: number) {
  const makeGeo = (d: number): Geometry =>
    kind === "slab" ? { kind: "slab", halfThickness: d } : { kind: "cylinder", radius: d };
  const label = kind === "slab" ? "critical half-thickness a*" : "critical radius R*";

  const res = criticalSearch(makeGeo, fuel, { ...baseCfg, lo, hi });

  console.log(RULE);
  console.log(`5B — CRITICAL ${kind.toUpperCase()} SEARCH   (fuel: c=${f(secondariesPerCollision(fuel), 4)}, mfp=${f(mfp, 3)} cm)`);
  console.log(RULE);
  console.log("  search trace (dim cm → k_eff):");
  for (const e of res.evals) {
    const tag = e.phase.padEnd(7);
    console.log(`    [${tag}] dim=${f(e.dim, 4).padStart(8)}  k=${f(e.k, 5)} ± ${f(e.kerr, 5)}`);
  }
  console.log("  " + "-".repeat(68));
  console.log(`  ${label} = ${f(res.dimCritical, 4)} ± ${f(res.dimStdErr, 4)} cm   ( = ${f(res.dimCritical / mfp, 4)} ± ${f(res.dimStdErr / mfp, 4)} mfp )`);
  console.log(`  k_eff at critical dim = ${f(res.kAtCritical, 5)} ± ${f(res.kStdErrAtCritical, 5)}   (target 1.00000)`);
  console.log(`  sensitivity dk/dd = ${f(res.slope, 5)} /cm = ${Math.round(res.slopePcmPerCm)} pcm/cm`);
  console.log(`  final bracket [${f(res.bracket[0], 4)}, ${f(res.bracket[1], 4)}] cm   runtime ${res.runtimeMs} ms\n`);
  return res;
}

function main() {
  console.log("\nCRITICALITY — Phase 5B critical-size search\n");
  // brackets chosen from the Step-1 leakage trends (slab crosses ~4-6, cyl ~6-8)
  search("slab", 3, 6);
  search("cylinder", 5, 9);
  console.log("Note: these use the project's demo `fuel` (c=1.10) to exercise the search.");
  console.log("Step 3 swaps in the LA-13511 benchmark cross sections and compares to analytic values.\n");
}

main();
