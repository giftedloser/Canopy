import type { AdUser } from "@/lib/types";
import { dateFromAd, formatDate, relativeTime } from "@/lib/utils";

/** Everything on the account that would stop this person signing in, worst first. */
export function signInProblems(user: AdUser, now = Date.now()): string[] {
  const problems: string[] = [];
  if (user.LockedOut) {
    const when = relativeTime(user.AccountLockoutTime, now);
    problems.push(when ? `Locked out ${when}` : "Locked out");
  }
  if (user.Enabled === false) problems.push("The account is disabled");

  const ends = dateFromAd(user.AccountExpirationDate);
  if (ends && ends.getTime() <= now) problems.push(`The account expired on ${formatDate(user.AccountExpirationDate)}`);

  // AD also calls a password expired when it must be changed at the next sign-in.
  if (user.PasswordLastSet === null) problems.push("They must change their password at the next sign-in");
  else if (user.PasswordExpired === true) {
    const when = relativeTime(user.PasswordExpiryDate, now);
    problems.push(when ? `The password expired ${when}` : "The password has expired");
  }
  return problems;
}

/** Things that will stop them soon. */
export function signInWarnings(user: AdUser, now = Date.now()): string[] {
  const soon = now + 14 * 86_400_000;
  const warnings: string[] = [];
  const check = (value: unknown, text: string) => {
    const time = dateFromAd(value)?.getTime();
    if (time && time > now && time < soon) warnings.push(`${text} ${relativeTime(value, now)}`);
  };
  if (!user.PasswordNeverExpires) check(user.PasswordExpiryDate, "The password expires");
  check(user.AccountExpirationDate, "The account expires");
  return warnings;
}

/** `LAKESIDE\jdoe` and `jdoe@lakeside.example` both mean `jdoe` for a search. */
export function searchTerm(typed: string): string {
  const text = typed.trim();
  return text.includes("\\") ? text.slice(text.lastIndexOf("\\") + 1).trim() : text;
}
