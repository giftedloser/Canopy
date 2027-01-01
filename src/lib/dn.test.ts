import { describe, expect, it } from "vitest";
import { dnName, folderPath, isWithin, ownPath, parentDn, splitDn } from "./dn";

const jane = "CN=Doe\\, Jane,OU=Sales,OU=Staff,DC=lakeside,DC=example";

describe("distinguished names", () => {
  it("keeps an escaped comma inside the name", () => {
    expect(splitDn(jane)).toHaveLength(5);
    expect(dnName(jane)).toBe("Doe, Jane");
    expect(parentDn(jane)).toBe("OU=Sales,OU=Staff,DC=lakeside,DC=example");
  });
  it("reads hex escapes as UTF-8", () => {
    expect(dnName("CN=Ren\\C3\\A9e,DC=x")).toBe("Ren\u00e9e");
    expect(dnName("CN=a\\2Cb,DC=x")).toBe("a,b");
  });
  it("shows folders outermost first", () => {
    expect(folderPath(jane)).toBe("Staff / Sales");
    expect(ownPath("OU=Sales,OU=Staff,DC=lakeside,DC=example")).toBe("Staff / Sales");
    expect(folderPath("CN=x,DC=lakeside,DC=example")).toBe("Top of the domain");
  });
  it("matches whole folders only", () => {
    expect(isWithin(jane, "ou=staff,dc=lakeside,dc=example")).toBe(true);
    expect(isWithin("OU=NotStaff,DC=lakeside", "OU=Staff,DC=lakeside")).toBe(false);
  });
  it("copes with nothing", () => {
    expect(dnName(null)).toBe("");
    expect(parentDn(undefined)).toBeNull();
  });
});
