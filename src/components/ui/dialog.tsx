import type { FormEvent, ReactNode } from "react";
import * as RadixDialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { Button, IconButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function Dialog({
  open = true,
  onClose,
  title,
  description,
  children,
  submitLabel,
  onSubmit,
  busy,
  disabled,
  danger,
  wide,
  error,
  top,
}: {
  open?: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  submitLabel: string;
  onSubmit: () => void;
  busy?: boolean;
  disabled?: boolean;
  danger?: boolean;
  wide?: boolean;
  error?: string | null;
  /** The sign-in prompt opens over whichever dialog asked for it. */
  top?: boolean;
}) {
  return (
    <RadixDialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className={cn("fade fixed inset-0 bg-[#000]/45", top ? "z-40" : "z-30")} />
        <RadixDialog.Content
          {...(description ? {} : { "aria-describedby": undefined })}
          // A click outside should not throw away a half-filled form.
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          className={cn(
            "rise fixed inset-x-4 top-[max(72px,12vh)] mx-auto flex max-h-[min(720px,calc(100vh-96px))] flex-col rounded-xl bg-surface shadow-lift focus:outline-none",
            wide ? "max-w-[620px]" : "max-w-[460px]",
            top ? "z-40" : "z-30"
          )}
        >
          <form
            className="flex min-h-0 flex-col"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              e.stopPropagation();
              if (!busy && !disabled) onSubmit();
            }}
          >
            <header className="flex items-start gap-4 px-7 pt-6">
              <div className="min-w-0 flex-1 pt-0.5">
                <RadixDialog.Title className="text-xl">{title}</RadixDialog.Title>
                {description && (
                  <RadixDialog.Description className="mt-1.5 text-soft">{description}</RadixDialog.Description>
                )}
              </div>
              <RadixDialog.Close asChild>
                <IconButton icon={X} label="Close" className="-mr-2.5 -mt-1" />
              </RadixDialog.Close>
            </header>
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-7 py-5">{children}</div>
            <footer className={cn("flex items-center justify-end gap-2.5 px-7", wide ? "border-t py-4" : "pb-6 pt-1")}>
              {error && (
                <p role="alert" className="mr-auto min-w-0 text-sm text-knot-ink">
                  {error}
                </p>
              )}
              <Button look="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" look={danger ? "danger" : "primary"} busy={busy} disabled={disabled}>
                {submitLabel}
              </Button>
            </footer>
          </form>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
