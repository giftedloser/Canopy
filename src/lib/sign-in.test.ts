import { describe, expect, it } from "vitest";
import { searchTerm, signInProblems, signInWarnings } from "./sign-in";
import type { AdUser } from "./types";

const now = new Date(2026, 5, 15, 12).getTime();
const at = (hours: number) => `/Date(${now + hours * 3_600_000})/`;
const user = (extra: Partial<AdUser>) => ({ Name: "Ari Pell", SamAccountName: "apell", Enabled: true, PasswordLastSet: at(-240), ...extra }) as AdUser;

describe("why someone cannot sign in", () => {
  it("finds nothing wrong with a healthy account", () => {
    expect(signInProblems(user({}), now)).toEqual([]);
    expect(signInWarnings(user({ PasswordExpiryDate: at(24 * 60) }), now)).toEqual([]);
  });
  it("lists every reason, the lockout first", () => {
    const found = signInProblems(user({ LockedOut: true, AccountLockoutTime: at(-1), Enabled: false, AccountExpirationDate: at(-24) }), now);
    expect(found).toHaveLength(3);
    expect(found[0]).toBe("Locked out 1 hour ago");
  });
  it("tells a forced change from an expired password", () => {
    expect(signInProblems(user({ PasswordLastSet: null, PasswordExpired: true }), now)[0]).toContain("must change");
    expect(signInProblems(user({ PasswordExpired: true, PasswordExpiryDate: at(-72) }), now)[0]).toBe("The password expired 3 days ago");
  });
  it("warns in the last two weeks", () => {
    expect(signInWarnings(user({ PasswordExpiryDate: at(24 * 6) }), now)).toEqual(["The password expires in 6 days"]);
    expect(signInWarnings(user({ PasswordExpiryDate: at(24 * 6), PasswordNeverExpires: true }), now)).toEqual([]);
  });
  it("drops the domain from what was typed", () => {
    expect(searchTerm(" LAKESIDE\\apell ")).toBe("apell");
    expect(searchTerm("Pell")).toBe("Pell");
  });
});
