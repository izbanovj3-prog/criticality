// One-group, one-medium, ISOTROPIC-scattering bare criticality benchmarks from:
//   S. Sood, R. A. Forster, D. K. Parsons, "Analytical Benchmark Test Set for
//   Criticality Code Verification", LANL report LA-13511-MS (1999).
//   Section "A. One-Energy Group Isotropic Scattering".
//
// Cross sections: Table 5 (Pu-239), Table 12 (U-235).
// Analytic critical dimensions: Table 6 (Pu-239 a), Table 7 (Pu-239 b),
//   Table 13 (U-235 a). Slab r_c is the HALF-thickness (|x| < a); cylinder r_c
//   is the radius (x^2 + y^2 < R^2). These dimensions are EXACTLY critical
//   (k_eff = 1) by analytic transport theory (report refs 9, 26, 27, 28).
//
// nu values are OCR-corrected and confirmed against the report's stated k_inf:
//   Pu-239(a) nu=3.24 -> k_inf = nu*Sigma_f/Sigma_a = 2.612903
//   Pu-239(b) nu=2.84 -> k_inf = 2.290323
//   U-235(a)  nu=2.70 -> k_inf = 2.25
//
// Spheres (PUb-1-0-SP = 6.082547 cm, Ua-1-0-SP = 7.428998 cm) require true 3D
// spherical geometry and are deferred to Phase 6.

import type { Material } from "../materials.js";

// Table 5 — Sigma_s, Sigma_c, Sigma_f, Sigma_t are identical across the Pu cases.
export const PU239a: Material = { name: "Pu-239(a)", Sigma_s: 0.225216, Sigma_c: 0.019584, Sigma_f: 0.0816, nu: 3.24 }; // c=1.50
export const PU239b: Material = { name: "Pu-239(b)", Sigma_s: 0.225216, Sigma_c: 0.019584, Sigma_f: 0.0816, nu: 2.84 }; // c=1.40
// Table 12
export const U235a: Material = { name: "U-235(a)", Sigma_s: 0.248064, Sigma_c: 0.013056, Sigma_f: 0.06528, nu: 2.7 }; // c=1.30

export interface Benchmark {
  id: string; // LA-13511 problem identifier
  problem: number; // LA-13511 problem number
  material: Material;
  geometry: "slab" | "cylinder";
  rcCm: number; // analytic critical dimension [cm]
  rcMfp: number; // analytic critical dimension [mean free paths]
  kInf: number; // reported infinite-medium multiplication
  source: string; // table the value comes from
}

export const BENCHMARKS: Benchmark[] = [
  { id: "PUa-1-0-SL", problem: 2, material: PU239a, geometry: "slab", rcCm: 1.853722, rcMfp: 0.605055, kInf: 2.612903, source: "LA-13511 Table 6" },
  { id: "Pub-1-0-SL", problem: 6, material: PU239b, geometry: "slab", rcCm: 2.256751, rcMfp: 0.73660355, kInf: 2.290323, source: "LA-13511 Table 7" },
  { id: "Pub-1-0-CY", problem: 7, material: PU239b, geometry: "cylinder", rcCm: 4.27996, rcMfp: 1.396979, kInf: 2.290323, source: "LA-13511 Table 7" },
  { id: "Ua-1-0-SL", problem: 12, material: U235a, geometry: "slab", rcCm: 2.872934, rcMfp: 0.93772556, kInf: 2.25, source: "LA-13511 Table 13" },
  { id: "Ua-1-0-CY", problem: 13, material: U235a, geometry: "cylinder", rcCm: 5.284935, rcMfp: 1.72500292, kInf: 2.25, source: "LA-13511 Table 13" },
];
