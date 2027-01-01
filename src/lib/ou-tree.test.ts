import { expect, it } from "vitest";
import { missingFolders } from "./ou-tree";

it("finds picked folders that AD no longer has", () => {
  const folders = [{ dn: "OU=Sales,DC=lakeside,DC=example", name: "Sales" }];
  expect(missingFolders(["ou=sales,DC=lakeside,DC=example", "OU=Old,DC=lakeside,DC=example"], folders)).toEqual(["OU=Old,DC=lakeside,DC=example"]);
});
