import { describe, expect, it } from "vitest";
import { isQuick } from "./refresh";

describe("what the background check asks for again", () => {
  it("covers the lists and the reports answered from memory", () => {
    expect(isQuick(["users-snapshot", "", 1])).toBe(true);
    expect(isQuick(["report", "locked_accounts", []])).toBe(true);
  });
  it("leaves out the slow reports and the open record", () => {
    expect(isQuick(["report", "privileged_accounts", []])).toBe(false);
    expect(isQuick(["user", "ari.alder"])).toBe(false);
  });
});
