import { create } from "zustand";
import { isWithin } from "@/lib/dn";
import { writePref } from "@/lib/prefs";

interface OuScopeState {
  /** Set of OU distinguished names that are enabled (visible). Empty = all visible. */
  enabledOus: Set<string>;
  /** Whether scoping is active (user has configured restrictions). */
  scopeActive: boolean;

  setEnabledOus: (ous: Set<string>) => void;
  setScopeActive: (active: boolean) => void;
  isOuVisible: (dn: string) => boolean;
}

function loadFromStorage(): { enabledOus: Set<string>; scopeActive: boolean } {
  try {
    const raw = localStorage.getItem("ou-scope");
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        enabledOus: new Set(parsed.enabledOus ?? []),
        scopeActive: parsed.scopeActive ?? false,
      };
    }
  } catch {
    // ignore
  }
  return { enabledOus: new Set(), scopeActive: false };
}

function saveToStorage(enabledOus: Set<string>, scopeActive: boolean) {
  writePref("ou-scope", JSON.stringify({ enabledOus: [...enabledOus], scopeActive }));
}

const initial = loadFromStorage();

export const useOuScopeStore = create<OuScopeState>((set, get) => ({
  enabledOus: initial.enabledOus,
  scopeActive: initial.scopeActive,

  setEnabledOus: (ous) => {
    saveToStorage(ous, get().scopeActive);
    set({ enabledOus: ous });
  },

  setScopeActive: (active) => {
    saveToStorage(get().enabledOus, active);
    set({ scopeActive: active });
  },

  isOuVisible: (dn) => {
    const state = get();
    if (!state.scopeActive || state.enabledOus.size === 0) return true;
    return [...state.enabledOus].some((enabled) => isWithin(dn, enabled));
  },
}));
