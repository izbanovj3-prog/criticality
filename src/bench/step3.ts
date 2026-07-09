// Phase 5C — analytic benchmark VERIFICATION (headless). Run with:
//   npx tsx src/bench/step3.ts
//
// For each LA-13511 one-group isotropic bare slab/cylinder case, evaluate k_eff
// at the published analytic critical dimension (where k must equal 1) with high
// statistics, and report the reactivity bias in pcm and an MC critical dimension.
// Acceptance: agreement within a few hundred pcm.

import { Sigma_a, Sigma_t, kInf } from "../materials.js";
import { secondariesPerCollision, meanFreePath } from "./onegroup.js";
import { BENCHMARKS } from "./benchmarks.js";
import { verifyBenchmark } from "./verify.js";
import type { VerifyRow } from "./verify.js";

const f = (x: number, d = 6) => x.toFixed(d);
const RULE = "=".repeat(96);

const PRIMARY = { N: 30000, inactive: 60, active: 240 }; // ~50 pcm uncertainty
const SLOPE = { N: 12000, inactive: 40, active: 120 };
const PASS_PCM = 300;

function main() {
  console.log("\nCRITICALITY — Phase 5C analytic benchmark VERIFICATION");
  console.log("Source: Sood, Forster & Parsons, LA-13511-MS (1999), one-group isotropic bare cases.\n");

  console.log("Cross-section self-check (must match LA-13511 Tables 5/12):");
  for (const m of [BENCHMARKS[0].material, BENCHMARKS[1].material, BENCHMARKS[3].material]) {
    console.log(
      `  ${m.name.padEnd(10)} Sigma_a=${f(Sigma_a(m), 6)} Sigma_t=${f(Sigma_t(m), 5)}  k_inf=${f(kInf(m), 6)}  c=${f(secondariesPerCollision(m), 5)}  mfp=${f(meanFreePath(m), 5)} cm`,
    );
  }
  console.log(`\nStatistics: k at analytic r_c with N=${PRIMARY.N}, ${PRIMARY.inactive} inactive + ${PRIMARY.active} active.\n`);

  const rows: VerifyRow[] = [];
  let seed = 0x5e0d01;
  for (const b of BENCHMARKS) rows.push(verifyBenchmark(b, PRIMARY, SLOPE, (seed += 0x1111), PASS_PCM));

  console.log(RULE);
  console.log("case        geom      analytic r_c        MC critical d* ± σ        k @ r_c            bias (pcm)      result");
  console.log(RULE);
  for (const r of rows) {
    const geo = r.geometry === "slab" ? "slab " : "cyl  ";
    const analytic = `${f(r.rcCm, 6)} cm`;
    const mc = `${f(r.dMc, 6)} ± ${f(r.dMcErr, 6)}`;
    const k = `${f(r.kAtRc, 6)}±${f(r.kErr, 6)}`;
    const bias = `${r.biasPcm >= 0 ? "+" : ""}${r.biasPcm.toFixed(0)} ± ${r.biasErrPcm.toFixed(0)}`;
    console.log(`${r.id.padEnd(11)} ${geo} ${analytic.padStart(14)}   ${mc.padStart(22)}   ${k.padStart(18)}   ${bias.padStart(14)}   ${r.pass ? "PASS" : "FAIL"}`);
  }
  console.log(RULE);
  const allPass = rows.every((r) => r.pass);
  const worst = Math.max(...rows.map((r) => Math.abs(r.biasPcm)));
  console.log(`\nAcceptance: |reactivity bias| ≤ ${PASS_PCM} pcm.   Worst case: ${worst.toFixed(0)} pcm.`);
  console.log(`${allPass ? "ALL BENCHMARKS VERIFIED" : "SOME BENCHMARKS FAILED"}\n`);
  console.log("VERIFICATION (not validation): the code reproduces ANALYTIC one-group benchmarks.");
  console.log("Validation against measured assemblies (Godiva/Jezebel) is Phase 6.\n");
  process.exit(allPass ? 0 : 1);
}

main();
