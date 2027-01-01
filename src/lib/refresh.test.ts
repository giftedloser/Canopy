import { onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { reportQuery } from "@/hooks/use-ad-reports";
import { runReport } from "@/lib/tauri-ad";
import { refreshAfter, refreshLists } from "./refresh";
import { REPORTS } from "./reports";

vi.mock("@/lib/tauri-ad", () => ({ runReport: vi.fn(async () => "[]") }));

it("asks again for lists and reports, and leaves the open record alone", () => {
  const client = new QueryClient();
  const keys = [["users-snapshot", "", 1], ["report", "locked_accounts", []], ["report", "privileged_accounts", []], ["user-detail", "ari.alder"]];
  keys.forEach((key) => client.setQueryData(key, []));
  refreshLists(client);
  expect(keys.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([true, true, true, false]);
});

/** Opens a report and counts how often it runs after that. */
async function open(id: string) {
  const client = new QueryClient();
  client.mount();
  const close = new QueryObserver(client, reportQuery(id, [])).subscribe(() => {});
  const settled = () => vi.waitFor(() => expect(client.isFetching()).toBe(0));
  await settled();
  vi.mocked(runReport).mockClear();
  const runs = async (work: () => void) => {
    vi.mocked(runReport).mockClear();
    work();
    await settled();
    return vi.mocked(runReport).mock.calls.length;
  };
  return { client, runs, end: () => (close(), client.unmount()) };
}

const back = () => (onlineManager.setOnline(false), onlineManager.setOnline(true));

it.each(REPORTS.filter((report) => report.live).map((report) => report.id))("%s runs only when asked", async (id) => {
  const { client, runs, end } = await open(id);
  expect(await runs(() => refreshLists(client))).toBe(0);
  expect(await runs(back)).toBe(0);
  expect(await runs(() => refreshAfter(client, "membership"))).toBe(1);
  expect(await runs(() => void client.invalidateQueries({ queryKey: ["report"] }))).toBe(1);
  end();
  // Marked as old, so opening it again runs it.
  refreshLists(client);
  expect(client.getQueryCache().find({ queryKey: ["report", id, []] })?.isStale()).toBe(true);
});

it("keeps a report from memory up to date by itself", async () => {
  const { client, runs, end } = await open("locked_accounts");
  expect(await runs(() => refreshLists(client))).toBe(1);
  end();
});
