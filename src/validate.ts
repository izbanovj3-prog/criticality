// Headless validation runner. Run with:  npm run validate
// Uses the shared suite (src/suite.ts) so the console and the in-browser
// "Run validation suite" button report identical numbers.

import { runSuite } from "./suite.js";

const RULE = "=".repeat(66);

function main(): void {
  console.log("\nCRITICALITY — validation suite\n");
  const results = runSuite();
  for (const r of results) {
    console.log(RULE);
    console.log(`${r.pass ? "PASS" : "FAIL"}  —  ${r.name}`);
    console.log(RULE);
    for (const row of r.rows) console.log("  " + row);
    console.log(`  → ${r.summary}`);
    console.log("");
  }
  console.log("SUMMARY");
  for (const r of results) console.log(`  [${r.pass ? "PASS" : "FAIL"}]  ${r.name}`);
  const allPass = results.every((r) => r.pass);
  console.log(`\n${allPass ? "ALL TESTS PASSED" : "SOME TESTS FAILED"}\n`);
  process.exit(allPass ? 0 : 1);
}

main();
