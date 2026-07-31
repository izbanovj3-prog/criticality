// 0-D POINT-KINETICS — the classical lumped model of reactor power transients,
// layered ON TOP of the static Monte Carlo result (it never re-computes k_eff;
// reactivity comes from a completed runKEigenvalue run: rho = (k-1)/k).
//
//   dn/dt   = (rho - beta)/Lambda * n(t) + sum_i lambda_i * C_i(t)
//   dC_i/dt = beta_i/Lambda * n(t) - lambda_i * C_i(t)
//
// n — neutron population (relative), C_i — delayed-neutron precursor
// concentrations. Integrated with classical fixed-step RK4.
//
// Delayed-neutron data: U-235 thermal fission, SIX precursor groups (Keepin).
// The integrator is group-count agnostic, so the one-group collapse below is
// kept alongside as a cross-check rather than as the working model.
// Lambda = 1.0e-4 s is a representative thermal-reactor prompt-neutron
// generation time (Duderstadt & Hamilton, "Nuclear Reactor Analysis", ch. 6).
//
// Sources and how the numbers were checked:
//   * G. R. Keepin, "Physics of Nuclear Kinetics", Addison-Wesley (1965), as
//     tabulated in Duderstadt & Hamilton (1976), Table 6-2.
//   * Independently cross-checked against "Delayed neutron characteristics for
//     thermal fission of 235U", Tab. 1 of the CTU Prague delayed-neutron
//     teaching module (EU Erasmus+ project material), which prints
//     lambda_i = 0.0124, 0.0305, 0.111, 0.301, 1.14, 3.01 s^-1 and
//     beta_i = 0.021, 0.140, 0.126, 0.252, 0.074, 0.027 % (total 0.640 %).
//     Its relative abundances a_i agree with the classic Keepin set to <0.0013.
//   * beta_i here are those relative abundances renormalized to the project's
//     documented beta_total = 0.0065 (the source's own total is 0.0064; the
//     difference is rounding in its printed percentages). Renormalizing keeps
//     beta continuous with the already-verified one-group model instead of
//     silently shifting it.
//   * Consistency invariant: collapsing these six groups back to one gives
//     lambda_eff = beta / sum_i(beta_i/lambda_i) = 0.0768 s^-1, within 0.17 %
//     of the 0.0767 s^-1 the one-group model already used. Asserted in the
//     validation suite so the data set cannot drift unnoticed.

export interface DelayedGroup {
  beta: number; // delayed fraction of this precursor group
  lambda: number; // precursor decay constant [1/s]
}

export interface KineticsParams {
  Lambda: number; // prompt-neutron generation time [s]
  groups: DelayedGroup[];
}

// Six-group U-235 thermal data (the working model). beta_i = a_i * BETA_TOTAL
// with a_i the Keepin relative abundances; see the header for provenance.
export const BETA_TOTAL_U235 = 0.0065;

export const U235_THERMAL_6G: KineticsParams = {
  Lambda: 1.0e-4,
  groups: [
    { beta: 0.03281250 * BETA_TOTAL_U235, lambda: 0.0124 }, // T1/2 = 55.72 s
    { beta: 0.21875000 * BETA_TOTAL_U235, lambda: 0.0305 }, // T1/2 = 22.72 s
    { beta: 0.19687500 * BETA_TOTAL_U235, lambda: 0.111 }, //  T1/2 =  6.22 s
    { beta: 0.39375000 * BETA_TOTAL_U235, lambda: 0.301 }, //  T1/2 =  2.30 s
    { beta: 0.11562500 * BETA_TOTAL_U235, lambda: 1.14 }, //   T1/2 =  0.61 s
    { beta: 0.04218750 * BETA_TOTAL_U235, lambda: 3.01 }, //   T1/2 =  0.23 s
  ],
};

// One-group collapse, kept for the consistency cross-check (not the working
// model): lambda_eff = beta / sum_i(beta_i/lambda_i) over the six groups above.
export const U235_THERMAL_1G: KineticsParams = {
  Lambda: 1.0e-4,
  groups: [{ beta: BETA_TOTAL_U235, lambda: 0.0767 }],
};

// Collapse an arbitrary group set to a single effective group. Preserves
// beta_total and sum(beta_i/lambda_i), the quantity that fixes the asymptotic
// period for small reactivity.
export function collapseToOneGroup(p: KineticsParams): { beta: number; lambdaEff: number } {
  let b = 0;
  let s = 0;
  for (const g of p.groups) {
    b += g.beta;
    s += g.beta / g.lambda;
  }
  return { beta: b, lambdaEff: s > 0 ? b / s : NaN };
}

export function betaTotal(p: KineticsParams): number {
  let b = 0;
  for (const g of p.groups) b += g.beta;
  return b;
}

// Reactivity from a computed multiplication factor:  rho = (k - 1) / k
export function reactivityFromK(k: number): number {
  return (k - 1) / k;
}

export type Termination = "completed" | "overflow" | "underflow";

export interface KineticsConfig {
  params: KineticsParams;
  rho: number; // total reactivity for t >= 0 (step inserted at t = 0)
  simTime: number; // [s]
  dt: number; // requested RK4 step [s] (clamped for stability, see below)
  maxPoints?: number; // decimated output length (default 2000)
}

export interface KineticsResult {
  t: Float64Array; // sample times [s]
  n: Float64Array; // n(t)/n0
  dtUsed: number; // actual RK4 step after the stability clamp [s]
  termination: Termination;
  omega: number; // dominant inhour root for cfg.rho [1/s] (NaN if rho <= 0)
  runtimeMs: number;
}

// Dominant root omega of the INHOUR EQUATION
//   rho = omega*Lambda + sum_i omega*beta_i / (omega + lambda_i)
// For rho > 0 the dominant root is positive and unique; the LHS-RHS difference
// is monotone in omega, so bisection on (0, rho/Lambda + 1] converges (at
// omega = rho/Lambda the prompt term alone already exceeds rho).
export function inhourOmega(params: KineticsParams, rho: number): number {
  if (rho <= 0) return NaN;
  const f = (w: number) => {
    let s = w * params.Lambda;
    for (const g of params.groups) s += (w * g.beta) / (w + g.lambda);
    return s - rho;
  };
  let lo = 0;
  let hi = rho / params.Lambda + 1;
  for (let i = 0; i < 200; i++) {
    const mid = 0.5 * (lo + hi);
    if (f(mid) > 0) hi = mid;
    else lo = mid;
  }
  return 0.5 * (lo + hi);
}

// Integrate the point-kinetics system with classical RK4 at a fixed step.
// Initial condition: critical equilibrium at t < 0 (rho = 0, all derivatives
// zero):  n0 = 1,  C_i(0) = beta_i * n0 / (Lambda * lambda_i).
// At t = 0 the reactivity steps to cfg.rho and stays constant (autonomous ODE).
export function runPointKinetics(cfg: KineticsConfig): KineticsResult {
  const t0ms = Date.now();
  const { params, rho, simTime } = cfg;
  const L = params.Lambda;
  const G = params.groups.length;
  const beta = betaTotal(params);

  // Stability clamp: the stiffest eigenvalue is ~ |rho - beta|/Lambda (prompt
  // decay/growth) plus the fastest precursor constant. Keeping dt*rate <= 0.1
  // stays far inside the RK4 stability region and keeps the local error tiny.
  let lambdaMax = 0;
  for (const g of params.groups) lambdaMax = Math.max(lambdaMax, g.lambda);
  const rateMax = Math.abs(rho - beta) / L + lambdaMax;
  const dtUsed = Math.min(cfg.dt, 0.1 / rateMax);
  const steps = Math.max(1, Math.ceil(simTime / dtUsed));

  // State vector y = [n, C_1..C_G] at critical equilibrium.
  const y = new Float64Array(1 + G);
  y[0] = 1;
  for (let i = 0; i < G; i++) y[1 + i] = params.groups[i].beta / (L * params.groups[i].lambda);

  // dy/dt of the point-kinetics equations.
  const deriv = (yy: Float64Array, out: Float64Array) => {
    // dn/dt = (rho - beta)/Lambda * n + sum_i lambda_i * C_i
    let s = 0;
    for (let i = 0; i < G; i++) s += params.groups[i].lambda * yy[1 + i];
    out[0] = ((rho - beta) / L) * yy[0] + s;
    // dC_i/dt = beta_i/Lambda * n - lambda_i * C_i
    for (let i = 0; i < G; i++) {
      out[1 + i] = (params.groups[i].beta / L) * yy[0] - params.groups[i].lambda * yy[1 + i];
    }
  };

  const maxPoints = cfg.maxPoints ?? 2000;
  const stride = Math.max(1, Math.ceil(steps / maxPoints));
  const ts: number[] = [0];
  const ns: number[] = [1];

  const dim = 1 + G;
  const k1 = new Float64Array(dim);
  const k2 = new Float64Array(dim);
  const k3 = new Float64Array(dim);
  const k4 = new Float64Array(dim);
  const tmp = new Float64Array(dim);

  let termination: Termination = "completed";
  for (let s = 1; s <= steps; s++) {
    // classical RK4: y' = f(y), y_{n+1} = y_n + dt/6 (k1 + 2k2 + 2k3 + k4)
    deriv(y, k1);
    for (let j = 0; j < dim; j++) tmp[j] = y[j] + 0.5 * dtUsed * k1[j];
    deriv(tmp, k2);
    for (let j = 0; j < dim; j++) tmp[j] = y[j] + 0.5 * dtUsed * k2[j];
    deriv(tmp, k3);
    for (let j = 0; j < dim; j++) tmp[j] = y[j] + dtUsed * k3[j];
    deriv(tmp, k4);
    for (let j = 0; j < dim; j++) y[j] += (dtUsed / 6) * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]);

    // Guard runaway excursions (super-prompt-critical steps overflow doubles).
    const brk: Termination | null = y[0] > 1e12 ? "overflow" : y[0] < 1e-12 ? "underflow" : null;
    if (s % stride === 0 || s === steps || brk) {
      ts.push(s * dtUsed);
      ns.push(y[0]);
    }
    if (brk) {
      termination = brk;
      break;
    }
  }

  return {
    t: Float64Array.from(ts),
    n: Float64Array.from(ns),
    dtUsed,
    termination,
    omega: inhourOmega(params, rho),
    runtimeMs: Date.now() - t0ms,
  };
}
