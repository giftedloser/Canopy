import { useCallback, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { Sort } from "@/components/shared/data-table";
import { readPref, writePref } from "@/lib/prefs";

const SIZE_KEY = "canopy.page-size";

/** Search, sort, page and the open row, shared by the three list pages. */
export function useListState(defaultSort: string) {
  const [params, setParams] = useSearchParams();
  const [search, setSearchText] = useState("");
  const [sort, setSortState] = useState<Sort>({ by: defaultSort, dir: "asc" });
  const [page, setPage] = useState(1);
  const [pageSize, setSize] = useState(() => {
    const saved = Number(readPref(SIZE_KEY));
    return [50, 100, 200].includes(saved) ? saved : 100;
  });

  const setParam = useCallback(
    (key: string, value: string | null) =>
      setParams(
        (now) => {
          const next = new URLSearchParams(now);
          if (value) next.set(key, value);
          else next.delete(key);
          return next;
        },
        { replace: true }
      ),
    [setParams]
  );

  return {
    search,
    sort,
    page,
    pageSize,
    selected: params.get("select"),
    param: (key: string) => params.get(key),
    setParam: useCallback(
      (key: string, value: string | null) => {
        setPage(1);
        setParam(key, value);
      },
      [setParam]
    ),
    setSearch: useCallback((value: string) => {
      setSearchText(value);
      setPage(1);
    }, []),
    setSort: useCallback((value: Sort) => {
      setSortState(value);
      setPage(1);
    }, []),
    setPage,
    setPageSize: useCallback((size: number) => {
      setSize(size);
      setPage(1);
      writePref(SIZE_KEY, String(size));
    }, []),
    select: useCallback((id: string | null) => setParam("select", id), [setParam]),
    close: useCallback(() => setParam("select", null), [setParam]),
  };
}
