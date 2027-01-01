import type { ReactNode } from "react";
import * as Radix from "@radix-ui/react-dropdown-menu";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface Action {
  label: string;
  icon: LucideIcon;
  run: () => void;
  danger?: boolean;
  disabled?: boolean;
}

export const menuBox = "rise z-30 min-w-56 rounded-lg bg-surface p-1.5 shadow-lift focus:outline-none";
export const menuItem =
  "flex min-h-9 items-center gap-3 rounded-sm px-2.5 py-1.5 outline-none data-[highlighted]:bg-sunken data-[disabled]:opacity-45";

export function ActionItems({ actions }: { actions: Action[] }) {
  return actions.map((action) => (
    <Radix.Item
      key={action.label}
      disabled={action.disabled}
      onSelect={action.run}
      className={cn(menuItem, action.danger && "text-knot-ink")}
    >
      <action.icon aria-hidden size={17} className={action.danger ? "" : "text-soft"} />
      {action.label}
    </Radix.Item>
  ));
}

export function Menu({
  trigger,
  children,
  align = "end",
  className,
  gap = 6,
}: {
  trigger: ReactNode;
  children: ReactNode;
  align?: "start" | "end";
  className?: string;
  gap?: number;
}) {
  return (
    <Radix.Root modal={false}>
      <Radix.Trigger asChild>{trigger}</Radix.Trigger>
      <Radix.Portal>
        <Radix.Content align={align} sideOffset={gap} collisionPadding={10} className={cn(menuBox, className)}>
          {children}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}

/** A right-click menu. It opens at the pointer, or at the row when the keyboard asked. */
export function PointMenu({
  at,
  title,
  actions,
  onClose,
}: {
  at: { x: number; y: number };
  title: string;
  actions: Action[];
  onClose: () => void;
}) {
  return (
    <Radix.Root open modal={false} onOpenChange={(open) => !open && onClose()}>
      <Radix.Trigger asChild>
        <span aria-hidden tabIndex={-1} className="pointer-events-none fixed size-0" style={{ left: at.x, top: at.y }} />
      </Radix.Trigger>
      <Radix.Portal>
        <Radix.Content
          align="start"
          sideOffset={2}
          collisionPadding={10}
          onCloseAutoFocus={(e) => e.preventDefault()}
          className={menuBox}
        >
          <Radix.Label className="truncate px-2.5 pb-1.5 pt-1 text-sm text-soft">{title}</Radix.Label>
          <ActionItems actions={actions} />
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}
