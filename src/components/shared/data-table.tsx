import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "lucide-react";
import { IconButton } from "@/components/ui/button";
import { PointMenu, type Action } from "@/components/ui/menu";
import { readPref, writePref } from "@/lib/prefs";
import { cn } from "@/lib/utils";

export interface Column<T> {
  key: string;
  label: string;
  /** Share of the width. Dragging a column edge changes it. */
  width: number;
  /** Narrowest useful size in pixels. */
  min?: number;
  /** Hidden when the table is narrower than this. */
  hideBelow?: number;
  sortable?: boolean;
  align?: "right";
  render: (row: T) => ReactNode;
}

export interface Sort {
  by: string;
  dir: "asc" | "desc";
}

interface Props<T> {
  id: string;
  label: string;
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  rowName: (row: T) => string;
  sort?: Sort;
  onSort?: (sort: Sort) => void;
  selected?: string | null;
  onOpen?: (row: T) => void;
  actions?: (row: T) => Action[];
  /** Old rows are on screen while new ones load. */
  stale?: boolean;
  empty: ReactNode;
  footer?: ReactNode;
}

function useWidths(id: string, columns: Column<unknown>[]) {
  const storageKey = `canopy.columns.${id}`;
  const [widths, setWidths] = useState<Record<string, number>>(() => {
    try {
      const saved = JSON.parse(readPref(storageKey, "{}"));
      return Object.fromEntries(Object.entries(saved).filter(([, w]) => typeof w === "number" && w > 0)) as Record<string, number>;
    } catch {
      return {};
    }
  });
  const widthOf = (column: Column<unknown>) => widths[column.key] ?? column.width;
  const save = (next: Record<string, number>) => {
    setWidths(next);
    writePref(storageKey, Object.keys(next).length ? JSON.stringify(next) : "");
  };
  return { widths, widthOf, save, columns };
}

export function DataTable<T>({
  id,
  label,
  columns,
  rows,
  rowKey,
  rowName,
  sort,
  onSort,
  selected,
  onOpen,
  actions,
  stale,
  empty,
  footer,
}: Props<T>) {
  const scroller = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLTableSectionElement>(null);
  const [room, setRoom] = useState(1200);
  const [cursor, setCursor] = useState(0);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; row: T } | null>(null);
  const { widthOf, widths, save } = useWidths(id, columns as Column<unknown>[]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setRoom(el.clientWidth));
    setRoom(el.clientWidth);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const shown = useMemo(() => columns.filter((c) => !c.hideBelow || room >= c.hideBelow), [columns, room]);
  const total = shown.reduce((sum, c) => sum + widthOf(c as Column<unknown>), 0);

  // A new page or search starts at the top.
  const first = rows?.[0] ? rowKey(rows[0]) : "";
  useEffect(() => {
    setCursor(0);
    scroller.current?.scrollTo({ top: 0 });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [first, sort?.by, sort?.dir]);

  const resize = (index: number, deltaPx: number, start: number[]) => {
    const per = total / (scroller.current?.clientWidth || 1);
    const min = (c: Column<T>) => (c.min ?? 90) * per;
    const pair = start[index] + start[index + 1];
    const left = Math.max(min(shown[index]), Math.min(pair - min(shown[index + 1]), start[index] + deltaPx * per));
    save({ ...widths, [shown[index].key]: left, [shown[index + 1].key]: pair - left });
  };
  const sizes = () => shown.map((c) => widthOf(c as Column<unknown>));

  const drag = (index: number) => (event: PointerEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const [x, start] = [event.clientX, sizes()];
    handle.setPointerCapture(event.pointerId);
    const move = (e: globalThis.PointerEvent) => resize(index, e.clientX - x, start);
    const stop = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  };

  const focusRow = useCallback((index: number) => {
    setCursor(index);
    (body.current?.children[index] as HTMLElement | undefined)?.focus();
  }, []);

  const onRowKey = (event: KeyboardEvent<HTMLTableRowElement>, row: T, index: number) => {
    if (event.target !== event.currentTarget || !rows) return;
    const last = rows.length - 1;
    const moves: Record<string, number> = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      PageDown: index + 10,
      PageUp: index - 10,
      Home: 0,
      End: last,
    };
    if (event.key in moves) {
      event.preventDefault();
      focusRow(Math.max(0, Math.min(last, moves[event.key])));
    } else if ((event.key === "Enter" || event.key === " ") && onOpen) {
      event.preventDefault();
      onOpen(row);
    } else if (actions && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
      event.preventDefault();
      const box = event.currentTarget.getBoundingClientRect();
      setMenu({ at: { x: box.left + 40, y: box.bottom - 8 }, row });
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-gutter:stable]">
        <table aria-label={label} aria-busy={!rows || stale} className="w-full table-fixed border-separate border-spacing-0">
          <colgroup>
            {shown.map((c) => (
              <col key={c.key} style={{ width: `${(widthOf(c as Column<unknown>) / total) * 100}%` }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {shown.map((c, i) => {
                const on = sort?.by === c.key;
                const Arrow = sort?.dir === "desc" ? ArrowDown : ArrowUp;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={on ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined}
                    className={cn("sticky top-0 z-10 h-10 border-b border-line-strong bg-page p-0 text-sm font-medium text-soft", c.align === "right" ? "text-right" : "text-left")}
                  >
                    {c.sortable && onSort ? (
                      <button
                        type="button"
                        onClick={() => onSort({ by: c.key, dir: on && sort!.dir === "asc" ? "desc" : "asc" })}
                        className={cn(
                          "inline-flex h-9 max-w-full items-center gap-1.5 rounded-sm pr-3 transition-colors duration-150 hover:text-ink focus-visible:-outline-offset-2",
                          i === 0 && "pl-3",
                          on && "font-semibold text-ink"
                        )}
                      >
                        <span className="truncate">{c.label}</span>
                        {on && <Arrow aria-hidden size={14} />}
                      </button>
                    ) : (
                      <span className={cn("block truncate pr-3", i === 0 && "pl-3")}>{c.label}</span>
                    )}
                    {i < shown.length - 1 && (
                      <span
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={`Width of ${c.label}`}
                        tabIndex={-1}
                        onPointerDown={drag(i)}
                        onDoubleClick={() => save({})}
                        className="group absolute inset-y-0 right-0 z-10 w-3 cursor-col-resize touch-none"
                      >
                        <span className="absolute inset-y-2.5 right-1.5 w-px bg-line-strong opacity-0 transition-opacity group-hover:opacity-100" />
                      </span>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody ref={body} className={cn("transition-opacity duration-150", stale && "opacity-55")}>
            {!rows
              ? Array.from({ length: 12 }, (_, r) => (
                  <tr key={r} aria-hidden>
                    {shown.map((c, i) => (
                      // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- an empty placeholder, hidden from readers
                      <td key={c.key} className={cn("h-11 border-b border-line pr-3", i === 0 && "pl-3")}>
                        <div className="bone h-3.5" style={{ width: `${38 + ((r * 17 + i * 31) % 45)}%`, animationDelay: `${r * 60}ms` }} />
                      </td>
                    ))}
                  </tr>
                ))
              : rows.map((row, index) => {
                  const key = rowKey(row);
                  const on = selected != null && key.toLowerCase() === selected.toLowerCase();
                  return (
                    <tr
                      key={key || index}
                      data-row={key}
                      tabIndex={index === Math.min(cursor, rows.length - 1) ? 0 : -1}
                      aria-selected={onOpen ? on : undefined}
                      onClick={
                        onOpen
                          ? () => {
                              setCursor(index);
                              onOpen(row);
                            }
                          : undefined
                      }
                      onContextMenu={
                        actions
                          ? (e) => {
                              e.preventDefault();
                              setMenu({ at: { x: e.clientX, y: e.clientY }, row });
                            }
                          : undefined
                      }
                      onKeyDown={(e) => onRowKey(e, row, index)}
                      className={cn("group/row focus-visible:-outline-offset-2", onOpen && "hover:bg-sunken", on && "bg-sunken", menu?.row === row && "bg-sunken")}
                    >
                      {shown.map((c, i) => (
                        <td
                          key={c.key}
                          className={cn(
                            "h-11 truncate border-b border-line pr-3",
                            i === 0 && "pl-3",
                            i === 0 && on && "shadow-[inset_3px_0_0_var(--accent)]",
                            c.align === "right" && "text-right"
                          )}
                        >
                          {c.render(row)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
          </tbody>
        </table>
        {rows?.length === 0 && empty}
      </div>
      {footer}
      {menu && actions && (
        <PointMenu
          at={menu.at}
          title={rowName(menu.row)}
          actions={actions(menu.row)}
          onClose={() => {
            const key = rowKey(menu.row);
            setMenu(null);
            // Give the keyboard back to the row, unless the action opened something.
            requestAnimationFrame(() => {
              if (!document.querySelector("[role=dialog]")) body.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
            });
          }}
        />
      )}
    </div>
  );
}

export const PAGE_SIZES = [50, 100, 200];

export function Pager({
  page,
  pageSize,
  total,
  pageCount,
  onPage,
  onPageSize,
}: {
  page: number;
  pageSize: number;
  total: number;
  pageCount: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}) {
  if (total <= pageSize && pageSize <= 100) return null;
  const from = (page - 1) * pageSize + 1;
  return (
    <nav aria-label="Pages" className="flex h-13 shrink-0 items-center gap-1 pl-3 text-sm text-soft">
      <span className="mr-auto">
        {from.toLocaleString()} to {Math.min(total, page * pageSize).toLocaleString()} of {total.toLocaleString()}
      </span>
      <label className="mr-3 flex items-center gap-2">
        Rows
        <select
          value={pageSize}
          onChange={(e) => onPageSize(Number(e.target.value))}
          className="h-8 rounded-md bg-transparent px-1.5 text-ink hover:bg-sunken"
        >
          {PAGE_SIZES.map((size) => (
            <option key={size} className="bg-surface">
              {size}
            </option>
          ))}
        </select>
      </label>
      <IconButton icon={ChevronLeft} label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)} />
      <span className="min-w-20 text-center">
        Page {page} of {Math.max(1, pageCount)}
      </span>
      <IconButton icon={ChevronRight} label="Next page" disabled={page >= pageCount} onClick={() => onPage(page + 1)} />
    </nav>
  );
}
