import { readPref, writePref } from "@/lib/prefs";

/** The saved names are older than the wood names, so existing choices still work. */
export const WOODS = [
  { id: "light", name: "Birch", note: "Light" },
  { id: "dark", name: "Walnut", note: "Warm dark" },
  { id: "midnight", name: "Ebony", note: "True black" },
  { id: "forest", name: "Pine", note: "Deep green" },
] as const;

export type Wood = (typeof WOODS)[number]["id"];
export type ThemeChoice = Wood | "system";

/** What Canopy opens in until someone picks another. public/theme-init.js says the same. */
const DEFAULT_WOOD: Wood = "midnight";

export function readTheme(): ThemeChoice {
  const saved = readPref("theme", DEFAULT_WOOD);
  return saved === "system" || WOODS.some((wood) => wood.id === saved) ? (saved as ThemeChoice) : DEFAULT_WOOD;
}

const windowsIsDark = () => window.matchMedia("(prefers-color-scheme: dark)");

export function woodFor(choice: ThemeChoice): Wood {
  return choice === "system" ? (windowsIsDark().matches ? DEFAULT_WOOD : "light") : choice;
}

export function applyTheme(choice: ThemeChoice) {
  const root = document.documentElement;
  root.classList.remove(...WOODS.map((wood) => wood.id));
  root.classList.add(woodFor(choice));
  root.style.removeProperty("background-color");
}

export function saveTheme(choice: ThemeChoice) {
  writePref("theme", choice);
  applyTheme(choice);
}

export function followWindows() {
  const update = () => readTheme() === "system" && applyTheme("system");
  windowsIsDark().addEventListener("change", update);
}
