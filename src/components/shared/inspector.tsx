import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown, X } from "lucide-react";
import { IconButton } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy";
import { dnName, folderPath } from "@/lib/dn";
import { cn, dateFromAd, fieldLabel, formatDateTime } from "@/lib/utils";

/** The panel beside a table. It covers the table when there is no room for both. */
export function Inspector({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector("[role=dialog], [role=menu]")) return;
      if ((event.target as HTMLElement).closest("input")) return;
      onClose();
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);

  return (
    <aside
      aria-label={label}
      className="slide-in relative z-20 flex w-[448px] shrink-0 flex-col overflow-hidden border-l bg-surface max-[1180px]:absolute max-[1180px]:inset-y-0 max-[1180px]:right-0 max-[1180px]:border-l-0 max-[1180px]:shadow-lift"
    >
      <IconButton icon={X} label="Close" keys="Esc" onClick={onClose} className="absolute right-3 top-3 z-10" />
      {children}
    </aside>
  );
}

export function InspectorHead({
  mark,
  title,
  account,
  detail,
  children,
}: {
  mark: ReactNode;
  title: string;
  account?: string | null;
  detail?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="shrink-0 px-7 pb-5 pt-7">
      <div className="flex items-center gap-5 pr-7">
        {mark}
        <div className="min-w-0">
          <h2 className="select-text text-xl [overflow-wrap:anywhere]">{title}</h2>
          {detail && <p className="mt-0.5 text-soft">{detail}</p>}
          {account && (
            <p className="mt-0.5 flex items-center gap-1 font-mono text-sm text-soft">
              <span className="select-text truncate">{account}</span>
              <CopyButton value={account} label={`Copy ${account}`} />
            </p>
          )}
        </div>
      </div>
      {children}
    </header>
  );
}

export function Tabs<T extends string>({
  value,
  tabs,
  onChange,
}: {
  value: T;
  tabs: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <div role="tablist" className="flex shrink-0 gap-6 border-b px-7">
      {tabs.map((tab, index) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={tab.value === value}
          tabIndex={tab.value === value ? 0 : -1}
          onClick={() => onChange(tab.value)}
          onKeyDown={(e) => {
            const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
            if (!step) return;
            const next = (index + step + tabs.length) % tabs.length;
            onChange(tabs[next].value);
            (e.currentTarget.parentElement?.children[next] as HTMLElement)?.focus();
          }}
          className={cn(
            "-mb-px h-10 border-b-2 font-medium transition-colors duration-150",
            tab.value === value ? "border-ink text-ink" : "border-transparent text-soft hover:text-ink"
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function Facts({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="border-b py-4 last:border-b-0">
      {title && <h3 className="mb-2 text-base font-semibold tracking-normal">{title}</h3>}
      <dl className="grid grid-cols-[132px_minmax(0,1fr)] gap-x-4 gap-y-2">{children}</dl>
    </section>
  );
}

/** One line of detail. Empty values are left out; `undefined` is still loading. */
export function Fact({ label, value, copy, mono }: { label: string; value: ReactNode; copy?: string; mono?: boolean }) {
  if (value === null || value === "" || value === false) return null;
  return (
    <>
      <dt className="text-soft">{label}</dt>
      <dd className={cn("group/fact flex min-w-0 items-start gap-1", mono && "font-mono text-sm")}>
        {value === undefined ? (
          <span className="bone mt-1 h-3.5 w-28" />
        ) : (
          <span className="select-text min-w-0 [overflow-wrap:anywhere]">{value}</span>
        )}
        {copy && (
          <CopyButton value={copy} label={`Copy ${label.toLowerCase()}`} className="-my-1 opacity-0 focus-visible:opacity-100 group-hover/fact:opacity-100" />
        )}
      </dd>
    </>
  );
}

export function WhereItLives({ dn }: { dn?: string }) {
  return (
    <>
      <Fact label="Folder" value={dn && folderPath(dn)} />
      <Fact label="Full AD name" value={dn && <span className="font-mono text-xs">{dn}</span>} copy={dn} />
    </>
  );
}

const FIRST = [
  "Name", "SamAccountName", "UserPrincipalName", "DisplayName", "GivenName", "Surname", "EmailAddress", "EmployeeNumber",
  "Enabled", "LockedOut", "AccountLockoutTime", "LastBadPasswordAttempt", "PasswordExpired", "PasswordExpiryDate",
  "PasswordLastSet", "PasswordNeverExpires", "AccountExpirationDate", "LastLogonDate", "Department", "Title", "Company",
  "Office", "Manager", "TelephoneNumber", "MobilePhone", "StreetAddress", "City", "State", "PostalCode", "Country",
  "Description", "WhenCreated", "WhenChanged", "DistinguishedName",
];

const asText = (value: unknown): string => {
  if (value == null || value === "") return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.map(asText).join("\n");
  if (typeof value === "object") return JSON.stringify(value);
  return dateFromAd(value) && String(value).startsWith("/Date(") ? formatDateTime(value) : String(value);
};

/** Every attribute AD returned, for when the answer is not on the first tab. */
export function AllFields({ record }: { record: Record<string, unknown> }) {
  const [showEmpty, setShowEmpty] = useState(false);
  const rank = (key: string) => (FIRST.indexOf(key) + 1 || 999);
  const rows = Object.entries(record)
    .map(([key, value]) => ({ key, text: asText(value) }))
    .sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key));
  const filled = rows.filter((row) => row.text);
  const empty = rows.length - filled.length;
  const everything = filled.map((row) => `${row.key}: ${row.text}`).join("\n");

  return (
    <div className="py-3">
      <div className="mb-1 flex items-center justify-between text-soft">
        <span>{filled.length} fields</span>
        <span className="flex items-center gap-1">
          Copy all <CopyButton value={everything} label="Copy all fields" />
        </span>
      </div>
      <dl>
        {(showEmpty ? rows : filled).map((row) => (
          <div key={row.key} className="group/fact grid grid-cols-[124px_minmax(0,1fr)_28px] items-start gap-x-3 border-t py-2">
            <dt className="text-soft [overflow-wrap:anywhere]" title={row.key}>
              {fieldLabel(row.key)}
            </dt>
            <dd className="select-text whitespace-pre-line [overflow-wrap:anywhere]">{row.text || <span className="text-soft">Empty</span>}</dd>
            {row.text && (
              <CopyButton value={row.text} label={`Copy ${fieldLabel(row.key)}`} className="-my-0.5 opacity-0 focus-visible:opacity-100 group-hover/fact:opacity-100" />
            )}
          </div>
        ))}
      </dl>
      {empty > 0 && (
        <button type="button" onClick={() => setShowEmpty(!showEmpty)} className="mt-2 flex h-9 items-center gap-1.5 font-medium text-accent">
          {showEmpty ? "Hide empty fields" : `Show ${empty} empty fields`}
          <ChevronDown aria-hidden size={15} className={cn("transition-transform duration-150", showEmpty && "rotate-180")} />
        </button>
      )}
    </div>
  );
}

export const managerName = (dn: unknown) => (dn === undefined ? undefined : typeof dn === "string" ? dnName(dn) : null);
