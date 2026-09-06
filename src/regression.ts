// Headless regression checks for defects that the physics validation suite
// cannot see. Run with:  npm run regress
//
// These are correctness-of-machinery tests, not physics benchmarks: the four
// self-tests in suite.ts all pass while the bug below hangs the Web Worker.

import { uniformGrid } from "./geometry.js";
import type { Edges } from "./geometry.js";
import { runKEigenvalue } from "./keff.js";
import { tToNextGrid } from "./transport.js";
import { PU239a } from "./bench/benchmarks.js";

interface Check {
  name: string;
  pass: boolean;
  rows: string[];
}

const RULE = "=".repeat(72);

// ---------------------------------------------------------------------------
// REGRESSION 1 — tToNextGrid must never return a non-positive distance.
//
// depositTrack walks the tally cell by cell using this distance. If it comes
// back as ~0 the walk takes a zero-length step, never decrements the remaining
// path, and loops forever — in the browser that is a silent Web Worker hang
// with no error and no console output.
//
// The failure needs a neutron sitting exactly on a grid line while moving in
// the POSITIVE direction, on a cell size that is not exactly representable
// relative to the coordinate: Math.floor(pos / cell) then rounds down by one
// ulp and `next` lands on the neutron's own position. The dir < 0 branch has
// always guarded this; the dir > 0 branch did not.
//
// Concrete instance: half-thickness 1.853722 cm over 20 cells gives
// dx = 0.18537220000000001, and at grid line 15 (pos = 2.780583)
// Math.floor(pos / dx) returns 14 instead of 15, so the distance is exactly 0.
// ---------------------------------------------------------------------------
function checkGridStepPositive(): Check {
  // Cell sizes taken from real LA-13511 critical dimensions, plus the round
  // values the existing suite uses (which is why it never caught this).
  const cells = [
    { label: "2*1.853722/20 (PUa slab)", cell: (2 * 1.853722) / 20 },
    { label: "2*2.256751/20 (Pub slab)", cell: (2 * 2.256751) / 20 },
    { label: "2*2.872934/20 (Ua slab)", cell: (2 * 2.872934) / 20 },
    { label: "2*4.279960/24 (Pub cyl)", cell: (2 * 4.27996) / 24 },
    { label: "1.0 (round, as in suite)", cell: 1.0 },
    { label: "0.5 (round, as in suite)", cell: 0.5 },
  ];

  const rows: string[] = [];
  let pass = true;
  for (const { label, cell } of cells) {
    let worstPos = 0;
    let worstK = -1;
    let worstDir = 0;
    for (let k = 0; k <= 40; k++) {
      const pos = k * cell; // neutron sitting exactly on grid line k
      for (const dir of [1, -1]) {
        const t = tToNextGrid(pos, dir, cell);
        // From exactly on a line the next line is one full cell away; anything
        // at or near zero means the walk would stall.
        if (!(t > 0.5 * cell)) {
          pass = false;
          if (worstK < 0 || t < worstPos) {
            worstPos = t;
            worstK = k;
            worstDir = dir;
          }
        }
      }
    }
    rows.push(
      worstK < 0
        ? `  ok    cell=${cell}  (${label})`
        : `  FAIL  cell=${cell}  (${label}) — line k=${worstK} dir=${worstDir > 0 ? "+" : "-"} returned ${worstPos}`,
    );
  }
  return { name: "tToNextGrid returns a strictly positive distance", pass, rows };
}

// ---------------------------------------------------------------------------
// REGRESSION 2 — a full k-eigenvalue run on a grid with the pathological cell
// size must terminate. This is the end-to-end form of the same defect: before
// the fix depositTrack spins forever here (the guard inside it turns that into
// a thrown error rather than a hang, so this test fails fast instead of
// blocking the run).
//
// Geometry: LA-13511 PUa-1-0-SL half-thickness 1.853722 cm resolved over
// 20 cells, Pu-239(a), vacuum on x (the slab faces), reflective on y (infinite
// in the transverse direction).
// ---------------------------------------------------------------------------
function checkSlabRunTerminates(): Check {
  const a = 1.853722;
  const nx = 20;
  const dx = (2 * a) / nx;
  const edges: Edges = { left: "vacuum", right: "vacuum", top: "reflective", bottom: "reflective" };

  const rows: string[] = [`  slab half-thickness ${a} cm, nx=${nx} -> dx=${dx}`];
  let pass = true;
  const ks: number[] = [];
  for (const seed of [1, 2, 3, 4]) {
    const g = uniformGrid(nx, nx, dx, dx, [PU239a], 0, { ...edges });
    try {
      const r = runKEigenvalue(g, { N: 500, inactive: 5, active: 15, seed });
      ks.push(r.kMean);
    } catch (e) {
      pass = false;
      rows.push(`  FAIL  seed=${seed}: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  if (pass) {
    rows.push(`  ok    4 seeds completed; k_eff = ${ks.map((k) => k.toFixed(4)).join(", ")}`);
  }
  return { name: "k-eigenvalue run on a non-representable cell size terminates", pass, rows };
}

function main(): void {
  console.log("\nCRITICALITY — regression checks\n");
  const checks = [checkGridStepPositive(), checkSlabRunTerminates()];
  for (const c of checks) {
    console.log(RULE);
    console.log(`${c.pass ? "PASS" : "FAIL"}  —  ${c.name}`);
    console.log(RULE);
    for (const r of c.rows) console.log(r);
    console.log("");
  }
  console.log("SUMMARY");
  for (const c of checks) console.log(`  [${c.pass ? "PASS" : "FAIL"}]  ${c.name}`);
  const all = checks.every((c) => c.pass);
  console.log(`\n${all ? "ALL REGRESSION CHECKS PASSED" : "SOME REGRESSION CHECKS FAILED"}\n`);
  process.exit(all ? 0 : 1);
}

main();
