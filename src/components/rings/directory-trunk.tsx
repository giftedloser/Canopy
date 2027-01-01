import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { dnName, ownPath, parentDn } from "@/lib/dn";
import { arcPath, layoutBands, nearKnots, placeKnots, ringPath, ringPoint, type Band, type Knot, type Trunk } from "@/lib/rings";
import type { FolderCount, LockedAccount } from "@/lib/types";
import { userName } from "@/lib/types";
import { cn, plural } from "@/lib/utils";

const MOST_BANDS = 8;
const MOST_KNOTS = 14;
const OTHER = "other";
const SEED = 2.2;

interface Folder {
  key: string;
  name: string;
  path: string;
  count: number;
  locked: number;
}

/** The biggest folders, smallest at the heart, with everything else as the core. */
function pickFolders(folders: FolderCount[], locked: LockedAccount[]): Folder[] {
  const sorted = [...folders].sort((a, b) => b.users - a.users);
  const shown = sorted.length > MOST_BANDS + 1 ? sorted.slice(0, MOST_BANDS) : sorted;
  const rest = sorted.slice(shown.length);
  const names = new Map<string, number>();
  for (const f of shown) names.set(dnName(f.dn), (names.get(dnName(f.dn)) ?? 0) + 1);
  const lockedIn = (dn: string) => locked.filter((u) => parentDn(u.DistinguishedName)?.toLowerCase() === dn.toLowerCase()).length;

  const bands = shown.map((f) => {
    const name = dnName(f.dn);
    const above = dnName(parentDn(f.dn));
    return {
      key: f.dn,
      name: (names.get(name) ?? 0) > 1 && above ? `${name}, ${above}` : name,
      path: ownPath(f.dn),
      count: f.users,
      locked: lockedIn(f.dn),
    };
  });
  if (rest.length) {
    bands.push({
      key: OTHER,
      name: `${rest.length} smaller folders`,
      path: `${rest.length} smaller folders`,
      count: rest.reduce((sum, f) => sum + f.users, 0),
      locked: locked.length - bands.reduce((sum, b) => sum + b.locked, 0),
    });
  }
  return bands.reverse();
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Eases each knot open when an account locks and closed when it is unlocked. */
function useKnotStrength(keys: string[]): Map<string, number> {
  const [strength, setStrength] = useState(() => new Map(keys.map((key) => [key, 1])));
  const latest = useRef(strength);
  const signature = keys.join("\n");

  useEffect(() => {
    const wanted = new Set(signature ? signature.split("\n") : []);
    const from = new Map(latest.current);
    for (const key of wanted) if (!from.has(key)) from.set(key, 0);
    const changing = [...from].some(([key, value]) => value !== (wanted.has(key) ? 1 : 0));
    if (!changing) return;

    const show = (next: Map<string, number>) => {
      latest.current = next;
      setStrength(next);
    };
    const length = reducedMotion() ? 0 : 900;
    const started = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const t = length ? Math.min(1, Math.max(0, (now - started) / length)) : 1;
      const eased = 1 - Math.pow(1 - t, 4);
      const next = new Map<string, number>();
      for (const [key, value] of from) {
        const goal = wanted.has(key) ? 1 : 0;
        const at = t === 1 ? goal : value + (goal - value) * eased;
        if (at > 0.001 || goal) next.set(key, at);
      }
      show(next);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [signature]);

  return strength;
}

/** The tree grows once each time Canopy starts, not on every visit. */
let hasGrown = false;

const Ring = memo(function Ring({ d, width, shade, delay }: { d: string; width: number; shade: number; delay: number | null }) {
  return (
    <path
      d={d}
      fill="none"
      strokeWidth={width}
      stroke={`color-mix(in oklab, var(--ring-in), var(--ring-out) ${shade}%)`}
      className={delay === null ? undefined : "ring-grow"}
      style={delay === null ? undefined : { animationDelay: `${delay}ms` }}
    />
  );
});

export function DirectoryTrunk({
  folders,
  locked,
  active,
  onActive,
  onOpenFolder,
  onOpenUser,
  className,
}: {
  folders: FolderCount[];
  locked: LockedAccount[];
  /** Account name to point out. */
  active: string | null;
  onActive: (sam: string | null) => void;
  onOpenFolder: (dn: string) => void;
  onOpenUser: (sam: string) => void;
  className?: string;
}) {
  const id = useId();
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(0);
  const [hovered, setHovered] = useState<string | null>(null);
  const [growing] = useState(() => !hasGrown);

  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => setSize(Math.round(Math.min(el.clientWidth, 680)));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    hasGrown = true;
  }, []);

  const entries = useMemo(() => pickFolders(folders, locked), [folders, locked]);
  const trunk = useMemo<Trunk>(() => ({ cx: size / 2, cy: size / 2, radius: size * 0.468, seed: SEED }), [size]);
  const layoutKey = entries.map((e) => `${e.key}=${e.count}`).join("|");
  const bands = useMemo(
    () => layoutBands(entries, trunk.radius, { core: trunk.radius * 0.075, gap: Math.max(3.4, size / 125), min: trunk.radius * 0.052 }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layoutKey, trunk, size]
  );

  const people = useMemo(() => locked.slice(0, MOST_KNOTS), [locked]);
  const strength = useKnotStrength(people.map((u) => u.SamAccountName));

  // Everyone who has been locked since this page opened keeps their place, so
  // unlocking one person never moves the others.
  const roster = useRef(new Map<string, LockedAccount>());
  for (const user of people) roster.current.set(user.SamAccountName, user);
  const rosterKey = [...roster.current.keys()].join("|");
  const knotSize = (size / 560) * (people.length > 8 ? 9 : 12);
  const places = useMemo(() => {
    const bandOf = (user: LockedAccount): Band | undefined => {
      const dn = parentDn(user.DistinguishedName)?.toLowerCase();
      return bands.find((b) => b.key.toLowerCase() === dn) ?? bands.find((b) => b.key === OTHER) ?? bands[bands.length - 1];
    };
    return placeKnots(
      [...roster.current.values()].flatMap((user) => {
        const band = bandOf(user);
        return band ? [{ key: user.SamAccountName, inner: band.inner, outer: band.outer }] : [];
      }),
      knotSize
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bands, rosterKey, knotSize]);

  const knots: Array<Knot & { key: string; amount: number }> = [];
  for (const [key, amount] of strength) {
    const place = places.get(key);
    if (place) knots.push({ ...place, key, amount, size: place.size * amount });
  }

  const rings = useMemo(
    () =>
      bands.flatMap((band) => [
        ...band.lines.map((r) => ({ r, edge: false, band: band.key })),
        { r: band.outer, edge: true, band: band.key },
      ]),
    [bands]
  );
  const straight = useMemo(() => rings.map((ring) => ringPath(trunk, ring.r)), [rings, trunk]);
  const pathOf = (index: number) => {
    const near = nearKnots(rings[index].r, knots);
    return near.length ? ringPath(trunk, rings[index].r, near) : straight[index];
  };

  const current = entries.find((e) => e.key === hovered);
  const pointed = active ? knots.find((k) => k.key === active) : undefined;
  const pointedUser = active ? roster.current.get(active) : undefined;
  const spot = pointed && ringPoint(trunk, pointed.r, pointed.angle);
  const fine = Math.max(1, size / 560);

  return (
    <figure className={className}>
      <div ref={frame} className="relative mx-auto aspect-square w-full max-w-[680px]">
        {size > 0 && (
          <svg width={size} height={size} role="group" aria-label="People by folder, drawn as tree rings" className="absolute inset-0 m-auto overflow-visible">
            <circle cx={ringPoint(trunk, 0, 0).x} cy={ringPoint(trunk, 0, 0).y} r={trunk.radius * 0.024} fill="var(--ring-in)" />
            {bands.map((band, i) => {
              const inner = i === 0 ? "" : ringPath(trunk, band.inner);
              const folder = entries[i];
              const open = folder.key !== OTHER;
              return (
                <path
                  key={band.key}
                  d={ringPath(trunk, band.outer) + inner}
                  fillRule="evenodd"
                  fill="var(--ring-out)"
                  fillOpacity={hovered === band.key ? 0.16 : 0}
                  className="outline-none transition-[fill-opacity] duration-150 focus-visible:[stroke-width:3px] focus-visible:[stroke:var(--accent)]"
                  role={open ? "link" : undefined}
                  tabIndex={open ? 0 : undefined}
                  aria-label={`${folder.path}, ${plural(folder.count, "person", "people")}${folder.locked ? `, ${folder.locked} locked out` : ""}`}
                  onPointerEnter={() => setHovered(band.key)}
                  onPointerLeave={() => setHovered(null)}
                  onFocus={() => setHovered(band.key)}
                  onBlur={() => setHovered(null)}
                  onClick={open ? () => onOpenFolder(folder.key) : undefined}
                  onKeyDown={open ? (e) => e.key === "Enter" && onOpenFolder(folder.key) : undefined}
                />
              );
            })}
            <g className="pointer-events-none">
              {rings.map((ring, i) => (
                <Ring
                  key={i}
                  d={pathOf(i)}
                  width={(i === rings.length - 1 ? 3.4 : ring.edge ? 2.1 : 1.05) * fine}
                  shade={Math.round((ring.r / trunk.radius) * 100)}
                  delay={growing ? Math.round((ring.r / trunk.radius) * 620) : null}
                />
              ))}
              {bands.map((band, i) => {
                const width = band.outer - band.inner;
                const middle = (band.inner + band.outer) / 2;
                const name = entries[i].name;
                // Names turn a little further round on each band, like a spiral.
                const from = -2.5 + ((bands.length - 1 - i) % 5) * 0.2;
                if (width < 17 || (name.length * 7.4) / middle > 2.1) return null;
                return (
                  <g key={band.key} className={growing ? "fade" : undefined} style={growing ? { animationDelay: "620ms", animationFillMode: "backwards" } : undefined}>
                    <path id={`${id}${i}`} d={arcPath(trunk, middle - 4.5, from, from + 2.5)} fill="none" />
                    {/* Drawn twice: the first copy clears the rings behind the letters. */}
                    <text fontSize={14} fontWeight={600} fill="none" stroke="var(--page)" strokeWidth={8} strokeLinejoin="round">
                      <textPath href={`#${id}${i}`}>{name}</textPath>
                    </text>
                    <text
                      fontSize={14}
                      fontWeight={600}
                      fill="var(--ink)"
                      opacity={hovered && hovered !== band.key ? 0.45 : 1}
                      className="transition-opacity duration-150"
                    >
                      <textPath href={`#${id}${i}`}>{name}</textPath>
                    </text>
                  </g>
                );
              })}
            </g>
            {knots.map((knot) => {
              const at = ringPoint(trunk, knot.r, knot.angle);
              const on = knot.key === active;
              return (
                <g
                  key={knot.key}
                  transform={`translate(${at.x} ${at.y})`}
                  className={growing ? "fade" : undefined}
                  style={growing ? { animationDelay: "560ms", animationFillMode: "backwards" } : undefined}
                  onPointerEnter={() => onActive(knot.key)}
                  onPointerLeave={() => onActive(null)}
                  onClick={() => onOpenUser(knot.key)}
                >
                  <circle r={Math.max(16, knot.size * 1.5)} fill="transparent" />
                  <circle r={knot.size * (on ? 1.05 : 0.86)} fill="var(--page)" stroke="var(--knot)" strokeWidth={1.5} className="transition-[r] duration-150" />
                  <circle r={knot.size * (on ? 0.66 : 0.5)} fill="var(--knot)" className="transition-[r] duration-150" />
                </g>
              );
            })}
          </svg>
        )}
        {spot && pointedUser && (
          <div
            className="rise pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-primary px-3 py-1.5 font-semibold text-on-primary"
            style={{ left: `clamp(70px, ${spot.x + (frame.current!.clientWidth - size) / 2}px, calc(100% - 70px))`, top: spot.y - knotSize * 1.5 }}
          >
            {userName(pointedUser)}
          </div>
        )}
      </div>
      <figcaption className={cn("mx-auto mt-3 min-h-11 max-w-[46ch] text-center text-sm text-soft")} aria-live="off">
        {current ? (
          <>
            <span className="font-semibold text-ink">{current.path}</span>
            <br />
            {plural(current.count, "person", "people")}
            {current.locked > 0 && <span className="text-knot-ink">, {current.locked} locked out</span>}
          </>
        ) : (
          <>
            Each band is a folder, and wider means more people.
            <br />
            {locked.length > 0 ? "A knot is a locked account." : "No knots, so nobody is locked out."}
          </>
        )}
      </figcaption>
    </figure>
  );
}
