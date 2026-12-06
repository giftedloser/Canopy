import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { useElevationStore } from "@/stores/elevation-store";
import { AlertCircle, Lock, ShieldAlert, User, X } from "lucide-react";

export function ElevationDialog() {
  const { open, reason, initialDomain, initialUsername, submitElevation, cancelElevation } =
    useElevationStore();
  const [domain, setDomain] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) {
      setDomain("");
      setUsername("");
      setPassword("");
      setError("");
      return;
    }

    setDomain(initialDomain);
    setUsername(initialUsername); // pre-fill admin account; password always blank
    setPassword("");
    setError("");
  }, [open, initialDomain, initialUsername]);

  if (!open) return null;

  const handleSubmit = () => {
    const dom = domain.trim();
    const usr = username.trim();
    if (!dom || !usr || !password) {
      setError("Domain, username, and password are required.");
      return;
    }

    submitElevation({ domain: dom, username: usr, password });
    setPassword("");
  };

  const handleCancel = () => {
    setPassword("");
    cancelElevation();
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center">
      <div
        className="absolute inset-0 bg-black/50 sheet-overlay"
        onClick={handleCancel}
      />
      <div className="relative w-full max-w-[420px] mx-4 animate-scale-in">
        <div className="bg-card border border-border rounded-lg shadow-lg overflow-hidden">
          <div className="relative px-6 pt-6 pb-5">
            <button
              type="button"
              onClick={handleCancel}
              aria-label="Close"
              className="absolute right-3 top-3 p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-warning/10 mb-3">
              <ShieldAlert aria-hidden className="w-4 h-4 text-warning" />
            </div>
            <h2 className="text-lg font-semibold tracking-tight">Elevation required</h2>
            <p className="text-sm text-muted-foreground mt-1">
              Enter admin credentials to continue.
            </p>
            {reason && (
              <p className="text-2xs text-muted-foreground mt-3 font-mono bg-secondary border border-border px-2 py-1 rounded-md">{reason}</p>
            )}
          </div>

          <div className="px-6 pb-6 space-y-3">
            <InputField
              icon={User}
              label="Domain"
              placeholder="contoso.com"
              value={domain}
              onChange={setDomain}
              autoComplete="off"
              name="elevation-domain"
              mono
            />
            <InputField
              icon={User}
              label="Admin Username"
              placeholder="administrator"
              value={username}
              onChange={setUsername}
              autoComplete="off"
              name="elevation-username"
            />
            <InputField
              icon={Lock}
              label="Password"
              placeholder="Password"
              type="password"
              value={password}
              onChange={setPassword}
              autoComplete="new-password"
              name="elevation-password"
              onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
            />

            {error && (
              <div role="alert" className="flex items-start gap-2 px-3 py-2.5 rounded-md bg-destructive/[0.06] border border-destructive/30">
                <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
                <p className="text-xs text-foreground">{error}</p>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={handleCancel}
                className="h-8 px-3 rounded-md border border-input bg-card text-sm font-medium text-foreground hover:bg-secondary transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSubmit}
                className="h-8 px-3 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 active:bg-primary/80 transition-colors"
              >
                Continue
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function InputField({
  icon: Icon,
  label,
  placeholder,
  value,
  onChange,
  type = "text",
  mono = false,
  autoComplete,
  name,
  onKeyDown,
}: {
  icon: any;
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  mono?: boolean;
  autoComplete?: string;
  name?: string;
  onKeyDown?: (e: React.KeyboardEvent) => void;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={name} className="label block">
        {label}
      </label>
      <div className="relative">
        <Icon aria-hidden className="input-leading-icon absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
        <input
          type={type}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          name={name}
          id={name}
          onKeyDown={onKeyDown}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="none"
          data-lpignore="true"
          data-1p-ignore="true"
          data-form-type="other"
          className={cn("input-base input-with-leading-icon w-full", mono && "font-mono")}
        />
      </div>
    </div>
  );
}
