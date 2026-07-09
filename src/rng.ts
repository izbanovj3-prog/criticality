// Deterministic, seedable RNG so every run is reproducible and the validation
// suite is stable. mulberry32 is a fast 32-bit generator returning [0, 1).

export type RNG = () => number;

// mulberry32 — public-domain 32-bit PRNG (Tommy Ettinger).
export function mulberry32(seed: number): RNG {
  let a = seed >>> 0; // coerce to uint32
  return function (): number {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296; // divide by 2^32 -> [0, 1)
  };
}
