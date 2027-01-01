import type { ReactElement } from "react";
import * as Tooltip from "@radix-ui/react-tooltip";

export function Tip({ label, keys, children }: { label: string; keys?: string; children: ReactElement }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          sideOffset={6}
          collisionPadding={8}
          className="fade z-50 flex max-w-72 items-center gap-2 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-on-primary"
        >
          {label}
          {keys && <span className="opacity-65">{keys}</span>}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
