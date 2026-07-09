// One-energy-group material model. All cross-sections are MACROSCOPIC (cm^-1)
// and constant per material (continuous-energy / ENDF is out of scope for MVP).

export interface Material {
  name: string;
  Sigma_s: number; // macroscopic scatter cross-section [cm^-1]
  Sigma_c: number; // macroscopic capture cross-section [cm^-1]
  Sigma_f: number; // macroscopic fission cross-section [cm^-1]
  nu: number; // mean neutrons produced per fission
}

// Sigma_a = Sigma_c + Sigma_f    (absorption = capture + fission)
export function Sigma_a(m: Material): number {
  return m.Sigma_c + m.Sigma_f;
}

// Sigma_t = Sigma_s + Sigma_a    (total = scatter + absorption)
export function Sigma_t(m: Material): number {
  return m.Sigma_s + Sigma_a(m);
}

// k_inf = nu * Sigma_f / Sigma_a    (analytic infinite-medium multiplication factor)
export function kInf(m: Material): number {
  const sa = Sigma_a(m);
  return sa > 0 ? (m.nu * m.Sigma_f) / sa : Infinity;
}

// Vacuum / void: no interactions at all (Sigma_t = 0). Delta-tracking treats
// every point inside it as a virtual collision, so neutrons stream through.
export const VOID: Material = {
  name: "void",
  Sigma_s: 0,
  Sigma_c: 0,
  Sigma_f: 0,
  nu: 0,
};
