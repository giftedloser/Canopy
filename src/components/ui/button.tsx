import { forwardRef, type ButtonHTMLAttributes } from "react";
import type { LucideIcon } from "lucide-react";
import { RingWait } from "@/components/rings/marks";
import { Tip } from "@/components/ui/tip";
import { cn } from "@/lib/utils";

const looks = {
  primary: "bg-primary text-on-primary hover:bg-[color-mix(in_oklab,var(--primary)_86%,var(--page))]",
  outline: "text-ink shadow-[inset_0_0_0_1px_var(--line-strong)] hover:bg-sunken",
  ghost: "text-soft hover:bg-sunken hover:text-ink",
  danger: "bg-knot-soft text-knot-ink hover:shadow-[inset_0_0_0_1px_var(--knot)]",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  look?: keyof typeof looks;
  icon?: LucideIcon;
  busy?: boolean;
  small?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { look = "outline", icon: Icon, busy, small, className, children, disabled, type = "button", ...props },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      disabled={disabled}
      onClickCapture={busy ? (e) => e.stopPropagation() : undefined}
      className={cn(
        "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full font-semibold transition-[background-color,color,box-shadow,scale] duration-150 active:scale-[0.96] disabled:pointer-events-none disabled:opacity-45",
        small ? "h-8 px-3.5 text-sm" : "h-9 px-4 text-base",
        Icon && (small ? "pl-3" : "pl-3.5"),
        looks[look],
        className
      )}
      {...props}
    >
      {busy ? <RingWait size={16} /> : Icon && <Icon aria-hidden size={16} strokeWidth={2} />}
      {children}
    </button>
  );
});

export const IconButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string; busy?: boolean; keys?: string }
>(function IconButton({ icon: Icon, label, busy, keys, className, ...props }, ref) {
  return (
    <Tip label={label} keys={keys}>
      <button
        ref={ref}
        type="button"
        aria-label={label}
        className={cn(
          "relative inline-flex size-9 shrink-0 items-center justify-center rounded-full text-soft transition-[background-color,color,scale] duration-150 hover:bg-sunken hover:text-ink active:scale-[0.96] disabled:pointer-events-none disabled:opacity-45 data-[state=open]:bg-sunken data-[state=open]:text-ink",
          className
        )}
        {...props}
      >
        {busy ? <RingWait size={18} /> : <Icon aria-hidden size={17} strokeWidth={2} />}
      </button>
    </Tip>
  );
});
