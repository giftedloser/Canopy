import { useMemo } from "react";
import { cn, dateFromAd } from "@/lib/utils";
import { hash, ringPath, ringPoint, type Knot, type Trunk } from "@/lib/rings";

const SHADE = (t: number) => `color-mix(in oklab, var(--ring-in), var(--ring-out) ${Math.round(t * 100)}%)`;

// The same drawing as the app icon at 32 pixels: fewer, bolder rings.
const MARK: Trunk = { cx: 512, cy: 512, radius: 456, seed: 2.2, wobble: 0.07 };
const MARK_RINGS = [140, 262].map((r) => ({ r, d: ringPath(MARK, r) }));
const MARK_BARK = ringPath(MARK, 419);
const MARK_DOT = ringPoint(MARK, 268, 0.72);

/** The Canopy mark: a cut trunk with one knot, in the colours of the current wood. */
export function CanopyMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="40 40 944 944" aria-hidden className="shrink-0">
      <path d={MARK_BARK} fill="none" stroke="var(--ring-out)" strokeWidth={78} />
      {MARK_RINGS.map(({ r, d }) => (
        <path key={r} d={d} fill="none" stroke={SHADE(0.35 + (0.65 * r) / MARK.radius)} strokeWidth={62} />
      ))}
      <circle cx={MARK_DOT.x} cy={MARK_DOT.y} r={112} fill="var(--knot)" stroke="var(--page)" strokeWidth={64} paintOrder="stroke" />
    </svg>
  );
}

const SLICE = [44, 30, 16].map((r) => ringPath({ cx: 50, cy: 50, radius: 46, seed: 2.2, wobble: 0.06 }, r));
const BIG_SLICE = Array.from({ length: 15 }, (_, i) => ringPath({ cx: 50, cy: 50, radius: 46, seed: 2.2, wobble: 0.06 }, 46 * ((i + 1) / 15 - (hash(`s${i}`) * 0.03))));

/** A thin cut of one wood, drawn in that wood's own colours. */
export function Slice({ wood, fine }: { wood: string; fine?: boolean }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden className={cn(wood, "rounded-full bg-page", fine ? "w-full" : "size-8")}>
      {(fine ? BIG_SLICE : SLICE).map((d, i, all) => (
        <path key={d} d={d} fill="none" stroke={fine ? SHADE((i + 1) / all.length) : "var(--ring-out)"} strokeWidth={fine ? (i === all.length - 1 ? 2 : 0.9) : 6} />
      ))}
    </svg>
  );
}

/** Loading: rings breathing outward. */
export function RingWait({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
      {[2.5, 6, 9.5].map((r, i) => (
        <circle
          key={r}
          cx={12}
          cy={12}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          className="ring-wait"
          style={{ animationDelay: `${i * 180}ms` }}
        />
      ))}
    </svg>
  );
}

const YEAR = 365.25 * 86_400_000;

/**
 * An account drawn as its own trunk: one bold ring for each year since it was made,
 * with a knot while it is locked. The shape comes from the name, so the same
 * account always looks the same.
 */
export function AgeRings({
  id,
  created,
  locked,
  off,
  size = 84,
}: {
  id: string;
  created?: unknown;
  locked?: boolean;
  off?: boolean;
  size?: number;
}) {
  const date = dateFromAd(created);
  const years = date ? Math.max(0, Math.floor((Date.now() - date.getTime()) / YEAR)) : null;
  const { paths, knot } = useMemo(() => {
    const trunk: Trunk = { cx: 50, cy: 50, radius: 45, seed: 1 + hash(id) * 5, wobble: 0.07 };
    const grown = Math.min(Math.max(years ?? 1, 1), 12);
    // Fine rings fill the years in, so a young account still looks like wood.
    const fine = Math.max(1, Math.round(13 / grown));
    const rings = grown * fine;
    const angle = hash(`${id}k`) * Math.PI * 2;
    const at: Knot = { r: 27, angle, size: 6.5 };
    const paths = Array.from({ length: rings }, (_, i) => {
      const last = i === rings - 1;
      const loose = last ? 0 : (hash(`${id}${i}`) - 0.5) * (0.6 / rings);
      const r = 45 * (0.1 + 0.9 * ((i + 1) / rings) + loose);
      return { d: ringPath(trunk, r, locked ? [at] : []), year: (i + 1) % fine === 0, last, t: (i + 1) / rings };
    });
    return { paths, knot: at };
  }, [id, years, locked]);
  // The same lines look heavy when the drawing is big.
  const weight = size > 120 ? 0.5 : 1;
  const text =
    years === null ? undefined : years < 1 ? "Created in the last year" : `One bold ring for each year: ${years === 1 ? "1 year" : `${years} years`} old`;

  return (
    <svg width={size} height={size} viewBox="0 0 100 100" role={text ? "img" : undefined} aria-hidden={text ? undefined : true} aria-label={text} className="shrink-0">
      {text && <title>{text}</title>}
      <circle cx={50} cy={50} r={2.6} fill={off ? "var(--line-strong)" : SHADE(0.2)} />
      {paths.map((ring, i) => (
        <path
          key={i}
          d={ring.d}
          fill="none"
          stroke={off ? "var(--line-strong)" : SHADE(ring.t)}
          strokeWidth={(ring.last ? 3 : ring.year ? 2 : 0.75) * weight}
          strokeDasharray={off && ring.last ? weight < 1 ? "4 3.5" : "7 6" : undefined}
        />
      ))}
      {locked && (
        <circle
          cx={50 + Math.cos(knot.angle) * knot.r}
          cy={50 + Math.sin(knot.angle) * knot.r}
          r={5}
          fill="var(--knot)"
        />
      )}
    </svg>
  );
}
