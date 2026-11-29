// Fills the explanatory sections of the page (Verification, Limitations) with
// numbers read DIRECTLY from the files the verification scripts write:
//
//   verification/data/benchmarks.json   <- npm run report   (src/bench/report.ts)
//   verification/data/convergence.json  <- npm run report   (also npx tsx src/bench/step4.ts)
//   verification/data/model2d.json      <- npm run model2d  (src/bench/model2d.ts)
//
// Vite inlines the JSON at build time. This file only formats (rounds) values; it
// never computes a result, so the page cannot show a figure a script did not
// produce. Re-run the scripts and rebuild, and the page follows.

import bench from "../verification/data/benchmarks.json";
import conv from "../verification/data/convergence.json";
import m2d from "../verification/data/model2d.json";
import { U235_THERMAL_6G } from "./kinetics.js";

const signed = (x: number, d = 0) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(d)}`;
const minus = (s: string) => s.replace(/^-/, "−");
const pm = (v: string, e: string) => `${v} ± ${e}`;

const ratios = m2d.rows.map((r) => r.ratio);
const first = conv.points[0];
const last = conv.points[conv.points.length - 1];

const fields: Record<string, string> = {
  "bench.count": String(bench.rows.length),
  "bench.mean": pm(signed(bench.summary.meanBiasPcm), bench.summary.meanBiasErrPcm.toFixed(0)),
  "bench.worst": bench.summary.worstAbsPcm.toFixed(0),
  "bench.maxz": bench.summary.maxAbsZ.toFixed(1),
  "bench.pass": String(bench.passPcm),
  "bench.stats": `${bench.stats.N.toLocaleString("en-US")} neutrons per generation, ${bench.stats.inactive} discarded + ${bench.stats.active} averaged generations`,
  "conv.case": conv.caseId,
  "conv.n": String(conv.points.length),
  "conv.range": `${first.N.toLocaleString("en-US")} to ${last.N.toLocaleString("en-US")}`,
  "conv.slope": minus(conv.slope.toFixed(3)),
  "conv.r2": conv.r2.toFixed(4),
  "m2d.range": `${Math.min(...ratios).toFixed(3)}–${Math.max(...ratios).toFixed(3)}`,
  "m2d.checks": m2d.rows.map((r) => pm(r.kAtAStar.toFixed(4), r.kAtAStarErr.toFixed(4))).join(", "),
  "kin.lambda": sci(U235_THERMAL_6G.Lambda),
};

// Scientific notation with a superscript exponent, e.g. 1e-4 -> "10⁻⁴".
function sci(x: number): string {
  const e = Math.floor(Math.log10(x));
  const m = x / 10 ** e;
  const sup = String(e).replace("-", "⁻").replace(/\d/g, (c) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(c)]);
  return `${Math.abs(m - 1) < 1e-12 ? "" : `${m.toPrecision(3)} × `}10${sup}`;
}

document.querySelectorAll<HTMLElement>("[data-f]").forEach((el) => {
  el.textContent = fields[el.dataset.f ?? ""] ?? "?";
});

function fillTable(id: string, rows: string[][]) {
  const tbody = document.querySelector(`#${id} tbody`)!;
  for (const cells of rows) {
    const tr = document.createElement("tr");
    cells.forEach((c, i) => {
      const td = document.createElement("td");
      td.textContent = c;
      if (id === "benchTable" && i === 1) td.className = "l";
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  }
}

fillTable(
  "benchTable",
  bench.rows.map((r) => [
    r.id,
    `${r.geometry === "slab" ? "slab" : "cylinder"}, ${r.material}`,
    r.rcCm.toFixed(6),
    "1",
    r.kAtRc.toFixed(6),
    r.kErr.toFixed(6),
    pm(signed(r.biasPcm), r.biasErrPcm.toFixed(0)),
  ]),
);

fillTable(
  "m2dTable",
  m2d.rows.map((r) => [
    r.id,
    r.rcCm.toFixed(6),
    pm(r.kAtRc.toFixed(4), r.kAtRcErr.toFixed(4)),
    pm(r.aStarCm.toFixed(3), r.aStarErrCm.toFixed(3)),
    pm(r.ratio.toFixed(3), r.ratioErr.toFixed(3)),
  ]),
);
