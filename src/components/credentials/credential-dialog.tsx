import { useEffect, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/field";
import { formatErrorMessage } from "@/lib/feedback";
import { useConnectionStore } from "@/stores/connection-dialog-store";
import { getStoredLastActiveServer } from "@/stores/credential-store";

export function CredentialDialog() {
  const { dialogOpen, close, connect } = useConnectionStore();
  const [server, setServer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!dialogOpen) return;
    setServer(getStoredLastActiveServer());
    setError("");
  }, [dialogOpen]);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await connect(server);
      close();
    } catch (reason) {
      setError(formatErrorMessage(reason, "Canopy could not reach a domain controller."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={dialogOpen}
      onClose={close}
      title="Connect to your domain"
      description="Canopy reads the directory with the Windows account you are signed in with."
      submitLabel="Connect"
      onSubmit={submit}
      busy={busy}
    >
      <TextField
        label="Domain controller"
        hint="Leave this blank to let Windows pick one."
        error={error || undefined}
        value={server}
        onChange={(e) => setServer(e.target.value)}
        placeholder="dc01.example.com"
        mono
        autoFocus
      />
    </Dialog>
  );
}
