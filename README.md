# CRITICALITY

A scientifically correct **2D one-energy-group Monte Carlo neutron transport**
simulator that runs in the browser and computes **k-effective** for a painted
reactor geometry. The physics is real — delta-tracking transport with
k-eigenvalue power iteration — and validated against analytic benchmarks. No
shaders, no fake fields.

![graphite / cherenkov-blue / amber instrument UI]()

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
- **Transient mode:** 0-D point kinetics (one delayed-neutron group, RK4) driven
  by the static run's reactivity `ρ = (k_eff − 1)/k_eff` — plots `n(t)/n₀` for a
  step reactivity insertion. Delayed-neutron data: Keepin (1965) / Duderstadt &
  Hamilton (1976), Table 6-2.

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

## Validation suite

`npm run validate` (and the in-app **Run validation suite** button) run four
benchmark tests and print the actual numbers:

| Test | Check | Result |
|---|---|---|
| 1. Infinite medium | all-reflective single fuel `k_eff` == analytic `k_inf` within 3σ | `1.24900 ± 0.00134` vs `1.25000` (0.75σ) ✓ |
| 2. Leakage trend | vacuum boundaries, `k_eff` rises monotonically toward `k_inf` with size, staying below it | `0.428 → 1.187` over L=4…40, monotone ✓ |
| 3. Control | free-running (no renorm): `k<1` dies out, `k>1` grows | k=0.80 → extinct; k=1.25 → ×103 growth ✓ |
| 4. Point kinetics | small step ρ=0.1β: growth rate must equal the inhour-equation root (delayed neutrons govern), not the prompt `Λ/ρ` scale | ω matches inhour to 0.00%; period 117.5 s = 764× prompt ✓ |

The headless runner and the browser button share `src/suite.ts`, so they report
identical numbers.

## Stack & layout

- **TypeScript + Vite.** MC loop in `src/worker.ts`; UI renders on the main thread.
- `src/rng.ts` — mulberry32 seeded RNG.
- `src/materials.ts` — material model + derived cross-sections + `k_inf`.
- `src/geometry.ts` — 2D material grid, per-edge boundaries, majorant.
- `src/transport.ts` — delta-tracking single-neutron transport + track-length tally.
- `src/keff.ts` — power iteration (`runKEigenvalue`) and free-running mode (`runFreeRunning`).
- `src/suite.ts` — the three validation tests as structured results.
- `src/main.ts` — geometry editor, controls, flux heatmap, live k_eff plot.

UI: left = paintable material grid (fuel / moderator / reflector / control / void)
with per-edge boundary toggles and presets; center = flux heatmap + neutron
count; right = `k_eff` convergence plot (running mean ± standard-error band) and
the validation suite.

## Running it

This workspace has no system Node — a portable Node v22 lives at
`../Obsidian/.tools/node-v22.14.0-win-x64`. Prepend it to `PATH` first.

```powershell
$env:PATH = "C:\Users\User\Desktop\Obsidian\.tools\node-v22.14.0-win-x64;$env:PATH"
npm install
npm run validate   # headless physics validation (console)
npm run typecheck  # tsc --noEmit
npm run dev        # dev server at http://localhost:5173
npm run build      # production build to dist/
```

## Scope

One energy group, constant macroscopic cross-sections per material.
Continuous-energy / ENDF is intentionally out of scope for this MVP.
