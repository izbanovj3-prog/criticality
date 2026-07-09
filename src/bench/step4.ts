// Phase 5D — statistical rigor (headless). Run with:
//   npx tsx src/bench/step4.ts
// (1) k_eff error vs N must scale ~1/sqrt(N) (log-log slope ~ -0.5),
// (2) Shannon entropy of the fission source converges to a plateau -> justifies
//     the inactive-generation count, (3) a proper confidence interval on k_eff.
// Writes JSON to verification/data/ for the Step-5 report.

import { writeFileSync, mkdirSync } from "node:fs";
import { runKEig, meanFreePath } from "./onegroup.js";
import type { Geometry } from "./onegroup.js";
import { BENCHMARKS } from "./benchmarks.js";
import { convergenceStudy, entropyStudy } from "./studies.js";

const f = (x: number, d = 5) => x.toFixed(d);
const RULE = "=".repeat(74);

// Representative case for the statistical study: U-235 bare slab (c=1.30).
const CASE = BENCHMARKS.find((b) => b.id === "Ua-1-0-SL")!;

function convergence() {
  const Ns = [250, 500, 1000, 2000, 4000, 8000, 16000, 32000];
  const study = convergenceStudy(CASE, Ns, 200, 40, 0xc04ce0);
  console.log(RULE);
  console.log(`5D.1 — CONVERGENCE: k_eff std error vs N   (case ${study.caseId}, ${study.active} active gens)`);
  console.log(RULE);
  console.log("       N      histories      stderr (k)     stderr (pcm)");
  for (const p of study.points) {
    console.log(`  ${String(p.N).padStart(6)}   ${String(p.histories).padStart(10)}     ${f(p.stdErr, 6)}      ${(p.stdErr * 1e5).toFixed(0).padStart(6)}`);
  }
  console.log("  " + "-".repeat(70));
  console.log(`  log-log fit:  log10(stderr) = ${f(study.intercept, 4)} + (${f(study.slope, 4)})·log10(N)`);
  console.log(`  slope = ${f(study.slope, 4)}   (Monte-Carlo signature: expect ≈ -0.5)   R² = ${f(study.r2, 5)}`);
  const ok = Math.abs(study.slope + 0.5) < 0.05;
  console.log(`  RESULT: ${ok ? "PASS" : "FAIL"}  (|slope + 0.5| < 0.05)\n`);
  return { study, ok };
}

function entropy() {
  // Use a loosely-coupled ~8-mfp slab so the source-convergence transient is
  // visible (the compact critical benchmarks converge in ~2 generations).
  const dimCm = 8 * meanFreePath(CASE.material);
  const study = entropyStudy(CASE, dimCm, 120, 20000, 50, 0xe27a0d);
  console.log(RULE);
  console.log(`5D.2 — SHANNON ENTROPY of the fission source   (${study.caseId} material, ${study.dimMfp.toFixed(1)}-mfp slab, point start)`);
  console.log(RULE);
  console.log(`  mesh: ${study.bins} bins   H_max = log2(${study.bins}) = ${f(study.hMax, 4)} bits`);
  // sparse trace
  const H = study.entropy;
  const idxs = [0, 1, 2, 4, 8, 12, 18, 25, 40, 70, 100, H.length - 1];
  console.log("  generation:  entropy (bits)");
  for (const i of idxs) if (i < H.length) console.log(`    gen ${String(i).padStart(3)}:  ${f(H[i], 4)}`);
  console.log("  " + "-".repeat(70));
  console.log(`  plateau entropy = ${f(study.plateau, 4)} bits   settles by generation ${study.settleGen}`);
  console.log(`  => recommend ≥ ${study.recommendedInactive} inactive generations (settle + margin)`);
  const ok = study.settleGen < 0.5 * study.entropy.length && study.entropy[0] < study.plateau - 0.5;
  console.log(`  RESULT: ${ok ? "PASS" : "FAIL"}  (entropy climbs from point source and plateaus)\n`);
  return { study, ok };
}

function confidenceInterval() {
  const geo: Geometry = { kind: "slab", halfThickness: CASE.rcCm };
  const r = runKEig(geo, CASE.material, { N: 40000, inactive: 60, active: 300, seed: 0xc1c1 });
  const ci95 = 1.96 * r.kStdErr;
  console.log(RULE);
  console.log(`5D.3 — CONFIDENCE INTERVAL on k_eff   (case ${CASE.id}, N=40000, 300 active gens)`);
  console.log(RULE);
  console.log(`  mean k_eff = ${f(r.kMean, 6)} ± ${f(r.kStdErr, 6)} (1σ)`);
  console.log(`  95% CI = [${f(r.kMean - ci95, 6)}, ${f(r.kMean + ci95, 6)}]   (mean ± 1.96σ)`);
  console.log(`  expected (analytic critical): k_eff = 1.000000`);
  const covered = 1 >= r.kMean - ci95 && 1 <= r.kMean + ci95;
  console.log(`  RESULT: ${covered ? "PASS" : "FAIL"}  (95% CI contains 1.000000)\n`);
  return { kMean: r.kMean, kStdErr: r.kStdErr, ci95, covered };
}

function main() {
  console.log("\nCRITICALITY — Phase 5D statistical rigor\n");
  const c = convergence();
  const e = entropy();
  const ci = confidenceInterval();

  mkdirSync("verification/data", { recursive: true });
  writeFileSync("verification/data/convergence.json", JSON.stringify(c.study, null, 2));
  writeFileSync("verification/data/entropy.json", JSON.stringify(e.study, null, 2));
  writeFileSync("verification/data/confidence.json", JSON.stringify({ caseId: CASE.id, ...ci }, null, 2));
  console.log("wrote verification/data/{convergence,entropy,confidence}.json");

  const all = c.ok && e.ok && ci.covered;
  console.log(`\n${all ? "ALL 5D CHECKS PASSED" : "SOME 5D CHECKS FAILED"}\n`);
  process.exit(all ? 0 : 1);
}

main();
