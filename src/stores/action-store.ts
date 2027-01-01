import { create } from "zustand";

export type ActionDialog =
  | { kind: "reset-password"; sam: string; name: string }
  | { kind: "move"; type: "user" | "computer"; id: string; name: string; dn?: string }
  | { kind: "add-to-group"; sam: string; name: string }
  | { kind: "add-member"; group: string; name: string }
  | { kind: "create-user"; ou?: string }
  | { kind: "create-group"; ou?: string };

interface ActionState {
  dialog: ActionDialog | null;
  /** Accounts with a change running, so their buttons can show it. */
  busy: ReadonlySet<string>;
  open: (dialog: ActionDialog) => void;
  close: () => void;
  setBusy: (key: string, busy: boolean) => void;
}

export const useActionStore = create<ActionState>((set) => ({
  dialog: null,
  busy: new Set(),
  open: (dialog) => set({ dialog }),
  close: () => set({ dialog: null }),
  setBusy: (key, busy) =>
    set((state) => {
      const next = new Set(state.busy);
      if (busy) next.add(key);
      else next.delete(key);
      return { busy: next };
    }),
}));

export const openAction = (dialog: ActionDialog) => useActionStore.getState().open(dialog);
export const useBusy = (key: string) => useActionStore((s) => s.busy.has(key.toLowerCase()));
