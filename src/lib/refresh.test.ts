import { QueryClient } from "@tanstack/react-query";
import { expect, it } from "vitest";
import { refreshLists } from "./refresh";

it("asks again for lists and reports, and leaves the open record alone", () => {
  const client = new QueryClient();
  const keys = [["users-snapshot", "", 1], ["report", "privileged_accounts", []], ["user-detail", "ari.alder"]];
  keys.forEach((key) => client.setQueryData(key, []));
  refreshLists(client);
  expect(keys.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([true, true, false]);
});
