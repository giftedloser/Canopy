import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/index.css", "utf8");

function tokens(theme: string): Record<string, string> {
  const block = css.slice(css.indexOf(`.${theme} {`)).split("}")[0];
  return Object.fromEntries([...block.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
}
function light(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a: string, b: string) => {
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// WCAG AA: 4.5 for words, 3 for marks and focus rings.
describe.each(["light", "dark", "midnight", "forest"])("%s theme", (theme) => {
  const t = tokens(theme);
  const grounds = ["page", "surface", "sunken"];
  it.each([...grounds.flatMap((g) => ["ink", "soft", "accent", "warn"].map((c) => [c, g])), ["knot-ink", "page"], ["knot-ink", "surface"], ["knot-ink", "knot-soft"], ["ink", "knot-soft"], ["on-primary", "primary"]])(
    "%s reads on %s",
    (text, ground) => expect(ratio(t[text], t[ground])).toBeGreaterThanOrEqual(4.5)
  );
  it.each(grounds.flatMap((g) => ["knot", "ring-out"].map((c) => [c, g])))("%s shows on %s", (mark, ground) => expect(ratio(t[mark], t[ground])).toBeGreaterThanOrEqual(3));
});
