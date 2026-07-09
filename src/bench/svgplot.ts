// Minimal dependency-free SVG plotting for the verification report.
// Two figures: the 1/sqrt(N) convergence (log-log) and the Shannon-entropy
// source convergence (linear). Theme matches the app: graphite / cherenkov / amber.

import type { ConvergenceStudy, EntropyStudy } from "./studies.js";

const BG = "#0e1116";
const GRID = "#243140";
const TEXT = "#c9d4e0";
const MUTED = "#6b7c8f";
const CHERENKOV = "#3fd0ff";
const AMBER = "#ffb300";

const W = 680;
const H = 420;
const ML = 70;
const MR = 26;
const MT = 40;
const MB = 52;
const PW = W - ML - MR;
const PH = H - MT - MB;

function header(title: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="ui-monospace, Menlo, Consolas, monospace">` +
    `<rect width="${W}" height="${H}" fill="${BG}"/>` +
    `<text x="${ML}" y="24" fill="${TEXT}" font-size="14" font-weight="600">${title}</text>`
  );
}

function frame(): string {
  return `<rect x="${ML}" y="${MT}" width="${PW}" height="${PH}" fill="none" stroke="${GRID}"/>`;
}

// ---- 1/sqrt(N) convergence (log10 N vs log10 stderr) ----
export function renderConvergenceSVG(s: ConvergenceStudy): string {
  const xs = s.points.map((p) => Math.log10(p.N));
  const ys = s.points.map((p) => Math.log10(p.stdErr));
  const xmin = Math.min(...xs) - 0.08;
  const xmax = Math.max(...xs) + 0.08;
  const ymin = Math.min(...ys) - 0.1;
  const ymax = Math.max(...ys) + 0.1;
  const px = (x: number) => ML + ((x - xmin) / (xmax - xmin)) * PW;
  const py = (y: number) => MT + (1 - (y - ymin) / (ymax - ymin)) * PH;

  let svg = header("k_eff standard error vs N  —  Monte-Carlo 1/√N convergence");
  svg += frame();

  // x ticks at the sampled N values
  for (const p of s.points) {
    const x = px(Math.log10(p.N));
    svg += `<line x1="${x.toFixed(1)}" y1="${MT}" x2="${x.toFixed(1)}" y2="${MT + PH}" stroke="${GRID}" stroke-opacity="0.4"/>`;
    svg += `<text x="${x.toFixed(1)}" y="${MT + PH + 16}" fill="${MUTED}" font-size="9" text-anchor="middle">${p.N}</text>`;
  }
  svg += `<text x="${ML + PW / 2}" y="${H - 8}" fill="${MUTED}" font-size="11" text-anchor="middle">neutrons per generation, N (log scale)</text>`;

  // y ticks at decade-ish pcm values
  for (const pcm of [50, 100, 200, 500]) {
    const y = py(Math.log10(pcm / 1e5));
    if (y < MT || y > MT + PH) continue;
    svg += `<line x1="${ML}" y1="${y.toFixed(1)}" x2="${ML + PW}" y2="${y.toFixed(1)}" stroke="${GRID}" stroke-opacity="0.4"/>`;
    svg += `<text x="${ML - 8}" y="${(y + 3).toFixed(1)}" fill="${MUTED}" font-size="9" text-anchor="end">${pcm} pcm</text>`;
  }
  svg += `<text x="18" y="${MT + PH / 2}" fill="${MUTED}" font-size="11" text-anchor="middle" transform="rotate(-90 18 ${MT + PH / 2})">std error of k_eff (log)</text>`;

  // fitted line
  const y0 = s.intercept + s.slope * xmin;
  const y1 = s.intercept + s.slope * xmax;
  svg += `<line x1="${px(xmin).toFixed(1)}" y1="${py(y0).toFixed(1)}" x2="${px(xmax).toFixed(1)}" y2="${py(y1).toFixed(1)}" stroke="${AMBER}" stroke-width="1.5"/>`;

  // data points
  for (let i = 0; i < s.points.length; i++) {
    svg += `<circle cx="${px(xs[i]).toFixed(1)}" cy="${py(ys[i]).toFixed(1)}" r="3.5" fill="${CHERENKOV}"/>`;
  }

  // slope annotation
  svg += `<text x="${ML + PW - 10}" y="${MT + 22}" fill="${AMBER}" font-size="12" text-anchor="end">fit slope = ${s.slope.toFixed(3)}  (ideal −0.5),  R² = ${s.r2.toFixed(4)}</text>`;
  svg += "</svg>";
  return svg;
}

// ---- Shannon entropy source convergence (linear) ----
export function renderEntropySVG(s: EntropyStudy): string {
  const G = s.entropy.length;
  const ymax = Math.max(s.hMax, ...s.entropy) * 1.04;
  const px = (g: number) => ML + (g / (G - 1)) * PW;
  const py = (h: number) => MT + (1 - h / ymax) * PH;

  let svg = header(`Shannon entropy of the fission source  —  ${s.caseId} material, ${s.dimMfp.toFixed(1)}-mfp slab`);
  svg += frame();

  // x ticks
  const xstep = G > 80 ? 20 : 10;
  for (let g = 0; g < G; g += xstep) {
    const x = px(g);
    svg += `<line x1="${x.toFixed(1)}" y1="${MT}" x2="${x.toFixed(1)}" y2="${MT + PH}" stroke="${GRID}" stroke-opacity="0.35"/>`;
    svg += `<text x="${x.toFixed(1)}" y="${MT + PH + 16}" fill="${MUTED}" font-size="9" text-anchor="middle">${g}</text>`;
  }
  svg += `<text x="${ML + PW / 2}" y="${H - 8}" fill="${MUTED}" font-size="11" text-anchor="middle">generation</text>`;

  // y ticks (bits)
  for (let h = 0; h <= ymax; h += 1) {
    const y = py(h);
    svg += `<line x1="${ML}" y1="${y.toFixed(1)}" x2="${ML + PW}" y2="${y.toFixed(1)}" stroke="${GRID}" stroke-opacity="0.35"/>`;
    svg += `<text x="${ML - 8}" y="${(y + 3).toFixed(1)}" fill="${MUTED}" font-size="9" text-anchor="end">${h}</text>`;
  }
  svg += `<text x="18" y="${MT + PH / 2}" fill="${MUTED}" font-size="11" text-anchor="middle" transform="rotate(-90 18 ${MT + PH / 2})">entropy H (bits)</text>`;

  // H_max line
  svg += `<line x1="${ML}" y1="${py(s.hMax).toFixed(1)}" x2="${ML + PW}" y2="${py(s.hMax).toFixed(1)}" stroke="${MUTED}" stroke-width="1" stroke-dasharray="3 3"/>`;
  svg += `<text x="${ML + PW - 6}" y="${(py(s.hMax) - 5).toFixed(1)}" fill="${MUTED}" font-size="10" text-anchor="end">H_max = log₂(bins) = ${s.hMax.toFixed(2)}</text>`;

  // settle-gen marker
  const xs = px(s.settleGen);
  svg += `<line x1="${xs.toFixed(1)}" y1="${MT}" x2="${xs.toFixed(1)}" y2="${MT + PH}" stroke="${CHERENKOV}" stroke-width="1" stroke-dasharray="4 3"/>`;
  svg += `<text x="${(xs + 6).toFixed(1)}" y="${MT + 16}" fill="${CHERENKOV}" font-size="10">converged by gen ${s.settleGen}</text>`;

  // entropy curve
  let d = "";
  for (let g = 0; g < G; g++) d += `${g === 0 ? "M" : "L"}${px(g).toFixed(1)} ${py(s.entropy[g]).toFixed(1)} `;
  svg += `<path d="${d.trim()}" fill="none" stroke="${AMBER}" stroke-width="1.6"/>`;

  svg += "</svg>";
  return svg;
}
