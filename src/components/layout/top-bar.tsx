import { useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import * as Radix from "@radix-ui/react-dropdown-menu";
import { Check, Minus, RefreshCw, Search, Settings, Square, X } from "lucide-react";
import { CanopyMark, RingWait, Slice } from "@/components/rings/marks";
import { IconButton } from "@/components/ui/button";
import { Menu, menuItem } from "@/components/ui/menu";
import { useDashboardStats } from "@/hooks/use-ad-reports";
import { WOODS, type ThemeChoice } from "@/lib/theme";
import { cn } from "@/lib/utils";
import {
  closeAppWindow,
  getWindowMaximizedState,
  minimizeAppWindow,
  onWindowResized,
  startAppWindowDragging,
  supportsCustomWindowShell,
  toggleAppWindowMaximize,
} from "@/lib/window-shell";
import { useConnectionStore } from "@/stores/connection-dialog-store";
import { useCredentialStore } from "@/stores/credential-store";

export const PAGES = [
  { to: "/", label: "Home" },
  { to: "/users", label: "Users" },
  { to: "/computers", label: "Computers" },
  { to: "/groups", label: "Groups" },
  { to: "/directory", label: "Directory" },
  { to: "/reports", label: "Reports" },
];

function ThemeItems() {
  const { theme, setTheme } = useCredentialStore();
  return (
    <Radix.RadioGroup value={theme} onValueChange={(value) => setTheme(value as ThemeChoice)}>
      {WOODS.map((wood) => (
        <Radix.RadioItem key={wood.id} value={wood.id} onSelect={(e) => e.preventDefault()} className={cn(menuItem, "min-h-11")}>
          <Slice wood={wood.id} />
          <span className="flex-1">{wood.name}</span>
          <span className="text-sm text-soft">{wood.note}</span>
          <Check size={16} className={theme === wood.id ? "text-accent" : "invisible"} />
        </Radix.RadioItem>
      ))}
      <Radix.RadioItem value="system" onSelect={(e) => e.preventDefault()} className={cn(menuItem, "pl-13.5")}>
        <span className="flex-1">Match Windows</span>
        <Check size={16} className={theme === "system" ? "text-accent" : "invisible"} />
      </Radix.RadioItem>
    </Radix.RadioGroup>
  );
}

export function TopBar({ onSearch, onRefresh, refreshing }: { onSearch: () => void; onRefresh: () => void; refreshing: boolean }) {
  const { isConnected, connectionInfo, disconnect } = useCredentialStore();
  const { connecting, open } = useConnectionStore();
  const { pathname } = useLocation();
  const framed = supportsCustomWindowShell();
  const [maximized, setMaximized] = useState(false);
  const locked = useLockedCount();

  useEffect(() => {
    if (!framed) return;
    let live = true;
    let stop: (() => void) | undefined;
    const sync = () => getWindowMaximizedState().then((m) => void (live && setMaximized(m)), () => {});
    void sync();
    void onWindowResized(sync).then((off) => (live ? (stop = off) : off()));
    return () => {
      live = false;
      stop?.();
    };
  }, [framed]);

  return (
    <header
      // Above dialogs, so the window can always be moved and closed.
      className="pointer-events-auto relative z-50 flex h-14 shrink-0 items-center gap-1 border-b bg-page pl-5"
      onMouseDown={(event) => {
        if (!framed || event.button !== 0 || (event.target as HTMLElement).closest("button, a, [role=menu]")) return;
        void (event.detail === 2 ? toggleAppWindowMaximize() : startAppWindowDragging()).catch(() => {});
      }}
    >
      <NavLink to="/" aria-label="Canopy home" className="mr-5 flex items-center gap-2.5 rounded-sm max-[1080px]:mr-2">
        <CanopyMark size={27} />
        <span className="text-lg font-bold tracking-[-0.025em] max-[1080px]:hidden">Canopy</span>
      </NavLink>

      <nav aria-label="Main" className="flex h-full">
        {PAGES.map((page) => (
          <NavLink
            key={page.to}
            to={page.to}
            end={page.to === "/"}
            className={({ isActive }) =>
              cn(
                "relative flex items-center gap-1.5 px-3 font-medium max-[1000px]:px-2 transition-colors duration-150 focus-visible:-outline-offset-4",
                isActive ? "text-ink after:absolute after:inset-x-3 max-[1000px]:after:inset-x-2 after:-bottom-px after:h-0.5 after:bg-ink" : "text-soft hover:text-ink"
              )
            }
          >
            {page.label}
            {page.to === "/users" && locked > 0 && (
              <span aria-label={`${locked} locked out`} className="min-w-4.5 rounded-full bg-knot-soft px-1.5 text-center text-xs font-bold text-knot-ink">
                {locked}
              </span>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="min-w-2 flex-1 self-stretch" />

      <button
        type="button"
        onClick={onSearch}
        aria-label="Search everything, Ctrl K"
        className="mr-1 flex h-9 items-center gap-2.5 rounded-full bg-sunken pl-3.5 pr-3 text-soft transition-colors duration-150 hover:text-ink max-[1180px]:w-9 max-[1180px]:justify-center max-[1180px]:bg-transparent max-[1180px]:px-0 max-[1180px]:hover:bg-sunken"
      >
        <Search aria-hidden size={17} />
        <span className="min-w-24 text-left max-[1180px]:hidden">Search</span>
        <kbd className="font-sans text-xs max-[1180px]:hidden">Ctrl K</kbd>
      </button>
      {isConnected && pathname !== "/settings" && <IconButton icon={RefreshCw} label="Refresh this page" keys="F5" busy={refreshing} onClick={onRefresh} />}
      <NavLink to="/settings" tabIndex={-1}>
        <IconButton icon={Settings} label="Settings" className={cn(pathname === "/settings" && "bg-sunken text-ink")} />
      </NavLink>

      <Menu
        className="w-80"
        gap={16}
        trigger={
          <button
            type="button"
            className="ml-1 flex h-9 min-w-0 max-w-44 items-center gap-2 rounded-full px-3 font-medium transition-colors duration-150 hover:bg-sunken data-[state=open]:bg-sunken"
          >
            {connecting ? <RingWait size={15} /> : <span aria-hidden className={cn("size-2 shrink-0 rounded-full", isConnected ? "bg-accent" : "bg-knot")} />}
            <span className="truncate">{connecting ? "Connecting" : isConnected ? connectionInfo?.domainName : "Offline"}</span>
          </button>
        }
      >
        {connectionInfo && (
          <dl className="select-text grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-1 px-2.5 pb-3 pt-2">
            <dt className="text-soft">Signed in</dt>
            <dd className="[overflow-wrap:anywhere]">{connectionInfo.connectedAs}</dd>
            <dt className="text-soft">Server</dt>
            <dd className="[overflow-wrap:anywhere]">{connectionInfo.activeServer}</dd>
          </dl>
        )}
        <Radix.Item className={menuItem} disabled={connecting} onSelect={open}>
          {isConnected ? "Use another domain controller" : "Connect to your domain"}
        </Radix.Item>
        {isConnected && (
          <Radix.Item className={menuItem} onSelect={disconnect}>
            Disconnect
          </Radix.Item>
        )}
        <Radix.Separator className="-mx-1.5 my-1.5 h-px bg-line" />
        <ThemeItems />
      </Menu>

      {framed ? (
        <div className="ml-1 flex h-full">
          <WindowButton label="Minimize" onClick={minimizeAppWindow}>
            <Minus size={17} strokeWidth={1.5} />
          </WindowButton>
          <WindowButton label={maximized ? "Restore" : "Maximize"} onClick={toggleAppWindowMaximize}>
            <Square size={13} strokeWidth={1.7} />
          </WindowButton>
          <WindowButton label="Close" onClick={closeAppWindow} close>
            <X size={18} strokeWidth={1.5} />
          </WindowButton>
        </div>
      ) : (
        <div className="w-3" />
      )}
    </header>
  );
}

function WindowButton({ label, onClick, close, children }: { label: string; onClick: () => Promise<void>; close?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => void onClick().catch(() => {})}
      className={cn("flex w-11.5 items-center justify-center text-soft transition-colors duration-100 focus-visible:-outline-offset-4", close ? "hover:bg-[#c42b1c] hover:text-[#fff]" : "hover:bg-sunken hover:text-ink")}
    >
      {children}
    </button>
  );
}

function useLockedCount() {
  const connected = useCredentialStore((s) => s.isConnected);
  const { data } = useDashboardStats();
  return connected ? (data?.locked_users ?? 0) : 0;
}
