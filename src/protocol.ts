// Message protocol between the UI thread and the MC Web Worker.
// The worker does ALL transport; the UI thread only renders what it receives.

import type { Grid } from "./geometry.js";
import type { KConfig } from "./keff.js";
import type { TestResult } from "./suite.js";

// KConfig minus the live callback (functions can't cross postMessage).
export type WireConfig = Omit<KConfig, "onGeneration">;

export type ToWorker =
  | { type: "run"; grid: Grid; cfg: WireConfig }
  | { type: "validate" };

export type FromWorker =
  | {
      type: "gen";
      gen: number;
      isActive: boolean;
      k: number;
      population: number; // source neutrons started this generation
      produced: number; // fission neutrons banked this generation
      kMean: number;
      kStdErr: number;
      inactive: number;
      active: number;
    }
  | { type: "flux"; flux: Float64Array; nx: number; ny: number }
  | { type: "done"; kMean: number; kStdErr: number; runtimeMs: number }
  | { type: "suiteTest"; result: TestResult }
  | { type: "suiteDone"; allPass: boolean };
