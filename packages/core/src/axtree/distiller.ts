export interface AxInputNode {
  role: string;
  name?: string;
  value?: string | number | boolean;
  description?: string;
  ignored?: boolean;
  hidden?: boolean;
  backendDOMNodeId?: number;
  focused?: boolean;
  disabled?: boolean;
  checked?: boolean | "mixed";
  expanded?: boolean;
  children?: AxInputNode[];
}

export interface DistilledNode {
  uid: string;
  role: string;
  name?: string;
  value?: string | number | boolean;
  description?: string;
  backendDOMNodeId?: number;
  focused?: boolean;
  disabled?: boolean;
  checked?: boolean | "mixed";
  expanded?: boolean;
  synthetic?: boolean;
  collapsedCount?: number;
  children: DistilledNode[];
}

export interface AxSnapshot {
  generation: number;
  nodeCount: number;
  truncated: boolean;
  roots: DistilledNode[];
}

export interface AxSnapshotDiff {
  fromGeneration: number;
  toGeneration: number;
  added: DistilledNode[];
  removed: DistilledNode[];
  changed: Array<{ before: DistilledNode; after: DistilledNode }>;
}

export interface UidFingerprint {
  role: string;
  name?: string;
  backendDOMNodeId?: number;
}

export interface DistillOptions {
  maxNodes?: number;
  maxRepeatSiblings?: number;
}

interface NormalizedNode {
  role: string;
  name?: string;
  value?: string | number | boolean;
  description?: string;
  backendDOMNodeId?: number;
  focused?: boolean;
  disabled?: boolean;
  checked?: boolean | "mixed";
  expanded?: boolean;
  synthetic?: boolean;
  collapsedCount?: number;
  children: NormalizedNode[];
}

const WRAPPER_ROLES = new Set(["generic", "none", "presentation"]);

const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "combobox",
  "checkbox",
  "radio",
  "switch",
  "slider",
  "spinbutton",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "tab",
  "treeitem",
  "listbox",
]);

function hasSemanticContent(node: AxInputNode): boolean {
  const role = node.role.trim().toLowerCase();
  if (INTERACTIVE_ROLES.has(role)) return true;
  if (node.name !== undefined && node.name.trim().length > 0) return true;
  if (node.value !== undefined && String(node.value).length > 0) return true;
  if (node.description !== undefined && node.description.trim().length > 0) return true;
  if (node.focused || node.disabled || node.checked !== undefined || node.expanded !== undefined) {
    return true;
  }
  return false;
}

function collapseRepeatedSiblings(
  siblings: NormalizedNode[],
  maxRepeatSiblings: number,
): NormalizedNode[] {
  if (maxRepeatSiblings <= 0 || siblings.length <= maxRepeatSiblings) {
    return siblings;
  }

  const out: NormalizedNode[] = [];
  let i = 0;

  while (i < siblings.length) {
    const current = siblings[i];
    if (!current) {
      i += 1;
      continue;
    }
    const sig = `${current.role}\0${current.children.length}`;
    let runEnd = i + 1;
    while (runEnd < siblings.length) {
      const candidate = siblings[runEnd];
      if (!candidate) break;
      if (`${candidate.role}\0${candidate.children.length}` !== sig) break;
      runEnd += 1;
    }

    const runLength = runEnd - i;
    if (runLength > maxRepeatSiblings) {
      for (let k = 0; k < maxRepeatSiblings; k += 1) {
        const kept = siblings[i + k];
        if (kept) out.push(kept);
      }
      const collapsedCount = runLength - maxRepeatSiblings;
      out.push({
        role: "summary",
        name: `... (+${collapsedCount} similar items)`,
        synthetic: true,
        collapsedCount,
        children: [],
      });
    } else {
      for (let k = i; k < runEnd; k += 1) {
        const kept = siblings[k];
        if (kept) out.push(kept);
      }
    }

    i = runEnd;
  }

  return out;
}

function normalizeNode(node: AxInputNode, maxRepeatSiblings: number): NormalizedNode[] {
  if (node.hidden || node.ignored) {
    return [];
  }

  const role = node.role.trim().toLowerCase();
  const normalizedChildren: NormalizedNode[] = [];
  for (const child of node.children ?? []) {
    normalizedChildren.push(...normalizeNode(child, maxRepeatSiblings));
  }
  const collapsedChildren = collapseRepeatedSiblings(normalizedChildren, maxRepeatSiblings);

  if (WRAPPER_ROLES.has(role) && !hasSemanticContent(node)) {
    return collapsedChildren;
  }

  const result: NormalizedNode = {
    role: node.role,
    children: collapsedChildren,
  };
  if (node.name !== undefined) result.name = node.name;
  if (node.value !== undefined) result.value = node.value;
  if (node.description !== undefined) result.description = node.description;
  if (node.backendDOMNodeId !== undefined) result.backendDOMNodeId = node.backendDOMNodeId;
  if (node.focused !== undefined) result.focused = node.focused;
  if (node.disabled !== undefined) result.disabled = node.disabled;
  if (node.checked !== undefined) result.checked = node.checked;
  if (node.expanded !== undefined) result.expanded = node.expanded;

  return [result];
}

function escapeLabel(raw: string): string {
  return raw.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ");
}

export class AxTreeDistiller {
  private generation = 0;
  private fingerprints = new Map<string, UidFingerprint>();

  getGeneration(): number {
    return this.generation;
  }

  resolveUid(uid: string): UidFingerprint | undefined {
    const fp = this.fingerprints.get(uid);
    if (!fp) return undefined;
    return { ...fp };
  }

  distill(roots: AxInputNode[], options: DistillOptions = {}): AxSnapshot {
    const maxNodes = options.maxNodes ?? 300;
    const maxRepeatSiblings = options.maxRepeatSiblings ?? 8;

    this.generation += 1;
    this.fingerprints = new Map<string, UidFingerprint>();

    const normalizedRoots: NormalizedNode[] = [];
    for (const root of roots) {
      normalizedRoots.push(...normalizeNode(root, maxRepeatSiblings));
    }
    const collapsedRoots = collapseRepeatedSiblings(normalizedRoots, maxRepeatSiblings);

    let uidCounter = 0;
    let nodeCount = 0;
    let truncated = false;

    const materialize = (nodes: NormalizedNode[]): DistilledNode[] => {
      const out: DistilledNode[] = [];
      for (const n of nodes) {
        if (nodeCount >= maxNodes) {
          truncated = true;
          break;
        }
        uidCounter += 1;
        nodeCount += 1;
        const uid = `e${uidCounter}`;

        const distilled: DistilledNode = {
          uid,
          role: n.role,
          children: [],
        };
        if (n.name !== undefined) distilled.name = n.name;
        if (n.value !== undefined) distilled.value = n.value;
        if (n.description !== undefined) distilled.description = n.description;
        if (n.backendDOMNodeId !== undefined) distilled.backendDOMNodeId = n.backendDOMNodeId;
        if (n.focused !== undefined) distilled.focused = n.focused;
        if (n.disabled !== undefined) distilled.disabled = n.disabled;
        if (n.checked !== undefined) distilled.checked = n.checked;
        if (n.expanded !== undefined) distilled.expanded = n.expanded;
        if (n.synthetic !== undefined) distilled.synthetic = n.synthetic;
        if (n.collapsedCount !== undefined) distilled.collapsedCount = n.collapsedCount;

        if (!n.synthetic) {
          const fp: UidFingerprint = { role: n.role };
          if (n.name !== undefined) fp.name = n.name;
          if (n.backendDOMNodeId !== undefined) fp.backendDOMNodeId = n.backendDOMNodeId;
          this.fingerprints.set(uid, fp);
        }

        if (n.children.length > 0) {
          if (nodeCount >= maxNodes) {
            truncated = true;
          } else {
            distilled.children = materialize(n.children);
          }
        }

        out.push(distilled);
      }
      return out;
    };

    const distilledRoots = materialize(collapsedRoots);

    return {
      generation: this.generation,
      nodeCount,
      truncated,
      roots: distilledRoots,
    };
  }

  formatText(snapshot: AxSnapshot): string {
    const lines: string[] = [];

    const visit = (nodes: DistilledNode[], depth: number): void => {
      const indent = "  ".repeat(depth);
      for (const node of nodes) {
        if (node.synthetic) {
          lines.push(`${indent}${node.name ?? `... (+${node.collapsedCount ?? 0} similar items)`}`);
          continue;
        }
        const parts: string[] = [`${node.uid} ${node.role}`];
        if (node.name !== undefined && node.name.length > 0) {
          parts.push(`"${escapeLabel(node.name)}"`);
        }
        if (node.value !== undefined) {
          parts.push(`value="${escapeLabel(String(node.value))}"`);
        }
        if (node.disabled) parts.push("[disabled]");
        if (node.focused) parts.push("[focused]");
        if (node.checked === true) parts.push("[checked]");
        if (node.checked === "mixed") parts.push("[checked=mixed]");
        if (node.expanded === true) parts.push("[expanded]");
        lines.push(`${indent}${parts.join(" ")}`);
        if (node.children.length > 0) {
          visit(node.children, depth + 1);
        }
      }
    };

    visit(snapshot.roots, 0);
    if (snapshot.truncated) {
      lines.push("# truncated");
    }
    return lines.join("\n");
  }
}

interface FlatEntry {
  node: DistilledNode;
  pathKey: string;
}

function flattenSnapshot(snapshot: AxSnapshot): FlatEntry[] {
  const out: FlatEntry[] = [];

  const visit = (nodes: DistilledNode[], parentPath: string): void => {
    const siblingCounts = new Map<string, number>();
    for (const node of nodes) {
      if (node.synthetic) continue;
      const segBase = `${node.role}:${node.name ?? ""}`;
      const occ = siblingCounts.get(segBase) ?? 0;
      siblingCounts.set(segBase, occ + 1);
      const pathKey = parentPath ? `${parentPath}/${segBase}[${occ}]` : `${segBase}[${occ}]`;
      out.push({ node, pathKey });
      if (node.children.length > 0) {
        visit(node.children, pathKey);
      }
    }
  };

  visit(snapshot.roots, "");
  return out;
}

function nodesEqual(a: DistilledNode, b: DistilledNode): boolean {
  return (
    a.role === b.role &&
    a.name === b.name &&
    a.value === b.value &&
    a.description === b.description &&
    a.focused === b.focused &&
    a.disabled === b.disabled &&
    a.checked === b.checked &&
    a.expanded === b.expanded
  );
}

export function diffSnapshots(prev: AxSnapshot, next: AxSnapshot): AxSnapshotDiff {
  const prevEntries = flattenSnapshot(prev);
  const nextEntries = flattenSnapshot(next);

  const prevByDomId = new Map<number, FlatEntry>();
  const prevByPath = new Map<string, FlatEntry>();
  for (const entry of prevEntries) {
    if (entry.node.backendDOMNodeId !== undefined) {
      prevByDomId.set(entry.node.backendDOMNodeId, entry);
    }
    prevByPath.set(entry.pathKey, entry);
  }

  const matchedPrev = new Set<FlatEntry>();
  const added: DistilledNode[] = [];
  const changed: Array<{ before: DistilledNode; after: DistilledNode }> = [];

  for (const nextEntry of nextEntries) {
    let match: FlatEntry | undefined;
    if (nextEntry.node.backendDOMNodeId !== undefined) {
      const candidate = prevByDomId.get(nextEntry.node.backendDOMNodeId);
      if (candidate && !matchedPrev.has(candidate)) {
        match = candidate;
      }
    }
    if (!match) {
      const candidate = prevByPath.get(nextEntry.pathKey);
      if (candidate && !matchedPrev.has(candidate)) {
        match = candidate;
      }
    }

    if (!match) {
      added.push(nextEntry.node);
    } else {
      matchedPrev.add(match);
      if (!nodesEqual(match.node, nextEntry.node)) {
        changed.push({ before: match.node, after: nextEntry.node });
      }
    }
  }

  const removed: DistilledNode[] = [];
  for (const prevEntry of prevEntries) {
    if (!matchedPrev.has(prevEntry)) {
      removed.push(prevEntry.node);
    }
  }

  return {
    fromGeneration: prev.generation,
    toGeneration: next.generation,
    added,
    removed,
    changed,
  };
}
