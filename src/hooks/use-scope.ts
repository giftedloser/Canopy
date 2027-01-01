import { useMemo } from "react";
import { useOuScopeStore } from "@/stores/ou-scope-store";

/** The folders Settings limits Canopy to, or undefined for the whole domain. */
export function useScope(): string[] | undefined {
  const active = useOuScopeStore((s) => s.scopeActive);
  const folders = useOuScopeStore((s) => s.enabledOus);
  return useMemo(
    () => (active && folders.size > 0 ? [...folders].sort((a, b) => a.localeCompare(b)) : undefined),
    [active, folders]
  );
}
