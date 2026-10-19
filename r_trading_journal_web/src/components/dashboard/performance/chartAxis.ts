// Y-axis domain + ticks for the performance chart — a faithful port of the
// design spec's `pcAxis` (performance-chart.jsx). Operates on plain numbers:
// the axis is pure presentation, downstream of the Recharts `.toNumber()`
// boundary.
//
// Properties the algorithm guarantees:
//   - 0 (the x-axis) is ALWAYS inside the domain and ALWAYS a tick.
//   - Tick step is a "nice" 1 / 2 / 2.5 / 5 × 10^k so labels are round
//     percentages.
//   - Top is rounded up to a full step with ~10% headroom; bottom is rounded
//     DOWN to a HALF step so a low that only just dips past a tick does not
//     open a whole empty band (e.g. −5.2% low → −7.5% floor, not −10%).

export interface YAxisSpec {
  domain: [number, number];
  ticks: number[];
}

export function computeYAxis(values: readonly number[]): YAxisSpec {
  let lo = 0;
  let hi = 0;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }

  // Floor so a flat chart still has a visible band around 0.
  const span = Math.max(hi - lo, 0.02);
  const targetTicks = 6;
  const rawStep = span / targetTicks;
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const niceStep =
    (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) *
    mag;

  const top = Math.ceil((hi + niceStep * 0.1) / niceStep) * niceStep;
  const half = niceStep / 2;
  const bot = lo < 0 ? Math.floor((lo - niceStep * 0.1) / half) * half : 0;

  // Ticks anchored on 0 so 0 is ALWAYS a tick.
  const ticks: number[] = [];
  for (let v = 0; v <= top + 1e-9; v += niceStep) ticks.push(+v.toFixed(10));
  for (let v = -niceStep; v >= bot - 1e-9; v -= niceStep) {
    ticks.unshift(+v.toFixed(10));
  }

  return { domain: [bot, top], ticks };
}
