# CRITICALITY

A scientifically correct **one-energy-group Monte Carlo neutron transport**
simulator that runs in the browser and computes **k-effective** for a painted
reactor geometry. The physics is real — delta-tracking transport with
k-eigenvalue power iteration. No shaders, no fake fields.

**Verified against published analytic criticality benchmarks** (Sood, Forster &
Parsons, LA-13511-MS): five bare slab / infinite-cylinder Pu-239 and U-235 cases
reproduced with a **worst-case reactivity bias of 57 pcm** and a mean bias of
−11 ± 24 pcm — statistically indistinguishable from zero. See
[`verification/REPORT.md`](verification/REPORT.md).

🌐 **Live demo:** https://izbanovj3-prog.github.io/criticality/

## What it does

- Solves the **k-eigenvalue** problem by the fission-generation (power-iteration)
  method, the way MCNP/OpenMC do it: transport a generation, count fission
  neutrons, renormalize, repeat; discard inactive generations, average over
  active ones, and report `k_eff` with a standard error.
- Transports neutrons with **delta-tracking (Woodcock tracking)** on the grid
  majorant cross-section, so heterogeneous geometry needs no surface tracking.
- Tallies scalar flux with a **track-length estimator** and draws it as a heatmap.
- Runs the entire Monte Carlo loop in a **Web Worker**, streaming per-generation
  results to the UI, which only renders. The UI never freezes.
- Uses a deterministic seeded RNG (**mulberry32**), so every run is reproducible.
- **Transient mode:** 0-D point kinetics with **six delayed-neutron precursor
  groups** (RK4), driven by the static run's reactivity `ρ = (k_eff − 1)/k_eff` —
  plots `n(t)/n₀` for a step reactivity insertion. Delayed-neutron data: Keepin
  (1965) for U-235 thermal fission, λᵢ = 0.0124…3.01 s⁻¹, β = 0.0065.
- **Live diagnostics:** Shannon entropy of the fission source and the 1/√N decay
  of σ(k_eff), both plotted live during a run rather than only in the offline
  report.

## Physics (one energy group, constant macroscopic cross-sections)

Each material has `Σs` (scatter), `Σc` (capture), `Σf` (fission), and `ν`
(neutrons per fission). Derived:

```
Σa = Σc + Σf          (absorption)
Σt = Σs + Σa          (total)
```

At a **real** collision the reaction is sampled by probability
`Σs/Σt : Σc/Σt : Σf/Σt`. Transport uses delta-tracking: sample a flight
`s = -ln(ξ)/Σ_majorant`; at the new point it is a real collision with
probability `Σt(r)/Σ_majorant`, otherwise a virtual collision and the neutron
keeps flying. Fission banks `floor(ν + ξ)` neutrons (unbiased: `E[floor(ν+U)] = ν`).
Vacuum edges leak (kill); reflective edges mirror the normal direction component.

The analytic infinite-medium benchmark is `k_inf = ν·Σf / Σa`.

## Self-test suite (in-engine)

`npm run validate` (and the in-app **Run validation suite** button) run four
self-consistency tests and print the actual numbers:

| Test | Check | Result |
|---|---|---|
| 1. Infinite medium | all-reflective single fuel `k_eff` == analytic `k_inf` within 3σ | `1.24900 ± 0.00134` vs `1.25000` (0.75σ) ✓ |
| 2. Leakage trend | vacuum boundaries, `k_eff` rises monotonically toward `k_inf` with size, staying below it | `0.428 → 1.187` over L=4…40, monotone ✓ |
| 3. Control | free-running (no renorm): `k<1` dies out, `k>1` grows | k=0.80 → extinct; k=1.25 → ×103 growth ✓ |
| 4. Point kinetics (6-group) | data integrity (β, one-group collapse), and for a small step ρ=0.1β the growth rate must equal the inhour-equation root (delayed neutrons govern), not the prompt `Λ/ρ` scale | collapse λ_eff 0.07683 vs 0.0767 (Δ 0.17%); ω matches inhour to 0.01%; period 98.6 s = 641× prompt ✓ |

The headless runner and the browser button share `src/suite.ts`, so they report
identical numbers.

## Verification against published analytic benchmarks (LA-13511)

The tests above are self-consistency checks. The **external** check is a headless
benchmark harness (`src/bench/`, run with `npm run bench`) that reproduces cases
from the standard analytic criticality benchmark set:

> S. Sood, R. A. Forster, D. K. Parsons, *Analytical Benchmark Test Set for
> Criticality Code Verification*, LANL report **LA-13511-MS** (1999),
> Section A "One-Energy Group Isotropic Scattering".

That section is itself **one energy group with isotropic scattering**, which is
exactly the model this code implements — so the benchmarks apply directly, with no
tuning. Cross-sections come from Tables 5 (Pu-239) and 12 (U-235); the analytic
critical dimensions from Tables 6, 7 and 13. At each published critical dimension
`k_eff` must equal 1, so the error is reported as a **reactivity bias in pcm**
(1 pcm = 10⁻⁵ in k):

| case (LA-13511 id) | geometry | analytic r_c (cm) | k @ r_c | bias (pcm) |
|---|---|---|---|---|
| `PUa-1-0-SL` | slab (half-thickness) | 1.853722 | 0.999579 ± 0.000636 | **−42 ± 64** |
| `Pub-1-0-SL` | slab (half-thickness) | 2.256751 | 1.000568 ± 0.000507 | **+57 ± 51** |
| `Pub-1-0-CY` | infinite cylinder (radius) | 4.279960 | 0.999616 ± 0.000465 | **−38 ± 46** |
| `Ua-1-0-SL` | slab (half-thickness) | 2.872934 | 1.000037 ± 0.000538 | **+4 ± 54** |
| `Ua-1-0-CY` | infinite cylinder (radius) | 5.284935 | 0.999646 ± 0.000511 | **−35 ± 51** |

Worst case **57 pcm**; mean bias **−11 ± 24 pcm** (−0.45σ) — no detectable
systematic error. Two further studies back the statistics:

- **1/√N convergence** — the standard error of `k_eff` vs neutrons-per-generation
  fits a log-log slope of **−0.488** (ideal −0.5, R² = 0.9986): the Monte-Carlo
  signature.
- **Shannon entropy of the fission source** — climbs from a point source and
  plateaus, which is what justifies the number of discarded inactive generations
  (standard OpenMC/MCNP practice).

`npm run report` regenerates [`verification/REPORT.md`](verification/REPORT.md)
and its SVG figures from scratch; seeds are fixed, so the numbers are reproducible.

> **Verification, not validation.** These are checks against *analytic theory* for
> the one-group model implemented here. They are **not** a comparison against
> measured critical assemblies (Godiva, Jezebel) — those are fast-spectrum,
> continuous-energy, 3-D systems that a one-group code cannot reproduce and must
> not be tuned to match. That work is scoped as future phases in the report.

## Stack & layout

- **TypeScript + Vite.** MC loop in `src/worker.ts`; UI renders on the main thread.

**Core engine**

- `src/rng.ts` — mulberry32 seeded RNG.
- `src/materials.ts` — material model + derived cross-sections + `k_inf`.
- `src/geometry.ts` — 2D material grid, per-edge boundaries, majorant.
- `src/transport.ts` — delta-tracking single-neutron transport + track-length tally.
- `src/keff.ts` — power iteration (`runKEigenvalue`) and free-running mode (`runFreeRunning`).
- `src/kinetics.ts` — 0-D point kinetics, six delayed groups (RK4) + inhour-equation root.
- `src/suite.ts` — the four self-test results, shared by console and browser.

**Browser app**

- `src/main.ts` — geometry editor, controls, flux heatmap, live k_eff plot.
- `src/worker.ts` / `src/protocol.ts` — the Web Worker and its typed message protocol.

**Benchmark harness** (headless, Node — this is where LA-13511 lives)

- `src/bench/benchmarks.ts` — LA-13511 cross-sections + analytic critical dimensions, each citing its source table.
- `src/bench/onegroup.ts` — analytic-geometry transport (bare slab / infinite cylinder, 3-D isotropic directions) as the benchmarks define them.
- `src/bench/search.ts` — critical-size bisection; converts the `k` uncertainty into a dimension uncertainty via `dk/dd`.
- `src/bench/verify.ts`, `studies.ts`, `svgplot.ts`, `report.ts` — pcm comparison, 1/√N and entropy studies, figures, report generator.
- `verification/` — the generated report, SVG figures and raw JSON data.

UI: left = paintable material grid (fuel / moderator / reflector / control / void)
with per-edge boundary toggles and presets; center = flux heatmap + neutron
count; right = `k_eff` convergence plot (running mean ± standard-error band) and
the validation suite.

## Running it

Requires Node 20+.

```bash
npm install
npm run dev        # dev server at http://localhost:5173
npm run validate   # the four self-tests (console)
npm run bench      # LA-13511 benchmark table with pcm biases
npm run report     # regenerate verification/REPORT.md + SVG figures
npm run typecheck  # tsc --noEmit
npm run build      # production build to dist/
```

<details>
<summary>Note for the original dev machine (no system Node)</summary>

A portable Node v22 lives at `../Obsidian/.tools/node-v22.14.0-win-x64`; prepend
it to `PATH` before the commands above:

```powershell
$env:PATH = "C:\Users\User\Desktop\Obsidian\.tools\node-v22.14.0-win-x64;$env:PATH"
```
</details>

Pushes to `main` are built and deployed to GitHub Pages by
[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml).

## Scope

One energy group, constant macroscopic cross-sections per material — which is
precisely the model the LA-13511 Section A benchmarks are defined for.
Continuous-energy / ENDF is intentionally out of scope for this MVP; it is a
prerequisite (together with 3-D geometry and an OpenMC cross-check) for any
future comparison against measured fast assemblies, as set out in the report.
