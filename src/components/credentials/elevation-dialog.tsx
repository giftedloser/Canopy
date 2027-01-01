import { useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { PasswordField, TextField } from "@/components/ui/field";
import { useElevationStore } from "@/stores/elevation-store";

/** Every change asks for an admin account. The password is used once and never kept. */
export function ElevationDialog() {
  const { open, reason, initialDomain, initialUsername, submitElevation, cancelElevation } = useElevationStore();
  const [domain, setDomain] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDomain(open ? initialDomain : "");
    setUsername(open ? initialUsername : "");
    setPassword("");
    setTried(false);
    if (open && initialDomain && initialUsername) requestAnimationFrame(() => passwordRef.current?.focus());
  }, [open, initialDomain, initialUsername]);

  const submit = () => {
    setTried(true);
    if (!domain.trim() || !username.trim() || !password) return;
    submitElevation({ domain: domain.trim(), username: username.trim(), password });
  };
  const missing = (value: string, what: string) => (tried && !value.trim() ? `Enter the ${what}` : undefined);

  return (
    <Dialog
      open={open}
      onClose={cancelElevation}
      title={reason || "Sign in as an admin"}
      description="Enter an account that is allowed to do this. Canopy uses the password once and does not keep it."
      submitLabel="Continue"
      onSubmit={submit}
      top
    >
      <div className="grid grid-cols-[2fr_3fr] gap-4">
        <TextField label="Domain" value={domain} onChange={(e) => setDomain(e.target.value)} error={missing(domain, "domain")} mono />
        <TextField label="Admin account" value={username} onChange={(e) => setUsername(e.target.value)} error={missing(username, "account name")} mono />
      </div>
      <PasswordField
        ref={passwordRef}
        label="Password"
        name="elevation-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={tried && !password ? "Enter the password" : undefined}
      />
    </Dialog>
  );
}
