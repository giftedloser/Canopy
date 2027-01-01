import { create } from "zustand";
import { normalizeConnectionPayload } from "@/lib/connection-response";
import { testConnection } from "@/lib/tauri-ad";
import { getStoredLastActiveServer, useCredentialStore } from "@/stores/credential-store";

interface ConnectionState {
  /** True while Canopy looks for the domain at startup. */
  connecting: boolean;
  dialogOpen: boolean;
  open: () => void;
  close: () => void;
  connect: (server?: string) => Promise<void>;
  connectAtStart: () => Promise<void>;
}

let started = false;

export const useConnectionStore = create<ConnectionState>((set, get) => ({
  connecting: true,
  dialogOpen: false,
  open: () => set({ dialogOpen: true }),
  close: () => set({ dialogOpen: false }),

  connect: async (server) => {
    const wanted = server?.trim();
    const info = normalizeConnectionPayload(await testConnection(wanted), wanted);
    const store = useCredentialStore.getState();
    store.connectIntegratedSuccess(info);
    store.setServerOverride(wanted ?? "");
  },

  // Tries the last domain controller, then any. Only asks if both fail.
  connectAtStart: async () => {
    if (started) return;
    started = true;
    try {
      const last = getStoredLastActiveServer();
      const info = last
        ? await testConnection(last).then(
            (raw) => normalizeConnectionPayload(raw, last),
            async () => normalizeConnectionPayload(await testConnection())
          )
        : normalizeConnectionPayload(await testConnection());
      useCredentialStore.getState().connectIntegratedSuccess(info);
    } catch {
      get().open();
    } finally {
      set({ connecting: false });
    }
  },
}));
