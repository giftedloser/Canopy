import { useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { downloadCsv, type CsvRow } from "@/lib/csv";
import { formatErrorMessage } from "@/lib/feedback";
import { plural } from "@/lib/utils";

/** Saves every matching row, not only the page on screen. */
export function ExportButton({ name, load, disabled }: { name: string; load: () => Promise<CsvRow[]>; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      icon={Download}
      busy={busy}
      disabled={disabled}
      onClick={async () => {
        setBusy(true);
        try {
          const rows = await load();
          downloadCsv(rows, name);
          toast.success(`Saved ${plural(rows.length, "row")} to Downloads`);
        } catch (error) {
          toast.error(`Could not export. ${formatErrorMessage(error, "")}`);
        } finally {
          setBusy(false);
        }
      }}
    >
      Export
    </Button>
  );
}
