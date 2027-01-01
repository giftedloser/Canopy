import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { isWithin } from "@/lib/dn";
import type { OuTreeNode } from "@/lib/ou-tree";
import { cn } from "@/lib/utils";

/** A folder tree with the usual arrow keys. */
export function FolderTree({
  nodes,
  label,
  selected,
  onSelect,
  expandAll,
  before,
}: {
  nodes: OuTreeNode[];
  label: string;
  selected?: string | null;
  onSelect: (node: OuTreeNode) => void;
  /** Open everything, while a search is narrowing the tree. */
  expandAll?: boolean;
  before?: (node: OuTreeNode) => ReactNode;
}) {
  const root = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  // The top level starts open, and so does the way down to the selected folder.
  const isOpen = (node: OuTreeNode, depth: number) =>
    expandAll || (open[node.dn] ?? ((depth === 0 && nodes.length < 15) || (!!selected && selected !== node.dn && isWithin(selected, node.dn))));

  const onKeyDown = (event: KeyboardEvent, node: OuTreeNode, depth: number) => {
    if (event.target !== event.currentTarget) return;
    const items = [...root.current!.querySelectorAll<HTMLElement>("[role=treeitem]")];
    const index = items.indexOf(event.currentTarget as HTMLElement);
    const focus = (i: number) => items[Math.max(0, Math.min(items.length - 1, i))]?.focus();
    const expanded = node.children.length > 0 && isOpen(node, depth);
    switch (event.key) {
      case "ArrowDown": focus(index + 1); break;
      case "ArrowUp": focus(index - 1); break;
      case "Home": focus(0); break;
      case "End": focus(items.length - 1); break;
      case "ArrowRight":
        if (node.children.length && !expanded) setOpen({ ...open, [node.dn]: true });
        else if (expanded) focus(index + 1);
        break;
      case "ArrowLeft":
        if (expanded) setOpen({ ...open, [node.dn]: false });
        else for (let i = index - 1; i >= 0; i--) if (Number(items[i].ariaLevel) < depth + 1) { focus(i); break; }
        break;
      case "Enter": case " ": onSelect(node); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  // One row takes Tab. A search can hide the selected folder, so then it is the first.
  const showing = (list: OuTreeNode[], depth: number): boolean =>
    list.some((node) => node.dn === selected || (isOpen(node, depth) && showing(node.children, depth + 1)));
  const tabStop = selected && showing(nodes, 0) ? selected : nodes[0]?.dn;
  const render = (list: OuTreeNode[], depth: number): ReactNode =>
    list.map((node) => {
      const expanded = node.children.length > 0 && isOpen(node, depth);
      const on = selected === node.dn;
      return (
        <li key={node.dn} role="none">
          <div
            role="treeitem"
            aria-level={depth + 1}
            aria-expanded={node.children.length ? expanded : undefined}
            aria-selected={on}
            tabIndex={node.dn === tabStop ? 0 : -1}
            onClick={() => onSelect(node)}
            onKeyDown={(e) => onKeyDown(e, node, depth)}
            style={{ paddingLeft: 6 + depth * 20 }}
            className={cn(
              "flex h-9 items-center gap-1.5 rounded-md pr-3 focus-visible:-outline-offset-2",
              on ? "bg-primary font-semibold text-on-primary" : "hover:bg-sunken"
            )}
          >
            <button
              type="button"
              tabIndex={-1}
              aria-hidden
              onClick={(e) => {
                e.stopPropagation();
                if (node.children.length) setOpen({ ...open, [node.dn]: !expanded });
              }}
              className={cn("flex size-6 shrink-0 items-center justify-center", !node.children.length && "invisible")}
            >
              <ChevronRight size={15} className={cn("transition-transform duration-150", expanded && "rotate-90")} />
            </button>
            {before?.(node)}
            <span className="truncate" title={node.name}>{node.name}</span>
          </div>
          {expanded && <ul role="group">{render(node.children, depth + 1)}</ul>}
        </li>
      );
    });

  return (
    <ul ref={root} role="tree" aria-label={label}>
      {render(nodes, 0)}
    </ul>
  );
}
