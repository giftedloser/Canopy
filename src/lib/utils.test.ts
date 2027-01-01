import { describe, expect, it } from "vitest";
import { generatePassword } from "./password";
import { asList, dateFromAd, daysLeft, normalizePagedResult, parseAdJson, relativeTime } from "./utils";

describe("reading what AD sends", () => {
  it("finds the JSON among other output", () => {
    expect(parseAdJson('WARNING: slow\r\n{"a":[1]}\r\n')).toEqual({ a: [1] });
    expect(() => parseAdJson("Access denied")).toThrow(/could not read/);
  });
  it("turns a lone object into a list", () => {
    expect(asList({ a: 1 })).toEqual([{ a: 1 }]);
    expect(asList(null)).toEqual([]);
    expect(normalizePagedResult({ items: { a: 1 }, total: 1 }).items).toHaveLength(1);
  });
  it("treats AD's empty dates as no date", () => {
    expect(dateFromAd(null)).toBeNull();
    expect(dateFromAd("nonsense")).toBeNull();
    expect(dateFromAd("/Date(1767600000000)/")?.getTime()).toBe(1767600000000);
  });
});

describe("times in words", () => {
  const ad = (date: Date) => `/Date(${date.getTime()})/`;
  const now = new Date(2026, 5, 15, 23, 0);
  it("counts calendar days", () => {
    expect(daysLeft(ad(new Date(2026, 5, 15, 23, 30)), now)).toBe("today");
    expect(daysLeft(ad(new Date(2026, 5, 16, 1, 0)), now)).toBe("tomorrow");
    expect(daysLeft(ad(new Date(2026, 5, 21, 1, 0)), now)).toBe("in 6 days");
  });
  it("says how long ago", () => {
    expect(relativeTime(ad(new Date(now.getTime() - 42 * 60_000)), now.getTime())).toBe("42 minutes ago");
  });
});

describe("made passwords", () => {
  it("always has every kind of character and none that sound alike", () => {
    for (let i = 0; i < 200; i++) {
      const made = generatePassword();
      expect(made).toMatch(/^([A-Z][a-z][2-9][a-z]-){3}[A-Z][a-z][2-9][a-z]$/);
      expect(made).not.toMatch(/[lIO01]/);
    }
  });
});
