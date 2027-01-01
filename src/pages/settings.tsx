import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { FolderTree } from "@/components/shared/folder-tree";
import { ErrorState, LoadingState } from "@/components/shared/states";
import { Slice } from "@/components/rings/marks";
import { Button } from "@/components/ui/button";
import { Checkbox, SearchField, Switch, TextField } from "@/components/ui/field";
import { useOuTree } from "@/hooks/use-ad-directory";
import { disableLaunchAtStartup, enableLaunchAtStartup, isLaunchAtStartupEnabled } from "@/lib/autostart";
import { isWithin, ownPath } from "@/lib/dn";
import { formatErrorMessage } from "@/lib/feedback";
import { filterTree, missingFolders, type OuTreeNode } from "@/lib/ou-tree";
import { readPref, WATCHED_GROUP_KEY, writePref } from "@/lib/prefs";
import { getPreferredElevationUsername, setPreferredElevationUsername } from "@/lib/tauri-ad";
import { WOODS, woodFor, type ThemeChoice } from "@/lib/theme";
import { cn, plural } from "@/lib/utils";
import { useCredentialStore } from "@/stores/credential-store";
import { useOuScopeStore } from "@/stores/ou-scope-store";

export default function SettingsPage() {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[860px] px-10 pb-20 pt-8 max-[1080px]:px-6">
        <h1 className="pb-4 text-2xl">Settings</h1>
        <Theme />
        <Startup />
        <AdminAccount />
        <WatchedGroup />
        <Folders />
      </div>
    </div>
  );
}

function Setting({ title, about, children, below }: { title: string; about: ReactNode; children?: ReactNode; below?: ReactNode }) {
  return (
    <section className="border-t py-7">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-x-12 max-[760px]:grid-cols-1">
        <div>
          <h2 className="text-lg">{title}</h2>
          <p className="mt-1 max-w-[48ch] text-soft">{about}</p>
        </div>
        <div className="pt-0.5">{children}</div>
      </div>
      {below}
    </section>
  );
}

function Theme() {
  const { theme, setTheme } = useCredentialStore();
  const pick = (id: ThemeChoice) => ({ name: "theme", type: "radio", checked: theme === id, onChange: () => setTheme(id), className: "sr-only" }) as const;
  return (
    <section className="border-t py-7">
      <h2 className="text-lg">Theme</h2>
      <div role="radiogroup" aria-label="Theme" className="mt-4 grid grid-cols-4 gap-4 max-[760px]:grid-cols-2">
        {WOODS.map((wood) => (
          <label key={wood.id} className="has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-accent rounded-lg">
            <input {...pick(wood.id)} />
            <span className={cn(wood.id, "block rounded-lg bg-page p-5 transition-shadow duration-150", theme === wood.id ? "shadow-[0_0_0_3px_var(--page),0_0_0_5px_var(--ring-out)]" : "shadow-[0_0_0_1px_var(--line-strong)]")}>
              <Slice wood={wood.id} fine />
            </span>
            <span className="mt-3 flex items-baseline justify-between px-1">
              <span className="font-semibold">{wood.name}</span>
              <span className="text-sm text-soft">{wood.note}</span>
            </span>
          </label>
        ))}
      </div>
      <div className="mt-5">
        <Checkbox checked={theme === "system"} onChange={(on) => setTheme(on ? "system" : woodFor("system"))}>
          Match Windows: Birch when it is light, Ebony when it is dark
        </Checkbox>
      </div>
    </section>
  );
}

function Startup() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    isLaunchAtStartupEnabled().then(setOn, () => setOn(false));
  }, []);
  const change = async (next: boolean) => {
    setOn(next);
    try {
      await (next ? enableLaunchAtStartup() : disableLaunchAtStartup());
      toast.success(next ? "Canopy will open when you sign in" : "Canopy will not open by itself");
    } catch (error) {
      setOn(!next);
      toast.error(formatErrorMessage(error, "Windows did not save that setting"));
    }
  };
  return (
    <Setting title="Open at sign-in" about="Start Canopy when you sign in to Windows.">
      <div className="flex justify-end max-[760px]:mt-3 max-[760px]:justify-start">
        <Switch label="Open at sign-in" checked={!!on} disabled={on === null} onChange={change} />
      </div>
    </Setting>
  );
}

/** A text box that saves when you press Enter or click Save. */
function SavedText({ label, hint, placeholder, read, save }: { label: string; hint: string; placeholder: string; read: () => string; save: (value: string) => void }) {
  const [saved, setSaved] = useState(read);
  const [text, setText] = useState(saved);
  return (
    <form
      className="flex items-start gap-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        const value = text.trim();
        save(value);
        setSaved(value);
        setText(value);
        toast.success(value ? `${label} saved` : `${label} cleared`);
      }}
    >
      <TextField className="flex-1" label={label} hint={hint} placeholder={placeholder} mono value={text} onChange={(e) => setText(e.target.value)} />
      <Button type="submit" className="mt-7" disabled={text.trim() === saved}>
        Save
      </Button>
    </form>
  );
}

function AdminAccount() {
  return (
    <Setting title="Admin account" about="Filled in for you when a change needs an admin sign-in. Canopy never saves the password.">
      <SavedText
        label="Admin username"
        hint="Blank means the account you are signed in with."
        placeholder="admin.username"
        read={getPreferredElevationUsername}
        save={setPreferredElevationUsername}
      />
    </Setting>
  );
}

function WatchedGroup() {
  return (
    <Setting title="Watched group" about="Lists the people in one group on Home, such as a group for overdue training.">
      <SavedText
        label="Group name"
        hint="Blank hides the list."
        placeholder="Training-Overdue"
        read={() => readPref(WATCHED_GROUP_KEY)}
        save={(value) => writePref(WATCHED_GROUP_KEY, value)}
      />
    </Setting>
  );
}

const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));

function Folders() {
  const connected = useCredentialStore((s) => s.isConnected);
  const { enabledOus, scopeActive, setEnabledOus, setScopeActive } = useOuScopeStore();
  const [draft, setDraft] = useState(enabledOus);
  const [search, setSearch] = useState("");
  const { data, tree, isPending, error, refetch } = useOuTree();
  const missing = useMemo(() => missingFolders(draft, data ?? []), [draft, data]);
  const shown = useMemo(() => filterTree(tree, search), [tree, search]);
  const changed = !sameSet(draft, enabledOus);

  // A ticked folder covers everything inside it, so the folders below follow it.
  const cover = (node: OuTreeNode) => [...draft].find((dn) => dn !== node.dn && isWithin(node.dn, dn));
  const partly = (node: OuTreeNode) => [...draft].some((dn) => dn !== node.dn && isWithin(dn, node.dn));
  const toggle = (node: OuTreeNode) => {
    if (cover(node)) return;
    const next = new Set([...draft].filter((dn) => !isWithin(dn, node.dn)));
    if (!draft.has(node.dn)) next.add(node.dn);
    setDraft(next);
  };

  return (
    <Setting
      title="Folders to show"
      about="Limit Canopy to part of the domain. Lists, reports and counts leave out everything else. Quick search on Home still finds everyone."
      below={
        scopeActive && (
          <div className="mt-5">
            {!connected ? (
              <p className="text-soft">Connect to a domain to pick folders.</p>
            ) : error ? (
              <ErrorState title="Could not load the folders" error={error} onRetry={refetch} />
            ) : isPending ? (
              <LoadingState label="Loading folders" />
            ) : (
              <>
                <div className="flex items-center gap-3">
                  <SearchField value={search} onChange={setSearch} label="Find a folder" placeholder="Find a folder" className="max-w-xs flex-1" />
                  <p className="ml-auto text-soft">{draft.size ? `${plural(draft.size, "folder")} picked` : "None picked, so everything shows"}</p>
                  {changed && (
                    <Button look="ghost" onClick={() => setDraft(enabledOus)}>
                      Undo
                    </Button>
                  )}
                  <Button
                    look="primary"
                    disabled={!changed}
                    onClick={() => {
                      setEnabledOus(draft);
                      toast.success(draft.size ? `Canopy now shows ${plural(draft.size, "folder")}` : "Canopy now shows the whole domain");
                    }}
                  >
                    Save
                  </Button>
                </div>
                {missing.length > 0 && (
                  <div className="mt-3 rounded-lg bg-knot-soft px-5 py-4">
                    <p className="font-semibold text-knot-ink">{missing.length === 1 ? "One folder is" : `${missing.length} folders are`} not in Active Directory anymore</p>
                    <p className="mt-1">Lists and reports cannot load while a missing folder is picked. Remove it, then save. If it was renamed, pick the new name below.</p>
                    <ul className="mt-2">
                      {missing.map((dn) => (
                        <li key={dn} className="flex items-center gap-3 py-1">
                          <span className="min-w-0 flex-1 break-words">{ownPath(dn)}</span>
                          <Button small aria-label={`Remove ${ownPath(dn)}`} onClick={() => setDraft(new Set([...draft].filter((other) => other !== dn)))}>
                            Remove
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="mt-3 max-h-[420px] overflow-y-auto rounded-lg bg-sunken p-2">
                  <FolderTree
                    nodes={shown}
                    label="Folders to show"
                    expandAll={!!search.trim()}
                    onSelect={toggle}
                    before={(node) => {
                      const covered = !!cover(node);
                      return (
                        <span onClick={(e) => e.stopPropagation()} className="mr-1.5">
                          <Checkbox label={`Show ${node.name}`} checked={covered || draft.has(node.dn)} partial={partly(node)} disabled={covered} onChange={() => toggle(node)} />
                        </span>
                      );
                    }}
                  />
                </div>
              </>
            )}
          </div>
        )
      }
    >
      <div className="flex justify-end max-[760px]:mt-3 max-[760px]:justify-start">
        <Switch label="Limit the folders Canopy shows" checked={scopeActive} onChange={setScopeActive} />
      </div>
    </Setting>
  );
}
