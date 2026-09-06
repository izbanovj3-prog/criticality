// Single-neutron transport via DELTA-TRACKING (Woodcock tracking) on the grid
// majorant, with track-length flux tallies and reflective/vacuum boundaries.

import type { Grid } from "./geometry.js";
import { materialAt, width, height, clampCell } from "./geometry.js";
import { Sigma_t } from "./materials.js";
import type { RNG } from "./rng.js";

const EPS = 1e-9;

export interface Neutron {
  x: number;
  y: number;
  dirX: number; // unit direction
  dirY: number;
}

// A fission site banked for the next generation's source.
export interface Site {
  x: number;
  y: number;
}

// Distance along one axis to the next grid line (internal cell edge or domain
// edge), used to walk the flux tally cell by cell. Must always return a
// STRICTLY POSITIVE distance, or the walk in depositTrack cannot advance.
// Exported so the regression test can assert that invariant directly.
export function tToNextGrid(pos: number, dir: number, cell: number): number {
  if (dir === 0) return Infinity;
  if (dir > 0) {
    let next = (Math.floor(pos / cell) + 1) * cell;
    if (next <= pos + EPS) next += cell; // already on a line -> step to the next
    return (next - pos) / dir;
  }
  let prev = Math.floor(pos / cell) * cell;
  if (prev >= pos - EPS) prev -= cell; // already on a line -> step to previous
  return (prev - pos) / dir; // negative / negative -> positive distance
}

// Track-length flux estimator: deposit `len` of path (from x0,y0 heading
// dirX,dirY) into every grid cell it crosses. Each sub-segment lies entirely
// inside one cell, so the segment midpoint identifies the cell unambiguously.
function depositTrack(
  tally: Float64Array,
  g: Grid,
  x0: number,
  y0: number,
  dirX: number,
  dirY: number,
  len: number,
): void {
  let x = x0;
  let y = y0;
  let rem = len;
  while (rem > EPS) {
    const tx = tToNextGrid(x, dirX, g.dx);
    const ty = tToNextGrid(y, dirY, g.dy);
    const step = Math.min(rem, tx, ty);
    // The walk must always advance. A non-positive step means a distance-to-line
    // came back as ~0 (neutron sitting exactly on a grid line), which would spin
    // this loop forever — in the Web Worker that is a silent hang with no error.
    // Fail loudly instead of hanging.
    if (!(step > 0)) {
      throw new Error(
        `depositTrack: non-advancing step ${step} at x=${x} y=${y} ` +
          `dir=(${dirX},${dirY}) dx=${g.dx} dy=${g.dy} tx=${tx} ty=${ty} rem=${rem}`,
      );
    }
    const ix = clampCell(Math.floor((x + dirX * step * 0.5) / g.dx), g.nx);
    const iy = clampCell(Math.floor((y + dirY * step * 0.5) / g.dy), g.ny);
    tally[iy * g.nx + ix] += step;
    x += dirX * step;
    y += dirY * step;
    rem -= step;
  }
}

// Distance to the nearest DOMAIN edge along the ray, and which axis limits it.
function distToDomainEdge(
  n: Neutron,
  W: number,
  H: number,
): { dist: number; axis: "x" | "y" } {
  let dist = Infinity;
  let axis: "x" | "y" = "x";
  if (n.dirX > 0) {
    const t = (W - n.x) / n.dirX;
    if (t < dist) {
      dist = t;
      axis = "x";
    }
  } else if (n.dirX < 0) {
    const t = (0 - n.x) / n.dirX;
    if (t < dist) {
      dist = t;
      axis = "x";
    }
  }
  if (n.dirY > 0) {
    const t = (H - n.y) / n.dirY;
    if (t < dist) {
      dist = t;
      axis = "y";
    }
  } else if (n.dirY < 0) {
    const t = (0 - n.y) / n.dirY;
    if (t < dist) {
      dist = t;
      axis = "y";
    }
  }
  return { dist, axis };
}

// Transport one neutron until it dies (capture, fission, or vacuum leakage).
// Mutates `n`. Returns the fission sites it banked for the next generation.
// If `tally` is non-null, accumulates track lengths for the flux estimate.
export function transportNeutron(
  n: Neutron,
  g: Grid,
  maj: number,
  rng: RNG,
  tally: Float64Array | null,
): Site[] {
  const W = width(g);
  const H = height(g);
  const bank: Site[] = [];

  for (;;) {
    // --- Delta-tracking (Woodcock): sample free flight on the majorant. ---
    // s = -ln(xi) / Sigma_majorant
    let s = -Math.log(rng()) / maj;

    // March to the sampled point, reflecting/leaking at domain edges en route.
    let leaked = false;
    while (s > EPS) {
      const { dist, axis } = distToDomainEdge(n, W, H);
      const step = Math.min(s, dist);
      if (tally) depositTrack(tally, g, n.x, n.y, n.dirX, n.dirY, step);
      n.x += n.dirX * step;
      n.y += n.dirY * step;
      s -= step;
      if (s <= EPS) break; // reached the candidate collision point

      // Landed on a domain edge.
      const edge =
        axis === "x"
          ? n.dirX > 0
            ? "right"
            : "left"
          : n.dirY > 0
            ? "top"
            : "bottom";
      if (g.edges[edge] === "vacuum") {
        leaked = true; // leakage -> neutron killed
        break;
      }
      // Reflective boundary: mirror the normal direction component, continue.
      if (axis === "x") n.dirX = -n.dirX;
      else n.dirY = -n.dirY;
      n.x = n.x < 0 ? 0 : n.x > W ? W : n.x;
      n.y = n.y < 0 ? 0 : n.y > H ? H : n.y;
    }
    if (leaked) return bank;

    // --- Real-vs-virtual test: REAL collision with prob Sigma_t(r)/majorant. ---
    const mat = materialAt(g, n.x, n.y);
    const St = Sigma_t(mat);
    if (rng() * maj >= St) continue; // virtual collision -> keep flying

    // --- Real collision: pick the reaction by probability. ---
    //   P_scatter = Sigma_s/Sigma_t, P_capture = Sigma_c/Sigma_t, P_fission = Sigma_f/Sigma_t
    const xi = rng() * St;
    if (xi < mat.Sigma_s) {
      // Scatter: resample an isotropic direction (2D: uniform angle), continue.
      const th = 2 * Math.PI * rng();
      n.dirX = Math.cos(th);
      n.dirY = Math.sin(th);
    } else if (xi < mat.Sigma_s + mat.Sigma_c) {
      // Capture: neutron killed.
      return bank;
    } else {
      // Fission: neutron killed; bank floor(nu + xi) neutrons for next gen.
      // E[floor(nu + U)] = nu for U ~ Uniform[0,1), so this is unbiased.
      const count = Math.floor(mat.nu + rng());
      for (let i = 0; i < count; i++) bank.push({ x: n.x, y: n.y });
      return bank;
    }
  }
}
