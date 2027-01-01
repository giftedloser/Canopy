import { useState } from "react";
import { toast } from "sonner";
import { FolderPicker, PickerSearch } from "@/components/shared/pickers";
import { ErrorState, LoadingState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox, PasswordField, SelectField, TextField } from "@/components/ui/field";
import { StatusMark, statusOf } from "@/components/ui/status";
import { useMoveComputer } from "@/hooks/use-ad-computers";
import { useAddGroupMember, useCreateGroup, useGroupLookup } from "@/hooks/use-ad-groups";
import { useCreateUser, useMoveUser, useResetPassword, useUserLookup } from "@/hooks/use-ad-users";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useTypingDelay } from "@/hooks/use-directory-pulse";
import { dnName, folderPath, parentDn } from "@/lib/dn";
import { formatErrorMessage } from "@/lib/feedback";
import { generatePassword } from "@/lib/password";
import { isElevationCancelledError } from "@/lib/tauri-ad";
import { searchTerm } from "@/lib/sign-in";
import { userName } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useActionStore, type ActionDialog } from "@/stores/action-store";

/** The dialogs any screen can open. Only one is open at a time. */
export function ActionDialogs() {
  const { dialog, close } = useActionStore();
  if (!dialog) return null;
  const key = JSON.stringify(dialog);
  switch (dialog.kind) {
    case "reset-password":
      return <ResetPassword key={key} {...dialog} onClose={close} />;
    case "move":
      return <Move key={key} {...dialog} onClose={close} />;
    case "add-to-group":
      return <AddToGroup key={key} {...dialog} onClose={close} />;
    case "add-member":
      return <AddMember key={key} {...dialog} onClose={close} />;
    case "create-user":
      return <CreateUser key={key} {...dialog} onClose={close} />;
    case "create-group":
      return <CreateGroup key={key} {...dialog} onClose={close} />;
  }
}

type Props<K extends ActionDialog["kind"]> = Extract<ActionDialog, { kind: K }> & { onClose: () => void };

/** Runs the change, keeps the form open if it fails, and ignores a cancelled sign-in. */
function useSubmit(onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (change: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await change();
      toast.success(done);
      onClose();
    } catch (reason) {
      if (!isElevationCancelledError(reason)) setError(formatErrorMessage(reason, "Active Directory refused the change."));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, submit };
}

function NewPassword({ value, onChange, label = "New password", autoFocus }: { value: string; onChange: (v: string) => void; label?: string; autoFocus?: boolean }) {
  const [made, setMade] = useState(0);
  return (
    <div className="flex items-end gap-2.5">
      <PasswordField
        // Show a made-up password straight away, because someone has to read it out.
        key={made}
        startShown={made > 0}
        label={label}
        className="flex-1"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoFocus={autoFocus && made === 0}
      />
      <Button
        className="mb-0.5"
        onClick={() => {
          onChange(generatePassword());
          setMade(made + 1);
        }}
      >
        Make one
      </Button>
    </div>
  );
}

function ResetPassword({ sam, name, onClose }: Props<"reset-password">) {
  const [password, setPassword] = useState("");
  const [change, setChange] = useState(true);
  const reset = useResetPassword();
  const { busy, error, submit } = useSubmit(onClose);
  return (
    <Dialog
      onClose={onClose}
      title="Reset password"
      description={
        <>
          For {name} <span className="font-mono text-sm">({sam})</span>
        </>
      }
      submitLabel="Reset password"
      busy={busy}
      error={error}
      disabled={!password}
      onSubmit={() => submit(() => reset.mutateAsync({ sam, password, changeAtNextSignIn: change }), `${name} has a new password`)}
    >
      <NewPassword value={password} onChange={setPassword} autoFocus />
      <Checkbox checked={change} onChange={setChange}>
        They must change it at the next sign-in
      </Checkbox>
    </Dialog>
  );
}

function Move({ type, id, name, dn, onClose }: Props<"move">) {
  const [folder, setFolder] = useState("");
  const moveUser = useMoveUser();
  const moveComputer = useMoveComputer();
  const { busy, error, submit } = useSubmit(onClose);
  return (
    <Dialog
      onClose={onClose}
      title={`Move ${name}`}
      description={dn ? `It is in ${folderPath(dn)} now.` : undefined}
      submitLabel={folder ? `Move to ${dnName(folder)}` : "Move"}
      busy={busy}
      error={error}
      disabled={!folder}
      onSubmit={() =>
        submit(
          () => (type === "user" ? moveUser.mutateAsync({ sam: id, targetOu: folder }) : moveComputer.mutateAsync({ name: id, targetOu: folder })),
          `${name} is now in ${dnName(folder)}`
        )
      }
    >
      <FolderPicker autoFocus label="Move to" value={folder} onChange={setFolder} current={parentDn(dn)} />
    </Dialog>
  );
}

interface Option {
  id: string;
  title: string;
  detail: string;
  mark?: React.ReactNode;
}

/** A live search with one result picked. Changing the search clears the pick. */
function LookupPicker({
  label,
  placeholder,
  text,
  onText,
  options,
  value,
  onChange,
  loading,
  error,
}: {
  label: string;
  placeholder: string;
  text: string;
  onText: (v: string) => void;
  options: Option[] | undefined;
  value: string;
  onChange: (option: Option | null) => void;
  loading: boolean;
  error: unknown;
}) {
  return (
    <div>
      <PickerSearch
        label={label}
        placeholder={placeholder}
        value={text}
        autoFocus
        onChange={(v) => {
          onText(v);
          onChange(null);
        }}
      />
      <div role="radiogroup" aria-label={label} className="mt-2 h-60 overflow-y-auto rounded-md bg-sunken p-1">
        {text.trim().length < 2 ? (
          <p className="py-20 text-center text-soft">Type at least 2 letters</p>
        ) : error ? (
          <ErrorState title="The search failed" error={error} />
        ) : loading || !options ? (
          <LoadingState label="Searching" className="py-20" />
        ) : options.length === 0 ? (
          <p className="py-20 text-center text-soft">Nothing matches "{text.trim()}"</p>
        ) : (
          options.map((option) => {
            const on = option.id === value;
            return (
              <label
                key={option.id}
                className={cn(
                  "flex min-h-12 items-center gap-3 rounded-sm px-3 py-1.5 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent",
                  on ? "bg-primary text-on-primary" : "hover:bg-line"
                )}
              >
                <input type="radio" name="lookup" checked={on} onChange={() => onChange(option)} className="sr-only" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{option.title}</span>
                  <span className={cn("block truncate text-sm", on ? "opacity-75" : "text-soft")}>{option.detail}</span>
                </span>
                {option.mark}
              </label>
            );
          })
        )}
      </div>
    </div>
  );
}

function AddToGroup({ sam, name, onClose }: Props<"add-to-group">) {
  const [text, setText] = useState("");
  const [group, setGroup] = useState<Option | null>(null);
  const term = useDebouncedValue(text, useTypingDelay(250));
  const lookup = useGroupLookup(term);
  const add = useAddGroupMember();
  const { busy, error, submit } = useSubmit(onClose);
  return (
    <Dialog
      onClose={onClose}
      title={`Add ${name} to a group`}
      submitLabel="Add to group"
      busy={busy}
      error={error}
      disabled={!group}
      onSubmit={() => submit(() => add.mutateAsync({ group: group!.id, member: sam }), `${name} was added to ${group!.title}`)}
    >
      <LookupPicker
        label="Find a group"
        placeholder="Group name"
        text={text}
        onText={setText}
        value={group?.id ?? ""}
        onChange={setGroup}
        loading={lookup.isPending || term !== text}
        error={lookup.error}
        options={lookup.data?.map((g) => ({
          id: g.SamAccountName || g.Name,
          title: g.Name,
          detail: g.Description || `${g.GroupScope ?? ""} ${g.GroupCategory ?? ""}`.trim(),
        }))}
      />
    </Dialog>
  );
}

function AddMember({ group, name, onClose }: Props<"add-member">) {
  const [text, setText] = useState("");
  const [person, setPerson] = useState<Option | null>(null);
  const term = useDebouncedValue(searchTerm(text), useTypingDelay(250));
  const lookup = useUserLookup(term);
  const add = useAddGroupMember();
  const { busy, error, submit } = useSubmit(onClose);
  const typed = searchTerm(text);
  const options = lookup.data?.items.map<Option>((u) => {
    const status = statusOf(u);
    return {
      id: u.SamAccountName,
      title: userName(u),
      detail: [u.SamAccountName, u.Department].filter(Boolean).join(", "),
      mark: status && status !== "enabled" ? <StatusMark status={status} /> : undefined,
    };
  });
  // Computers and service accounts are not in the people search.
  if (options && typed && !options.some((o) => o.id.toLowerCase() === typed.toLowerCase())) {
    options.push({ id: typed, title: `Use "${typed}"`, detail: "Add the account with exactly this name" });
  }
  return (
    <Dialog
      onClose={onClose}
      title={`Add a member to ${name}`}
      submitLabel="Add member"
      busy={busy}
      error={error}
      disabled={!person}
      onSubmit={() => submit(() => add.mutateAsync({ group, member: person!.id }), `${person!.id === typed ? typed : person!.title} was added to ${name}`)}
    >
      <LookupPicker
        label="Find a person"
        placeholder="Name or username"
        text={text}
        onText={setText}
        value={person?.id ?? ""}
        onChange={setPerson}
        loading={lookup.isPending || term !== typed || lookup.isPlaceholderData}
        error={lookup.error}
        options={options}
      />
    </Dialog>
  );
}

function CreateUser({ ou, onClose }: Props<"create-user">) {
  const [form, setForm] = useState({ firstName: "", lastName: "", displayName: "", samAccountName: "", email: "", title: "", department: "", userPassword: "", ouPath: ou ?? "" });
  // Names fill in from first and last until someone types their own.
  const [own, setOwn] = useState({ displayName: false, samAccountName: false });
  const create = useCreateUser();
  const { busy, error, submit } = useSubmit(onClose);
  const set = (patch: Partial<typeof form>) => {
    setForm((now) => {
      const next = { ...now, ...patch };
      const first = next.firstName.trim();
      const last = next.lastName.trim();
      if (!own.displayName && !("displayName" in patch)) next.displayName = `${first} ${last}`.trim();
      if (!own.samAccountName && !("samAccountName" in patch)) {
        next.samAccountName = (first.slice(0, 1) + last).toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "").slice(0, 20);
      }
      return next;
    });
  };
  const field = (key: keyof typeof form, label: string, extra: object = {}) => (
    <TextField label={label} value={form[key]} onChange={(e) => set({ [key]: e.target.value })} {...extra} />
  );
  const sam = form.samAccountName.trim();
  const badSam = sam.length > 20 ? "AD allows 20 characters" : /["/\\[\]:;|=,+*?<>@]/.test(sam) ? "Remove the special characters" : undefined;
  const ready = form.firstName.trim() && form.lastName.trim() && form.displayName.trim() && sam && !badSam && form.userPassword && form.ouPath;

  return (
    <Dialog
      onClose={onClose}
      wide
      title="New user"
      submitLabel="Create user"
      busy={busy}
      error={error}
      disabled={!ready}
      onSubmit={() =>
        submit(
          () =>
            create.mutateAsync({
              ...form,
              firstName: form.firstName.trim(),
              lastName: form.lastName.trim(),
              displayName: form.displayName.trim(),
              samAccountName: sam,
              email: form.email.trim() || undefined,
              title: form.title.trim() || undefined,
              department: form.department.trim() || undefined,
            }),
          `${form.displayName.trim()} was created`
        )
      }
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-4">
        {field("firstName", "First name", { autoFocus: true })}
        {field("lastName", "Last name")}
        {field("displayName", "Display name", { onInput: () => setOwn({ ...own, displayName: true }) })}
        {field("samAccountName", "Username", { mono: true, error: badSam, onInput: () => setOwn({ ...own, samAccountName: true }) })}
        {field("email", "Email", { required: false })}
        {field("title", "Job title", { required: false })}
        {field("department", "Department", { required: false })}
      </div>
      <NewPassword label="First password" value={form.userPassword} onChange={(userPassword) => set({ userPassword })} />
      <FolderPicker label="Create in" value={form.ouPath} onChange={(ouPath) => set({ ouPath })} />
    </Dialog>
  );
}

function CreateGroup({ ou, onClose }: Props<"create-group">) {
  const [name, setName] = useState("");
  const [account, setAccount] = useState<string | null>(null);
  const [scope, setScope] = useState("Global");
  const [category, setCategory] = useState("Security");
  const [description, setDescription] = useState("");
  const [folder, setFolder] = useState(ou ?? "");
  const create = useCreateGroup();
  const { busy, error, submit } = useSubmit(onClose);
  const sam = (account ?? name).trim();
  return (
    <Dialog
      onClose={onClose}
      wide
      title="New group"
      submitLabel="Create group"
      busy={busy}
      error={error}
      disabled={!name.trim() || !sam || !folder}
      onSubmit={() =>
        submit(
          () => create.mutateAsync({ name: name.trim(), samAccountName: sam, groupScope: scope, groupCategory: category, description: description.trim() || undefined, ouPath: folder }),
          `${name.trim()} was created`
        )
      }
    >
      <div className="grid grid-cols-2 gap-4">
        <TextField label="Group name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        <TextField label="Account name" value={account ?? name} onChange={(e) => setAccount(e.target.value)} mono />
        <SelectField
          label="Scope"
          value={scope}
          onChange={setScope}
          options={[
            { value: "Global", label: "Global" },
            { value: "Universal", label: "Universal" },
            { value: "DomainLocal", label: "Domain local" },
          ]}
        />
        <SelectField
          label="Type"
          value={category}
          onChange={setCategory}
          options={[
            { value: "Security", label: "Security" },
            { value: "Distribution", label: "Distribution (email only)" },
          ]}
        />
      </div>
      <TextField label="Description" required={false} value={description} onChange={(e) => setDescription(e.target.value)} />
      <FolderPicker label="Create in" value={folder} onChange={setFolder} />
    </Dialog>
  );
}
