// MC Web Worker: runs the k-eigenvalue power iteration off the UI thread and
// streams per-generation results back. The UI thread never blocks.

import { runKEigenvalue } from "./keff.js";
import { testInfiniteMedium, testLeakageTrend, testControl } from "./suite.js";
import type { ToWorker, FromWorker } from "./protocol.js";

// In a dedicated worker `postMessage` is a global; declare it for the type checker.
declare function postMessage(message: unknown, transfer?: Transferable[]): void;

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data;

  if (msg.type === "validate") {
    // Run the three benchmark tests, streaming each result as it finishes.
    let allPass = true;
    for (const test of [testInfiniteMedium, testLeakageTrend, testControl]) {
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
