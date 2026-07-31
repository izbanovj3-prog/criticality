// Message protocol between the UI thread and the MC Web Worker.
// The worker does ALL transport; the UI thread only renders what it receives.

import type { Grid } from "./geometry.js";
import type { KConfig } from "./keff.js";
import type { TestResult } from "./suite.js";
import type { KineticsConfig, Termination } from "./kinetics.js";

// KConfig minus the live callback (functions can't cross postMessage).
export type WireConfig = Omit<KConfig, "onGeneration">;

export type ToWorker =
  | { type: "run"; grid: Grid; cfg: WireConfig }
  | { type: "kinetics"; cfg: KineticsConfig }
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
      entropy: number; // Shannon entropy of this generation's fission source [bits]
      entropyMax: number; // log2(mesh bins)
      inactive: number;
      active: number;
    }
  | { type: "flux"; flux: Float64Array; nx: number; ny: number }
  | { type: "done"; kMean: number; kStdErr: number; runtimeMs: number }
  | {
      type: "kineticsResult";
      t: Float64Array; // sample times [s]
      n: Float64Array; // n(t)/n0
      dtUsed: number;
      termination: Termination;
      omega: number; // dominant inhour root [1/s] (NaN if rho <= 0)
      rhoTotal: number;
      runtimeMs: number;
    }
  | { type: "suiteTest"; result: TestResult }
  | { type: "suiteDone"; allPass: boolean };
