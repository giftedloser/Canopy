import { useState } from "react";
import { cn } from "@/lib/utils";
import { getStoredLastActiveServer, useCredentialStore } from "@/stores/credential-store";
import { testConnection } from "@/lib/tauri-ad";
import { normalizeConnectionPayload } from "@/lib/connection-response";
import {
  Server,
  Loader2,
  CheckCircle2,
  AlertCircle,
  X,
} from "lucide-react";
import canopyMark from "@/assets/canopy-mark.png";

interface CredentialDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CredentialDialog({ open, onOpenChange }: CredentialDialogProps) {
  const { connectIntegratedSuccess, setServerOverride, isConnected } =
    useCredentialStore();
  const [serverOverride, setServerOverrideInput] = useState(() => getStoredLastActiveServer());
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  const handleConnect = async () => {
    const srv = serverOverride.trim();

    setTesting(true);
    setError("");
    setSuccess(false);

    try {
      const result = await testConnection(srv || undefined);
      const normalized = normalizeConnectionPayload(result, srv);
      connectIntegratedSuccess(normalized);
      setServerOverride(srv);
      setSuccess(true);

      setTimeout(() => {
        onOpenChange(false);
        setSuccess(false);
      }, 600);
    } catch (err: any) {
      setError(err?.toString() || "Connection failed.");
    } finally {
      setTesting(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        className="absolute inset-0 bg-black/50 sheet-overlay"
        onClick={() => onOpenChange(false)}
      />

      <div className="relative w-full max-w-[400px] mx-4 animate-scale-in">
        <div className="bg-card border border-border rounded-lg shadow-lg overflow-hidden">
          <div className="relative px-6 pt-8 pb-5 text-center">

            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="Close"
              className="absolute right-3 top-3 p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="relative">
              <img src={canopyMark} alt="" width={40} height={37} draggable={false} className="canopy-mark mx-auto mb-4 h-[37px] w-auto" />
              <h2 className="text-lg font-semibold tracking-tight">
                Connect to Active Directory
              </h2>
              <p className="text-sm text-muted-foreground mt-1">
                Uses the currently logged-in domain account.
              </p>
            </div>
          </div>

          <div className="px-6 pb-6 space-y-3">
            <InputField
              icon={Server}
              label="Domain Controller (Optional Override)"
              placeholder="dc01.contoso.com"
              value={serverOverride}
              onChange={setServerOverrideInput}
              autoComplete="off"
              name="server-override"
              mono
              onKeyDown={(e) => e.key === "Enter" && handleConnect()}
            />

            {error && (
              <div role="alert" className="flex items-start gap-2 px-3 py-2.5 rounded-md bg-destructive/[0.06] border border-destructive/30">
                <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
                <p className="text-xs text-foreground">{error}</p>
              </div>
            )}

            <button
              type="button"
              onClick={handleConnect}
              disabled={testing || success}
              className={cn(
                "w-full h-9 rounded-md font-medium text-sm transition-colors mt-2",
                success
                  ? "bg-success text-success-foreground"
                  : "bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/80",
                (testing || success) && "pointer-events-none"
              )}
            >
              {testing ? (
                <span className="flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Testing connection
                </span>
              ) : success ? (
                <span className="flex items-center justify-center gap-2">
                  <CheckCircle2 className="w-4 h-4" />
                  Connected
                </span>
              ) : (
                "Connect"
              )}
            </button>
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
          className={cn(
            "input-base input-with-leading-icon w-full",
            mono && "font-mono"
          )}
        />
      </div>
    </div>
  );
}
