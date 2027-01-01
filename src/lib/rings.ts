/**
 * Tree rings. Every ring in Canopy (the home screen, account marks, the icon and
 * the GitHub art) comes from here, so they all look cut from the same tree.
 */
export interface Trunk {
  cx: number;
  cy: number;
  /** Outer radius. */
  radius: number;
  seed: number;
  /** How far from round the outside is. 0 is a circle. */
  wobble?: number;
}

/** A knot pushes the rings apart. In Canopy a knot is a locked account. */
export interface Knot {
  r: number;
  angle: number;
  /** Half the height of the gap it opens, in pixels. */
  size: number;
}

const TAU = Math.PI * 2;

/** How far along the grain a knot reaches, compared with its size. */
const ALONG = 1.25;
/** How far across the rings it reaches. Above 1, so rings never cross. */
const ACROSS = 2.5;

function turn(angle: number): number {
  return angle - TAU * Math.round(angle / TAU);
}

function bend(r: number, angle: number, knots: readonly Knot[]): number {
  let shift = 0;
  for (const knot of knots) {
    if (knot.size <= 0) continue;
    const across = r - knot.r;
    const along = knot.r * turn(angle - knot.angle);
    const width = knot.size * ALONG;
    shift +=
      (across < 0 ? -1 : 1) *
      knot.size *
      Math.exp(-(along * along) / (2 * width * width)) *
      Math.exp(-Math.abs(across) / (knot.size * ACROSS));
  }
  return r + shift;
}

function pointAt(trunk: Trunk, radius: number, angle: number, knots: readonly Knot[]): [number, number] {
  const t = radius / trunk.radius;
  const r = knots.length ? bend(radius, angle, knots) : radius;
  const s = trunk.seed;
  // The shape eases from round at the middle to uneven at the bark and only
  // turns slowly on the way out, so one ring never crosses the next.
  const uneven =
    Math.sin(angle * 2 + s + t * 0.5) * 0.52 +
    Math.sin(angle * 3 + s * 2.3 + t * 0.35) * 0.3 +
    Math.sin(angle * 5 + s * 3.1) * 0.13;
  const reach = r * (1 + (trunk.wobble ?? 0.055) * uneven * (0.2 + 0.8 * t));
  // The middle of a real tree sits off centre.
  const shift = (1 - t) * trunk.radius * 0.07;
  return [
    trunk.cx + Math.cos(s * 1.3) * shift + reach * Math.cos(angle),
    trunk.cy + Math.sin(s * 1.3) * shift + reach * Math.sin(angle),
  ];
}

export function ringPoint(trunk: Trunk, r: number, angle: number) {
  const [x, y] = pointAt(trunk, r, angle, []);
  return { x, y };
}

const f = (n: number) => n.toFixed(1);

/** A smooth curve along one ring, with extra points where a knot bends it. */
function curve(trunk: Trunk, r: number, angles: number[], knots: readonly Knot[], closed: boolean): string {
  const at = angles.map((a) => pointAt(trunk, r, a, knots));
  const n = angles.length;
  const slope = (i: number): [number, number] => {
    const before = closed ? (i - 1 + n) % n : Math.max(i - 1, 0);
    const after = closed ? (i + 1) % n : Math.min(i + 1, n - 1);
    if (before === i || after === i) {
      const span = angles[after] - angles[before];
      return [(at[after][0] - at[before][0]) / span, (at[after][1] - at[before][1]) / span];
    }
    // The points are closer together near a knot, so weigh each side by its length.
    const h0 = (angles[i] - angles[before] + TAU) % TAU;
    const h1 = (angles[after] - angles[i] + TAU) % TAU;
    const along = (axis: 0 | 1) =>
      (((at[i][axis] - at[before][axis]) / h0) * h1 + ((at[after][axis] - at[i][axis]) / h1) * h0) / (h0 + h1);
    return [along(0), along(1)];
  };
  let d = `M${f(at[0][0])} ${f(at[0][1])}`;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const j = (i + 1) % n;
    let step = angles[j] - angles[i];
    if (step <= 0) step += TAU;
    const [a, b] = [slope(i), slope(j)];
    d += `C${f(at[i][0] + (a[0] * step) / 3)} ${f(at[i][1] + (a[1] * step) / 3)} ${f(at[j][0] - (b[0] * step) / 3)} ${f(at[j][1] - (b[1] * step) / 3)} ${f(at[j][0])} ${f(at[j][1])}`;
  }
  return closed ? `${d}Z` : d;
}

export function nearKnots(r: number, knots: readonly Knot[]): Knot[] {
  return knots.filter((k) => k.size > 0.2 && Math.abs(r - k.r) < k.size * ACROSS * 4.5);
}

export function ringPath(trunk: Trunk, r: number, knots: readonly Knot[] = []): string {
  const near = nearKnots(r, knots);
  const angles = Array.from({ length: 24 }, (_, i) => (i / 24) * TAU);
  for (const knot of near) {
    const step = (knot.size * ALONG * 0.42) / Math.max(knot.r, 8);
    for (let k = -8; k <= 8; k++) angles.push((((knot.angle + k * step) % TAU) + TAU) % TAU);
  }
  angles.sort((a, b) => a - b);
  return curve(trunk, r, angles.filter((a, i) => i === 0 || a - angles[i - 1] > 0.004), near, true);
}

/** Part of a ring, for setting a name along it. */
export function arcPath(trunk: Trunk, r: number, from: number, to: number): string {
  const steps = 12;
  return curve(trunk, r, Array.from({ length: steps + 1 }, (_, i) => from + ((to - from) * i) / steps), [], false);
}

/** Steady number from 0 to 1 from text, so a person always sits at the same spot. */
export function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

export interface Band {
  key: string;
  inner: number;
  outer: number;
  /** Radii of the fine rings inside the band. */
  lines: number[];
}

/**
 * Splits the trunk into bands whose widths follow `counts`. The smallest band is
 * kept wide enough to point at.
 */
export function layoutBands(
  entries: Array<{ key: string; count: number }>,
  radius: number,
  options: { core?: number; gap?: number; min?: number } = {}
): Band[] {
  if (entries.length === 0) return [];
  const core = options.core ?? radius * 0.09;
  const gap = options.gap ?? 5;
  const room = radius - core;
  const min = Math.min(options.min ?? 12, room / entries.length);
  const total = entries.reduce((sum, e) => sum + Math.max(e.count, 0), 0) || 1;
  const spare = room - min * entries.length;

  let edge = core;
  return entries.map((entry) => {
    const inner = edge;
    const outer = inner + min + (spare * Math.max(entry.count, 0)) / total;
    edge = outer;
    const steps = Math.max(1, Math.round((outer - inner) / gap));
    // Good years are wide and dry years are narrow.
    const weights = Array.from({ length: steps }, (_, i) => 0.62 + hash(`${entry.key}:${i}`) * 0.76);
    const sum = weights.reduce((a, b) => a + b, 0);
    let at = inner;
    const lines = weights.slice(0, -1).map((w) => (at += (w / sum) * (outer - inner)));
    return { key: entry.key, inner, outer, lines };
  });
}

/** Places knots in their band, apart from each other. */
export function placeKnots(
  wanted: Array<{ key: string; inner: number; outer: number }>,
  size: number
): Map<string, Knot> {
  const placed = new Map<string, Knot>();
  for (const item of wanted) {
    const spread = item.outer - item.inner;
    const r = Math.max(size * 2, item.inner + spread * (0.35 + hash(`${item.key}r`) * 0.3));
    let angle = hash(item.key) * TAU;
    for (let tries = 0; tries < 40; tries++) {
      const clear = [...placed.values()].every(
        (k) => Math.hypot(k.r * Math.cos(k.angle) - r * Math.cos(angle), k.r * Math.sin(k.angle) - r * Math.sin(angle)) > size * 6
      );
      // The top of each band carries its name.
      const upper = ((angle % TAU) + TAU) % TAU;
      if (clear && !(upper > TAU * 0.56 && upper < TAU * 0.94)) break;
      angle += 0.47;
    }
    placed.set(item.key, { r, angle, size });
  }
  return placed;
}
