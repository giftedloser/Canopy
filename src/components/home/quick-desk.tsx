import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { KeyRound, LockKeyholeOpen, Search } from "lucide-react";
import { RingWait } from "@/components/rings/marks";
import { Button } from "@/components/ui/button";
import { plainInput } from "@/components/ui/field";
import { StatusMark, statusOf } from "@/components/ui/status";
import { useActions } from "@/hooks/use-actions";
import { useUserLookup } from "@/hooks/use-ad-users";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useTypingDelay } from "@/hooks/use-directory-pulse";
import { formatErrorMessage } from "@/lib/feedback";
import { searchTerm } from "@/lib/sign-in";
import { userName, type AdUser } from "@/lib/types";
import { cn } from "@/lib/utils";
import { openAction, useBusy } from "@/stores/action-store";

const SHOWN = 6;

/**
 * The fastest way through a ticket: type who called, then unlock or reset from
 * the result. It looks through the whole domain, whatever Settings shows.
 */
export function QuickDesk() {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const typed = searchTerm(text);
  const term = useDebouncedValue(typed, useTypingDelay(220));
  const lookup = useUserLookup(term);
  const waiting = typed.length >= 2 && (term !== typed || lookup.isFetching) && !lookup.error;
  const people = typed.length >= 2 && term === typed && !lookup.isPlaceholderData ? lookup.data?.items.slice(0, SHOWN) : undefined;
  const more = people ? lookup.data!.total - people.length : 0;

  useEffect(() => {
    const away = (event: PointerEvent) => {
      if (!frame.current?.contains(event.target as Node) && !(event.target as HTMLElement).closest("[role=dialog]")) setOpen(false);
    };
    const jump = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || (event.target as HTMLElement).closest("input, [role=dialog]")) return;
      event.preventDefault();
      input.current?.select();
    };
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", jump);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", jump);
    };
  }, []);

  const show = (sam: string) => navigate(`/users?select=${encodeURIComponent(sam)}`);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      setOpen(false);
      input.current?.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const stops = [input.current!, ...frame.current!.querySelectorAll<HTMLElement>("[data-stop]")];
    const at = stops.findIndex((el) => el === document.activeElement || (el !== input.current && el.parentElement?.contains(document.activeElement)));
    event.preventDefault();
    stops[Math.max(0, Math.min(stops.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };

  const listed = open && typed.length > 0;
  return (
    <div ref={frame} className="relative" onKeyDown={onKeyDown}>
      <div className="relative">
        <span className="pointer-events-none absolute left-6 top-1/2 -translate-y-1/2 text-soft">
          {waiting && open ? <RingWait size={21} /> : <Search aria-hidden size={21} />}
        </span>
        <input
          ref={input}
          value={text}
          autoFocus
          aria-label="Find a person"
          placeholder="Who needs help?"
          {...plainInput}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => e.key === "Enter" && people?.[0] && show(people[0].SamAccountName)}
          className="h-15 w-full rounded-full bg-sunken pl-15 pr-6 text-lg text-ink transition-shadow duration-150 hover:shadow-[inset_0_0_0_1px_var(--line-strong)] focus:shadow-[inset_0_0_0_2px_var(--accent)] focus:outline-none"
        />
      </div>

      {listed && (
        <div className="rise absolute inset-x-0 top-full z-20 mt-2.5 rounded-xl bg-surface p-2 shadow-lift">
          {typed.length < 2 ? (
            <p className="px-4 py-3 text-soft">Keep typing a name, username or employee number</p>
          ) : lookup.error ? (
            <p className="px-4 py-3 text-knot-ink">The search failed. {formatErrorMessage(lookup.error, "")}</p>
          ) : !people ? (
            <p className="px-4 py-3 text-soft">Searching</p>
          ) : (
            <>
              {people.map((user) => (
                <Person key={user.SamAccountName} user={user} onOpen={() => show(user.SamAccountName)} />
              ))}
              {people.length === 0 && <p className="px-4 py-3">Nobody matches "{typed}"</p>}
              {more > 0 && (
                <p className="px-4 pb-2 pt-3 text-sm text-soft">
                  {more.toLocaleString()} more. Type a little more to narrow it down.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Person({ user, onOpen }: { user: AdUser; onOpen: () => void }) {
  const { unlock } = useActions();
  const busy = useBusy(user.SamAccountName);
  const name = userName(user);
  const status = statusOf(user);
  return (
    <div className="flex items-center gap-2 rounded-lg pr-2.5 hover:bg-sunken">
      <button type="button" data-stop onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3.5 rounded-lg px-4 py-2 text-left focus-visible:-outline-offset-2">
        {status && <StatusMark status={status} />}
        <span className="min-w-0">
          <span className="block truncate font-semibold">{name}</span>
          <span className="block truncate text-sm text-soft">
            <span className="font-mono text-xs">{user.SamAccountName}</span>
            {user.Department && <span className="pl-2.5">{user.Department}</span>}
            {status && status !== "enabled" && (
              <span className={cn("pl-2.5", status === "locked" && "font-semibold text-knot-ink")}>{status === "locked" ? "Locked out" : "Disabled"}</span>
            )}
          </span>
        </span>
      </button>
      {user.LockedOut && (
        <Button small look="primary" icon={LockKeyholeOpen} busy={busy} onClick={() => unlock(user.SamAccountName, name)}>
          Unlock
        </Button>
      )}
      <Button small icon={KeyRound} onClick={() => openAction({ kind: "reset-password", sam: user.SamAccountName, name })}>
        Reset
      </Button>
    </div>
  );
}
