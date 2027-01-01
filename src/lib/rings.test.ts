import { describe, expect, it } from "vitest";
import { layoutBands, placeKnots, ringPath, type Trunk } from "./rings";

const trunk: Trunk = { cx: 100, cy: 100, radius: 90, seed: 2, wobble: 0.05 };

describe("the directory trunk", () => {
  it("fits every folder inside the trunk, without overlap", () => {
    const bands = layoutBands([{ key: "a", count: 900 }, { key: "b", count: 20 }, { key: "c", count: 1 }], 90);
    expect(bands).toHaveLength(3);
    const sorted = [...bands].sort((a, b) => a.inner - b.inner);
    sorted.forEach((band, i) => {
      expect(band.outer).toBeGreaterThan(band.inner);
      if (i) expect(band.inner).toBeGreaterThanOrEqual(sorted[i - 1].outer);
    });
    expect(sorted[2].outer).toBeLessThanOrEqual(90.001);
  });
  it("keeps each knot inside its own folder's band", () => {
    const knots = placeKnots([{ key: "x", inner: 40, outer: 70 }, { key: "y", inner: 40, outer: 70 }], 6);
    for (const knot of knots.values()) {
      expect(knot.r).toBeGreaterThanOrEqual(40);
      expect(knot.r).toBeLessThanOrEqual(70);
    }
    expect(knots.get("x")!.angle).not.toBe(knots.get("y")!.angle);
  });
  it("draws clean closed rings, bent or not", () => {
    for (const knots of [[], [{ r: 50, angle: 1, size: 6 }]]) {
      const path = ringPath(trunk, 51, knots);
      expect(path).not.toMatch(/NaN|Infinity/);
      expect(path.trim()).toMatch(/Z$/i);
    }
    expect(ringPath(trunk, 51, [{ r: 50, angle: 1, size: 6 }])).not.toBe(ringPath(trunk, 51));
  });
});
