import { parentDn } from "@/lib/dn";

export interface FlatOu {
  dn: string;
  name: string;
  canonical?: string;
}

export interface OuTreeNode {
  dn: string;
  name: string;
  children: OuTreeNode[];
}

/**
 * Build a nested tree from a flat list of OUs.
 * Each OU's parent is derived by stripping the first "OU=..." or "CN=..." segment from its DN.
 */
export function buildOuTree(flatOus: FlatOu[]): OuTreeNode[] {
  const nodeMap = new Map<string, OuTreeNode>();

  // Create nodes
  for (const ou of flatOus) {
    nodeMap.set(ou.dn.toLowerCase(), {
      dn: ou.dn,
      name: ou.name,
      children: [],
    });
  }

  const roots: OuTreeNode[] = [];

  for (const ou of flatOus) {
    const node = nodeMap.get(ou.dn.toLowerCase())!;
    const above = parentDn(ou.dn);
    const parentNode = above ? nodeMap.get(above.toLowerCase()) : undefined;

    if (parentNode) {
      parentNode.children.push(node);
    } else {
      roots.push(node);
    }
  }

  // Sort children alphabetically
  const sortChildren = (nodes: OuTreeNode[]) => {
    nodes.sort((a, b) => a.name.localeCompare(b.name));
    for (const n of nodes) sortChildren(n.children);
  };
  sortChildren(roots);

  return roots;
}

/** The picked folders that are not in the tree: renamed or deleted in AD since. */
export function missingFolders(picked: Iterable<string>, folders: FlatOu[]): string[] {
  const known = new Set(folders.map((ou) => ou.dn.toLowerCase()));
  return [...picked].filter((dn) => !known.has(dn.toLowerCase()));
}

/** Every folder in the tree whose name or path matches, with the folders above it. */
export function filterTree(nodes: OuTreeNode[], term: string): OuTreeNode[] {
  const wanted = term.trim().toLowerCase();
  if (!wanted) return nodes;
  return nodes.flatMap((node) => {
    if (node.name.toLowerCase().includes(wanted)) return [node];
    const children = filterTree(node.children, term);
    return children.length ? [{ ...node, children }] : [];
  });
}
