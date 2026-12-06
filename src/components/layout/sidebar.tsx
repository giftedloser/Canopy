import { useState } from "react";
import { NavLink } from "react-router-dom";
import { cn } from "@/lib/utils";
import { useCredentialStore } from "@/stores/credential-store";
import canopyMark from "@/assets/canopy-mark.png";
import {
  LayoutDashboard,
  Users,
  Monitor,
  ShieldCheck,
  FileBarChart,
  FolderTree,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  type LucideIcon,
} from "lucide-react";

const navItems = [
  { to: "/",          icon: LayoutDashboard, label: "Dashboard",  end: true },
  { to: "/users",     icon: Users,           label: "Users" },
  { to: "/computers", icon: Monitor,         label: "Computers" },
  { to: "/groups",    icon: ShieldCheck,     label: "Groups" },
  { to: "/directory", icon: FolderTree,      label: "Directory" },
  { to: "/reports",   icon: FileBarChart,    label: "Reports" },
];

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  onTitleBarMouseDown?: (event: React.MouseEvent<HTMLDivElement>) => void;
}

interface SidebarLinkProps {
  to: string;
  end?: boolean;
  icon: LucideIcon;
  label: string;
  collapsed: boolean;
  showTooltip: boolean;
  onHoverChange: (hovered: boolean) => void;
}

function SidebarLink({ to, end, icon: Icon, label, collapsed, showTooltip, onHoverChange }: SidebarLinkProps) {
  return (
    <NavLink
      to={to}
      end={end}
      onMouseEnter={() => onHoverChange(true)}
      onMouseLeave={() => onHoverChange(false)}
      onFocus={() => onHoverChange(true)}
      onBlur={() => onHoverChange(false)}
      aria-label={collapsed ? label : undefined}
      className={({ isActive }) =>
        cn(
          "group relative flex items-center gap-2.5 h-8 rounded-md px-2 text-sm font-medium transition-colors duration-150 focus-visible:outline-offset-0",
          isActive
            ? "text-sidebar-active bg-primary/10"
            : "text-sidebar-muted hover:text-sidebar-foreground hover:bg-sidebar-hover"
        )
      }
    >
      {({ isActive }) => (
        <>
          {isActive && (
            <span className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-4 bg-primary rounded-r-full" />
          )}
          <Icon
            className={cn(
              "w-4 h-4 shrink-0 transition-colors duration-150",
              isActive ? "text-sidebar-active" : "text-sidebar-muted group-hover:text-sidebar-foreground"
            )}
          />
          <span
            className={cn(
              "whitespace-nowrap transition-opacity duration-200",
              collapsed ? "opacity-0 w-0 overflow-hidden" : "opacity-100"
            )}
          >
            {label}
          </span>
          {collapsed && showTooltip && (
            <span
              role="tooltip"
              className="absolute left-full ml-2.5 z-50 px-2 py-1 rounded-md bg-popover border border-border text-xs font-medium text-popover-foreground whitespace-nowrap shadow-md pointer-events-none"
            >
              {label}
            </span>
          )}
        </>
      )}
    </NavLink>
  );
}

export function Sidebar({ collapsed, onToggle, onTitleBarMouseDown }: SidebarProps) {
  const [hovered, setHovered] = useState<string | null>(null);
  const connectionInfo = useCredentialStore((s) => s.connectionInfo);
  const isConnected    = useCredentialStore((s) => s.isConnected);

  const hoverHandler = (key: string) => (on: boolean) =>
    setHovered((current) => (on ? key : current === key ? null : current));

  return (
    <aside
      className={cn(
        "relative flex flex-col h-full bg-sidebar border-r border-sidebar-border transition-[width] duration-300 ease-[cubic-bezier(0.25,0.1,0.25,1)] overflow-hidden",
        collapsed ? "w-[52px]" : "w-[216px]"
      )}
    >
      {/* Dither texture, after the loserlabs.dev halftone art */}
      <div aria-hidden className="pointer-events-none absolute inset-0 sidebar-dither" />

      {/* Wordmark: the Canopy tree plus "Canopy" in Geist SemiBold */}
      <div
        className={cn(
          "relative flex items-center h-[52px] shrink-0 border-b border-sidebar-border",
          collapsed ? "justify-center px-0" : "px-4"
        )}
        onMouseDown={onTitleBarMouseDown}
      >
        <div className="flex items-center gap-2 min-w-0 select-none">
          <img
            src={canopyMark}
            alt={collapsed ? "Canopy" : ""}
            width={22}
            height={21}
            draggable={false}
            className="canopy-mark h-[21px] w-auto"
          />
          {!collapsed && (
            <span className="sidebar-wordmark text-sidebar-foreground whitespace-nowrap">Canopy</span>
          )}
        </div>
      </div>

      {/* Nav */}
      <nav aria-label="Main" className="relative flex-1 flex flex-col gap-0.5 px-2 py-3 overflow-hidden">
        {!collapsed && <span className="label px-2 mb-1.5 block">Navigate</span>}

        {navItems.map((item) => (
          <SidebarLink
            key={item.to}
            to={item.to}
            end={item.end}
            icon={item.icon}
            label={item.label}
            collapsed={collapsed}
            showTooltip={hovered === item.to}
            onHoverChange={hoverHandler(item.to)}
          />
        ))}
      </nav>

      {/* Domain info */}
      {!collapsed && isConnected && connectionInfo && (
        <div className="relative px-4 py-2.5 shrink-0">
          <p className="label mb-1">Connected to</p>
          <p className="text-xs font-medium text-sidebar-foreground font-mono truncate">
            {connectionInfo.domainName}
          </p>
          <p className="text-2xs text-sidebar-muted font-mono truncate">
            {connectionInfo.connectedAs}
          </p>
        </div>
      )}

      {/* Settings + Collapse */}
      <div className="relative px-2 pb-3 shrink-0 space-y-0.5">
        <SidebarLink
          to="/settings"
          icon={Settings}
          label="Settings"
          collapsed={collapsed}
          showTooltip={hovered === "/settings"}
          onHoverChange={hoverHandler("/settings")}
        />
        <button
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="flex items-center justify-center w-full h-8 rounded-md text-sidebar-muted hover:text-sidebar-foreground hover:bg-sidebar-hover transition-colors focus-visible:outline-offset-0"
        >
          {collapsed ? (
            <PanelLeftOpen className="w-4 h-4" />
          ) : (
            <PanelLeftClose className="w-4 h-4" />
          )}
        </button>
      </div>
    </aside>
  );
}
