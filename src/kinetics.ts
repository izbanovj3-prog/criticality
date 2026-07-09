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
// Delayed-neutron data (U-235, thermal fission), collapsed to ONE effective
// group; the integrator is group-count agnostic, so extending to Keepin's six
// groups is purely a data change:
//   beta_total = 0.0065
//   lambda_eff = beta / sum_i(beta_i/lambda_i) ~= 0.0767 s^-1
// Source: G. R. Keepin, "Physics of Nuclear Kinetics", Addison-Wesley (1965);
// as tabulated in Duderstadt & Hamilton, "Nuclear Reactor Analysis", Wiley
// (1976), Table 6-2. Lambda = 1.0e-4 s is a representative thermal-reactor
// prompt-neutron generation time (Duderstadt & Hamilton, ch. 6).

export interface DelayedGroup {
  beta: number; // delayed fraction of this precursor group
  lambda: number; // precursor decay constant [1/s]
}

export interface KineticsParams {
  Lambda: number; // prompt-neutron generation time [s]
  groups: DelayedGroup[];
}

export const U235_THERMAL_1G: KineticsParams = {
  Lambda: 1.0e-4,
  groups: [{ beta: 0.0065, lambda: 0.0767 }],
};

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
