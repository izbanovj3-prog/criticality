// MC Web Worker: runs the k-eigenvalue power iteration off the UI thread and
// streams per-generation results back. The UI thread never blocks.

import { runKEigenvalue } from "./keff.js";
import { runPointKinetics } from "./kinetics.js";
import { testInfiniteMedium, testLeakageTrend, testControl, testPointKinetics } from "./suite.js";
import type { ToWorker, FromWorker } from "./protocol.js";

// In a dedicated worker `postMessage` is a global; declare it for the type checker.
declare function postMessage(message: unknown, transfer?: Transferable[]): void;

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data;

  if (msg.type === "kinetics") {
    // Point-kinetics transient: deterministic RK4, near-instant, but it still
    // runs here so the UI thread never does physics.
    const r = runPointKinetics(msg.cfg);
    const km: FromWorker = {
      type: "kineticsResult",
      t: r.t,
      n: r.n,
      dtUsed: r.dtUsed,
      termination: r.termination,
      omega: r.omega,
      rhoTotal: msg.cfg.rho,
      runtimeMs: r.runtimeMs,
    };
    postMessage(km, [r.t.buffer, r.n.buffer]);
    return;
  }

  if (msg.type === "validate") {
    // Run the benchmark tests, streaming each result as it finishes.
    let allPass = true;
    for (const test of [testInfiniteMedium, testLeakageTrend, testControl, testPointKinetics]) {
      const result = test();
      allPass = allPass && result.pass;
      const m: FromWorker = { type: "suiteTest", result };
      postMessage(m);
    }
    const done: FromWorker = { type: "suiteDone", allPass };
    postMessage(done);
    return;
  }

  if (msg.type !== "run") return;
  const { grid, cfg } = msg;

  let lastFluxGen = -100;

  const res = runKEigenvalue(grid, {
    ...cfg,
    onGeneration: (info) => {
      const gm: FromWorker = {
        type: "gen",
        gen: info.gen,
        isActive: info.isActive,
        k: info.k,
        population: info.started,
        produced: info.produced,
        kMean: info.kMean,
        kStdErr: info.kStdErr,
        entropy: info.entropy,
        entropyMax: info.entropyMax,
        inactive: cfg.inactive,
        active: cfg.active,
      };
      postMessage(gm);

      // Throttle live flux snapshots (only meaningful during active gens).
      if (info.isActive && info.gen - lastFluxGen >= 4) {
        lastFluxGen = info.gen;
        const snap = info.flux.slice();
        const fm: FromWorker = { type: "flux", flux: snap, nx: grid.nx, ny: grid.ny };
        postMessage(fm, [snap.buffer]);
      }
    },
  });

  // Final normalized flux + completion.
  const finalFlux = res.flux.slice();
  const fm: FromWorker = { type: "flux", flux: finalFlux, nx: grid.nx, ny: grid.ny };
  postMessage(fm, [finalFlux.buffer]);
  const dm: FromWorker = {
    type: "done",
    kMean: res.kMean,
    kStdErr: res.kStdErr,
    runtimeMs: res.runtimeMs,
  };
  postMessage(dm);
};
