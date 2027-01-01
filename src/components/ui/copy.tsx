import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { Tip } from "@/components/ui/tip";
import { cn } from "@/lib/utils";

export function CopyButton({ value, label, className }: { value: string; label: string; className?: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 1400);
    return () => clearTimeout(timer);
  }, [done]);
  return (
    <Tip label={done ? "Copied" : label}>
      <button
        type="button"
        aria-label={label}
        onClick={(e) => {
          e.stopPropagation();
          navigator.clipboard.writeText(value).then(
            () => setDone(true),
            () => toast.error("Windows did not let Canopy copy that")
          );
        }}
        className={cn(
          "inline-flex size-7 shrink-0 items-center justify-center rounded-full text-soft transition-colors duration-150 hover:bg-sunken hover:text-ink",
          className
        )}
      >
        {done ? <Check size={14} className="text-accent" /> : <Copy size={14} />}
      </button>
    </Tip>
  );
}
