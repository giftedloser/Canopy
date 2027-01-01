/** Small settings kept on this PC. Storage can be off, which is never worth failing over. */
export function readPref(key: string, fallback = ""): string {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

export function writePref(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // Keep running with the value in memory.
  }
}

export const WATCHED_GROUP_KEY = "canopy.watched-group";
