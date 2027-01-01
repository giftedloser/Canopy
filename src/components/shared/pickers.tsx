import { useMemo, useState } from "react";
import { ChevronRight, Folder } from "lucide-react";
import { ErrorState, LoadingState } from "@/components/shared/states";
import { box, plainInput } from "@/components/ui/field";
import { useOuTree } from "@/hooks/use-ad-directory";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { ownPath } from "@/lib/dn";
import type { OuTreeNode } from "@/lib/ou-tree";
import { cn } from "@/lib/utils";

export function PickerSearch({ value, onChange, label, placeholder, autoFocus }: { value: string; onChange: (v: string) => void; label: string; placeholder: string; autoFocus?: boolean }) {
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label={label}
      placeholder={placeholder}
      autoFocus={autoFocus}
      // Enter should not submit the form while someone is still looking.
      onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
      {...plainInput}
      className={cn(box, "h-10 px-3")}
    />
  );
}

const flatten = (nodes: OuTreeNode[], depth = 0): Array<OuTreeNode & { depth: number }> =>
  nodes.flatMap((node) => [{ ...node, depth }, ...flatten(node.children, depth + 1)]);

/** Picks a folder by name instead of asking for its full AD path. */
export function FolderPicker({
  value,
  onChange,
  current,
  label = "Folder",
  autoFocus,
}: {
  value: string;
  onChange: (dn: string) => void;
  /** Where the object is now, which cannot be picked. */
  current?: string | null;
  label?: string;
  autoFocus?: boolean;
}) {
  const { tree, isPending, error, refetch } = useOuTree();
  const [text, setText] = useState("");
  const term = useDebouncedValue(text, 120).trim().toLowerCase();
  const all = useMemo(() => flatten(tree), [tree]);
  const rows = term ? all.filter((f) => ownPath(f.dn).toLowerCase().includes(term)) : all;
  const shown = rows.slice(0, 300);

  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-semibold">{label}</legend>
      <PickerSearch value={text} onChange={setText} label="Find a folder" placeholder="Find a folder" autoFocus={autoFocus} />
      <div className="mt-2 h-52 overflow-y-auto rounded-md bg-sunken p-1">
        {isPending ? (
          <LoadingState label="Loading folders" className="py-16" />
        ) : error ? (
          <ErrorState title="Could not load the folders" error={error} onRetry={refetch} />
        ) : (
          <>
            {shown.map((f) => {
              const here = f.dn.toLowerCase() === current?.toLowerCase();
              const on = f.dn === value;
              return (
                <label
                  key={f.dn}
                  title={ownPath(f.dn)}
                  className={cn(
                    "flex min-h-9 items-center gap-2.5 rounded-sm px-2.5 py-1 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent",
                    on ? "bg-primary text-on-primary" : !here && "hover:bg-line",
                    here && "opacity-60"
                  )}
                  style={{ paddingLeft: term ? undefined : 10 + f.depth * 20 }}
                >
                  <input type="radio" name="folder" checked={on} disabled={here} onChange={() => onChange(f.dn)} className="sr-only" />
                  <Folder aria-hidden size={16} className={on ? "" : "text-soft"} />
                  <span className="truncate">{term ? ownPath(f.dn) : f.name}</span>
                  {here && <span className="ml-auto shrink-0 text-sm">It is here now</span>}
                </label>
              );
            })}
            {rows.length > shown.length && <p className="px-2.5 py-2 text-sm text-soft">Type more to narrow {rows.length.toLocaleString()} folders.</p>}
            {rows.length === 0 && <p className="px-2.5 py-16 text-center text-soft">No folder matches "{text}"</p>}
          </>
        )}
      </div>
    </fieldset>
  );
}

export function PathText({ path }: { path: string }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1">
      {path.split(" / ").map((part, i) => (
        <span key={i} className="inline-flex items-center gap-1">
          {i > 0 && <ChevronRight aria-hidden size={13} className="text-soft" />}
          {part}
        </span>
      ))}
    </span>
  );
}
