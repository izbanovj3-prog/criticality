# CRITICALITY — Verification Report

**One-group Monte Carlo neutron transport (k-eigenvalue): verification against analytic criticality benchmarks**

Generated: 2026-11-29  ·  Solver: delta-tracking (Woodcock) one-speed Monte Carlo with k-eigenvalue power iteration  ·  Seeded RNG: mulberry32 (results reproducible)

---

## Abstract

This report **verifies** a one-energy-group Monte Carlo neutron-transport solver against the
published *analytic* one-group criticality benchmark set of Sood, Forster & Parsons
(LA-13511-MS, 1999). For five bare, homogeneous, isotropic-scattering cases (slab and
infinite cylinder, Pu-239 and U-235), the Monte Carlo k-effective at each published critical
dimension agrees with the analytic value (k = 1) to within **57 pcm** worst-case,
with a mean bias of -11 ± 24 pcm — statistically consistent with zero.
The statistical behaviour is confirmed to follow the Monte-Carlo 1/√N law
(fitted log-log slope -0.488, ideal −0.5), and source convergence is
demonstrated via the Shannon entropy of the fission source.

> **Verification, not validation.** These benchmarks test correctness against *analytic theory*
> for the one-group model the code implements. They are **not** a comparison to measured
> critical assemblies (e.g. Godiva, Jezebel), which are fast-spectrum, continuous-energy, 3-D
> systems a one-group code cannot and should not be tuned to reproduce. That validation is
> scoped as future work (§7).

> **Which code is verified.** Every number in this report comes from the headless
> *benchmark harness* (`src/bench/onegroup.ts`), which moves neutrons in 3-D as the
> benchmarks require. The interactive *browser engine* (`src/transport.ts`, `src/keff.ts`)
> shares the algorithm, random-number generator and cross-section formulas, but moves
> neutrons only in the 2-D plane, so **these results do not verify the browser engine**.
> Its 2-D model error is measured separately by `npm run model2d`.

---

## 1. Method

- **Code:** the benchmark harness `src/bench/onegroup.ts` (not the browser engine).
- **Transport:** delta-tracking (Woodcock) on the majorant cross section; for a single
  homogeneous material this reduces to analog free flight, and the majorant-invariance was
  checked explicitly (varying the majorant by 2.5× changes k by <0.5 σ).
- **Geometry:** analytic convex regions — bare **slab** (|x| < a, infinite in y, z) and bare
  **infinite cylinder** (x²+y² < R², infinite in z) — with **3-D isotropic** directions
  (μ uniform on [−1,1]), matching the benchmark definitions. No spatial staircasing.
- **Eigenvalue:** fission-generation power iteration; inactive generations discarded for source
  convergence, k averaged over active generations with its standard error.
- **RNG:** mulberry32, seeded per case for bit-reproducibility.

The one-group cross sections (LA-13511 Tables 5 and 12) reproduce the report's stated
infinite-medium multiplication and secondary ratio exactly:

| material | Σ_s | Σ_c | Σ_f | ν | Σ_t | c | k_∞ |
|---|---|---|---|---|---|---|---|
| Pu-239(a) | 0.225216 | 0.019584 | 0.081600 | 3.24 | 0.32640 | 1.5000 | 2.612903 |
| Pu-239(b) | 0.225216 | 0.019584 | 0.081600 | 2.84 | 0.32640 | 1.4000 | 2.290323 |
| U-235(a) | 0.248064 | 0.013056 | 0.065280 | 2.7 | 0.32640 | 1.3000 | 2.250000 |

(ν for Pu-239(a) is given here as 3.24, recovered from the report's k_∞ = 2.612903; the
scanned report digit was ambiguous, so every cross section was checked against a reported
invariant.)

## 2. Analytic benchmark verification (LA-13511)

k_eff evaluated at each published analytic critical dimension (where k must equal 1), with
N = 30000 neutrons/generation, 60 inactive + 240 active
generations. The "MC critical d*" column is the dimension at which the code predicts k = 1,
obtained from k(r_c) and the local slope dk/dd. Reactivity bias in pcm (1 pcm = 10⁻⁵ in k).

| case (LA-13511 id) | geometry | analytic r_c (cm) | MC critical d* ± σ (cm) | k @ r_c | bias (pcm) | result |
|---|---|---|---|---|---|---|
| `PUa-1-0-SL` | slab (half-thick.) | 1.853722 | 1.85485 ± 0.00170 | 0.999579 ± 0.000636 | -42 ± 64 | **PASS** |
| `Pub-1-0-SL` | slab (half-thick.) | 2.256751 | 2.25470 ± 0.00184 | 1.000568 ± 0.000507 | +57 ± 51 | **PASS** |
| `Pub-1-0-CY` | inf. cylinder (radius) | 4.279960 | 4.28217 ± 0.00268 | 0.999616 ± 0.000465 | -38 ± 46 | **PASS** |
| `Ua-1-0-SL` | slab (half-thick.) | 2.872934 | 2.87276 ± 0.00251 | 1.000037 ± 0.000538 | +4 ± 54 | **PASS** |
| `Ua-1-0-CY` | inf. cylinder (radius) | 5.284935 | 5.28725 ± 0.00334 | 0.999646 ± 0.000511 | -35 ± 51 | **PASS** |

**Worst-case bias 57 pcm; mean bias -11 ± 24 pcm**
(standard error of the mean of five independent runs). Every case lies within
1.1σ of k = 1, well inside the 300-pcm acceptance, and the mean is
statistically consistent with zero systematic error. (Spheres PUb-1-0-SP and
Ua-1-0-SP require 3-D spherical geometry and are deferred to §6.)

## 3. Statistical convergence (1/√N)

The standard error of k_eff vs neutrons-per-generation N, on log-log axes, for case
`Ua-1-0-SL` (200 active generations), from 8 independent runs of the
**benchmark harness** (3-D directions, analytic slab) at N = 250 … 32000.
(The live slope shown in the browser is a different measurement: one run of the 2-D browser
engine, fitted against the number of active generations.)

![k_eff standard error vs N](convergence.svg)

Fitted slope **-0.488** (ideal −0.5), R² = 0.9986 — the Monte-Carlo
1/√N signature. Halving the uncertainty costs 4× the histories.

## 4. Source convergence (Shannon entropy)

Shannon entropy H = −Σ pᵢ log₂ pᵢ of the fission-source spatial distribution per generation,
starting from a point source in a loosely-coupled 8.0-mfp Ua-1-0-SL slab
(50-bin mesh):

![Shannon entropy of the fission source](entropy.svg)

Entropy climbs from the localized start and **plateaus at 5.511 bits by
generation 17** (below H_max = 5.64 because the fundamental mode is
peaked, not uniform). This justifies discarding **≥ 22 inactive generations**
for this coupling; the compact critical benchmarks of §2 converge in ~2 generations, so the
60-generation inactive count used there is conservative.

## 5. Confidence interval

High-statistics run of `Ua-1-0-SL` at its analytic critical dimension (N = 40000, 300 active):

- mean k_eff = **0.999705 ± 0.000395** (1σ)
- 95% confidence interval = **[0.998931, 1.000479]** — contains the
  expected critical value 1.000000.

## 6. Verification statement

> The one-group delta-tracking Monte Carlo solver reproduces every applicable analytic bare
> slab and infinite-cylinder criticality benchmark in LA-13511-MS (one-group, isotropic
> scattering) to within 57 pcm, with no detectable systematic bias, correct 1/√N
> statistical convergence, and demonstrated fission-source convergence. The solver is
> **verified** for the one-group transport model it implements.

## 7. Roadmap to validation (Phase 6 — not yet done)

Validation against *measured* critical assemblies (Godiva bare ²³⁵U sphere, Jezebel bare
²³⁹Pu sphere) is **out of scope for a one-group code** and is deliberately not attempted here.
It requires, in order:

1. **Energy treatment:** replace the one-group constant cross sections with continuous-energy
   or fine-multigroup data (ENDF/B) — fast assemblies are spectrum-sensitive.
2. **Geometry:** add true 3-D spherical geometry (the analytic spheres above are the first step).
3. **Code-to-code cross-check:** build the same models in OpenMC and compare before claiming
   agreement with the measured benchmark k_eff.

Only after (1)–(3) is a Godiva/Jezebel comparison meaningful. Reporting a one-group "match" to
those assemblies would require tuning cross sections and would be scientifically invalid.

## 8. References

- S. Sood, R. A. Forster, D. K. Parsons, *Analytical Benchmark Test Set for Criticality Code
  Verification*, Los Alamos National Laboratory report **LA-13511-MS** (1999). Cross sections:
  Tables 5 (Pu-239), 12 (U-235). Critical dimensions: Tables 6, 7 (Pu-239), 13 (U-235),
  Section A "One-Energy Group Isotropic Scattering".

## 9. Reproducibility

Deterministic mulberry32 seeds make every number above reproducible. Regenerate with:

```
npm run report      # this report + figures + verification/data/{benchmarks,convergence,entropy,confidence}.json
npm run model2d     # 2-D model error of the browser engine -> verification/data/model2d.json
npm run validate    # the 4 self-consistency checks of the browser engine
npm run regress     # regression checks (zero-length tally step)
npx tsx src/bench/step3.ts   # benchmark table only
npx tsx src/bench/step4.ts   # statistical studies only
```
