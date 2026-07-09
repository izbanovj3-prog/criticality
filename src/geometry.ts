// 2D rectangular grid of materials with per-edge boundary conditions.
// Domain spans [0, width] x [0, height]; cells are stored row-major (iy*nx + ix).

import type { Material } from "./materials.js";
import { Sigma_t } from "./materials.js";

export type BoundaryType = "vacuum" | "reflective";

export interface Edges {
  left: BoundaryType;
  right: BoundaryType;
  top: BoundaryType;
  bottom: BoundaryType;
}

export interface Grid {
  nx: number;
  ny: number;
  dx: number; // cell width [cm]
  dy: number; // cell height [cm]
  cells: Int32Array; // material index per cell, length nx*ny (row-major)
  materials: Material[];
  edges: Edges;
}

export function width(g: Grid): number {
  return g.nx * g.dx;
}

export function height(g: Grid): number {
  return g.ny * g.dy;
}

// Clamp a cell index into [0, n-1] (guards against floating-point points that
// land exactly on the domain edge).
export function clampCell(i: number, n: number): number {
  return i < 0 ? 0 : i >= n ? n - 1 : i;
}

export function cellIndexAt(g: Grid, x: number, y: number): number {
  const ix = clampCell(Math.floor(x / g.dx), g.nx);
  const iy = clampCell(Math.floor(y / g.dy), g.ny);
  return iy * g.nx + ix;
}

export function materialAt(g: Grid, x: number, y: number): Material {
  return g.materials[g.cells[cellIndexAt(g, x, y)]];
}

// Sigma_majorant = max Sigma_t over all materials actually present in the grid.
// This is the constant on which delta-tracking samples free flights.
export function majorant(g: Grid): number {
  const present = new Set<number>();
  for (let i = 0; i < g.cells.length; i++) present.add(g.cells[i]);
  let m = 0;
  for (const idx of present) m = Math.max(m, Sigma_t(g.materials[idx]));
  return m;
}

// Convenience: build a uniform grid filled with a single material index.
export function uniformGrid(
  nx: number,
  ny: number,
  dx: number,
  dy: number,
  materials: Material[],
  fillIndex: number,
  edges: Edges,
): Grid {
  const cells = new Int32Array(nx * ny).fill(fillIndex);
  return { nx, ny, dx, dy, cells, materials, edges };
}

export const ALL_REFLECTIVE: Edges = {
  left: "reflective",
  right: "reflective",
  top: "reflective",
  bottom: "reflective",
};

export const ALL_VACUUM: Edges = {
  left: "vacuum",
  right: "vacuum",
  top: "vacuum",
  bottom: "vacuum",
};
