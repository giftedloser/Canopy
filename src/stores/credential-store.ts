import { create } from "zustand";
import { readTheme, saveTheme, type ThemeChoice } from "@/lib/theme";
import { queryClient } from "@/lib/query-client";
import { hydrateConnectionScopedQueries } from "@/lib/query-persistence";

export const LAST_ACTIVE_SERVER_KEY = "fuzzy-directory.last-active-server";

export function getStoredLastActiveServer(): string {
  try {
    return localStorage.getItem(LAST_ACTIVE_SERVER_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

function storeLastActiveServer(server: string) {
  try {
    const trimmed = server.trim();
    if (!trimmed) return;
    localStorage.setItem(LAST_ACTIVE_SERVER_KEY, trimmed);
  } catch {
    // Ignore storage errors and keep running.
  }
}

export interface ConnectionInfo {
  domainName: string;
  forest: string;
  infrastructureMaster: string;
  connectedAs: string;
  resolvedServer: string;
  serverOverride: string;
  activeServer: string;
}

interface CredentialState {
  isConnected: boolean;
  connectionInfo: ConnectionInfo | null;
  theme: ThemeChoice;

  connectIntegratedSuccess: (info: {
    domainName: string;
    forest: string;
    infrastructureMaster: string;
    connectedAs: string;
    resolvedServer: string;
  }) => void;
  setServerOverride: (serverOverride: string) => void;
  disconnect: () => void;
  setTheme: (theme: ThemeChoice) => void;
}

export const useCredentialStore = create<CredentialState>((set) => ({
  isConnected: false,
  connectionInfo: null,
  theme: readTheme(),

  connectIntegratedSuccess: (info) =>
    set(() => {
      const resolvedServer = info.resolvedServer.trim();
      if (!resolvedServer) {
        return {
          isConnected: false,
          connectionInfo: null,
        };
      }

      const connectionInfo = {
        ...info,
        resolvedServer,
        serverOverride: "",
        activeServer: resolvedServer,
      };

      queryClient.clear();
      storeLastActiveServer(connectionInfo.activeServer);
      hydrateConnectionScopedQueries(queryClient, connectionInfo);

      return {
        isConnected: true,
        connectionInfo,
      };
    }),

  setServerOverride: (serverOverride) =>
    set((state) => {
      if (!state.connectionInfo) return state;
      const nextOverride = serverOverride.trim();
      const nextActiveServer = nextOverride || state.connectionInfo.resolvedServer;
      const serverChanged =
        nextActiveServer.toLowerCase() !== state.connectionInfo.activeServer.toLowerCase();
      const connectionInfo = {
        ...state.connectionInfo,
        serverOverride: nextOverride,
        activeServer: nextActiveServer,
      };

      if (serverChanged) {
        queryClient.clear();
      }
      storeLastActiveServer(connectionInfo.activeServer);
      hydrateConnectionScopedQueries(queryClient, connectionInfo);

      return {
        connectionInfo,
      };
    }),

  disconnect: () => {
    queryClient.clear();
    set({
      isConnected: false,
      connectionInfo: null,
    });
  },

  setTheme: (theme) => {
    saveTheme(theme);
    set({ theme });
  },
}));
