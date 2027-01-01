import { forwardRef, useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { Check, ChevronDown, Eye, EyeOff, Search, X } from "lucide-react";
import { Tip } from "@/components/ui/tip";
import { useTypingDelay } from "@/hooks/use-directory-pulse";
import { cn } from "@/lib/utils";

/** Stops browsers and password managers from filling in AD names. */
export const plainInput = {
  autoComplete: "off",
  autoCorrect: "off",
  autoCapitalize: "none",
  spellCheck: false,
  "data-lpignore": "true",
  "data-1p-ignore": "true",
  "data-form-type": "other",
} as const;

export const box =
  "w-full min-w-0 rounded-md bg-surface text-ink shadow-[inset_0_0_0_1px_var(--line-strong)] transition-shadow duration-150 hover:shadow-[inset_0_0_0_1px_var(--soft)] focus:shadow-[inset_0_0_0_2px_var(--accent)] focus:outline-none aria-[invalid=true]:shadow-[inset_0_0_0_2px_var(--knot)]";

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: ReactNode;
  error?: string;
  mono?: boolean;
  end?: ReactNode;
}

export const TextField = forwardRef<HTMLInputElement, FieldProps>(function TextField(
  { label, hint, error, mono, end, className, ...props },
  ref
) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">
        {label}
        {!props.required && props.required !== undefined && <span className="font-normal text-soft"> (optional)</span>}
      </label>
      <div className="relative">
        <input
          ref={ref}
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={note ? `${id}-note` : undefined}
          {...plainInput}
          {...props}
          className={cn(box, "h-10 px-3", mono && "font-mono text-sm", end && "pr-11")}
        />
        {end && <div className="absolute inset-y-0 right-1 flex items-center">{end}</div>}
      </div>
      {note && (
        <p id={`${id}-note`} className={cn("mt-1.5 text-sm", error ? "text-knot-ink" : "text-soft")}>
          {note}
        </p>
      )}
    </div>
  );
});

export const PasswordField = forwardRef<HTMLInputElement, FieldProps & { startShown?: boolean }>(function PasswordField(
  { startShown = false, ...props },
  ref
) {
  const [shown, setShown] = useState(startShown);
  const label = shown ? "Hide password" : "Show password";
  return (
    <TextField
      ref={ref}
      {...props}
      type={shown ? "text" : "password"}
      autoComplete="new-password"
      mono={shown}
      end={
        <Tip label={label}>
          <button
            type="button"
            aria-label={label}
            aria-pressed={shown}
            onClick={() => setShown(!shown)}
            className="flex size-9 items-center justify-center rounded-full text-soft hover:text-ink"
          >
            {shown ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </Tip>
      }
    />
  );
});

/** A search box that waits for a pause in typing. `/` jumps to it from anywhere on the page. */
export function SearchField({
  value,
  onChange,
  placeholder,
  label,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(value);
  const sent = useRef(value);
  const delay = useTypingDelay(300);

  useEffect(() => {
    if (value !== sent.current) {
      sent.current = value;
      setText(value);
    }
  }, [value]);

  useEffect(() => {
    if (text === sent.current) return;
    const timer = setTimeout(() => {
      sent.current = text;
      onChange(text);
    }, delay);
    return () => clearTimeout(timer);
  }, [text, onChange, delay]);

  useEffect(() => {
    const jump = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.key !== "/" || event.ctrlKey || event.altKey || target.closest("input, textarea, [role=dialog]")) return;
      event.preventDefault();
      ref.current?.select();
    };
    window.addEventListener("keydown", jump);
    return () => window.removeEventListener("keydown", jump);
  }, []);

  const now = (next: string) => {
    sent.current = next;
    setText(next);
    onChange(next);
  };

  return (
    <div className={cn("relative", className)}>
      <Search aria-hidden size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-soft" />
      <input
        ref={ref}
        value={text}
        aria-label={label}
        placeholder={placeholder}
        {...plainInput}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") now(text);
          if (e.key === "Escape" && text) {
            e.stopPropagation();
            now("");
          }
        }}
        className="h-10 w-full rounded-full bg-sunken pl-10.5 pr-10 text-ink transition-shadow duration-150 hover:shadow-[inset_0_0_0_1px_var(--line-strong)] focus:shadow-[inset_0_0_0_2px_var(--accent)] focus:outline-none"
      />
      {text && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            now("");
            ref.current?.focus();
          }}
          className="absolute right-1 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-soft hover:text-ink"
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
}

export function Checkbox({
  checked,
  partial,
  onChange,
  children,
  disabled,
  label,
}: {
  checked: boolean;
  partial?: boolean;
  onChange: (checked: boolean) => void;
  children?: ReactNode;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <label className={cn("flex items-start gap-2.5", disabled && "opacity-60")}>
      <span className="relative mt-px flex size-5 shrink-0">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-label={label}
          ref={(el) => {
            if (el) el.indeterminate = !!partial && !checked;
          }}
          onChange={(e) => onChange(e.target.checked)}
          className="peer size-5 appearance-none rounded-[5px] bg-surface shadow-[inset_0_0_0_1.5px_var(--line-strong)] checked:bg-primary checked:shadow-none"
        />
        <Check
          aria-hidden
          size={14}
          strokeWidth={3}
          className="pointer-events-none absolute inset-0 m-auto text-on-primary opacity-0 peer-checked:opacity-100"
        />
        {partial && !checked && <span className="pointer-events-none absolute inset-0 m-auto h-0.5 w-2.5 rounded bg-ink" />}
      </span>
      {children && <span>{children}</span>}
    </label>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full transition-colors duration-150 disabled:opacity-45",
        checked ? "bg-accent" : "bg-line-strong"
      )}
    >
      <span
        className={cn(
          "absolute left-1 top-1 size-4 rounded-full bg-page transition-transform duration-150 ease-out",
          checked && "translate-x-5"
        )}
      />
    </button>
  );
}

export function Choices<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("flex items-center gap-1", className)}>
      {options.map((option, index) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={(e) => {
              const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
              if (!step) return;
              e.preventDefault();
              const next = (index + step + options.length) % options.length;
              onChange(options[next].value);
              (e.currentTarget.parentElement?.children[next] as HTMLElement)?.focus();
            }}
            className={cn(
              "h-9 rounded-full px-3.5 font-medium transition-colors duration-150",
              on ? "bg-primary text-on-primary" : "text-soft hover:bg-sunken hover:text-ink"
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">
        {label}
      </label>
      <div className="relative">
        <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)} className={cn(box, "h-10 appearance-none px-3 pr-9")}>
          {options.map((o) => (
            <option key={o.value} value={o.value} className="bg-surface text-ink">
              {o.label}
            </option>
          ))}
        </select>
        <ChevronDown aria-hidden size={16} className="pointer-events-none absolute right-3 top-3 text-soft" />
      </div>
    </div>
  );
}
