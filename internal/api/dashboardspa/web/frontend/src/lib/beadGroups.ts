import type { SupervisorBead } from '../supervisor/beadReads';

// Dependency groups for the 카드 tab (ca-l7x0z). The tab no longer shows a
// status board: it lists one row per group of beads joined by dependencies
// (a workflow and its step beads, usually), and expanding a row draws that
// group's whole dependency graph. Beads with no dependency at all go to one
// trailing 「따로 있는 비즈」 row.
//
// Pure structure only: union-find over supervisor-provided `needs`,
// `dependencies[]`, and the `pc.root_bead_id` / `inbox.workflow` metadata
// links. No scoring, no stage folding — every bead stays one box.

/** Metadata naming the workflow root a step bead belongs to. */
export const ROOT_META_KEY = 'pc.root_bead_id';
/** Metadata on a request card naming the workflow that carries it. */
export const WORKFLOW_META_KEY = 'inbox.workflow';
/** Metadata marking a workflow root bead. */
const KIND_META_KEY = 'pc.kind';

/** Edge kinds that order work (drawn solid, used for left→right layering). */
const BLOCKING_KINDS: ReadonlySet<string> = new Set([
  'needs',
  'blocks',
  'conditional-blocks',
  'waits-for',
  'parent-child',
]);

export function isBlockingKind(kind: string): boolean {
  return BLOCKING_KINDS.has(kind);
}

/** One drawn dependency: `from` comes first, `to` depends on it via `kind`. */
export interface GroupEdge {
  from: string;
  to: string;
  kind: string;
}

export interface BeadGroup {
  /** Stable key (the root id when known, else the smallest member id). */
  key: string;
  /** Workflow root id the members point at, when any member names one. */
  rootId: string | null;
  /** The request card whose `inbox.workflow` names a member, if loaded. */
  request: SupervisorBead | null;
  /** Member beads (request card excluded), in input order. */
  beads: SupervisorBead[];
  /** In-progress members worth naming on the row (workflow root left out). */
  inProgress: SupervisorBead[];
  /** Title shown on the row. */
  title: string;
  /** Id shown before the title. */
  titleId: string;
  /** Newest updated_at/created_at among members, for ordering. */
  latest: string;
}

export interface BeadGrouping {
  groups: BeadGroup[];
  /** Beads with no dependency and no group link at all. */
  loose: SupervisorBead[];
}

/** Upstream ids a bead points at, with the edge kind (needs first, deduped). */
export function depLinks(bead: SupervisorBead): ReadonlyArray<{ id: string; kind: string }> {
  const seen = new Set<string>();
  const out: { id: string; kind: string }[] = [];
  for (const id of bead.needs ?? []) {
    if (id.length === 0 || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, kind: 'needs' });
  }
  for (const dep of bead.dependencies ?? []) {
    const id = dep.depends_on_id;
    if (id.length === 0 || seen.has(id) || id === bead.id) continue;
    seen.add(id);
    out.push({ id, kind: dep.type });
  }
  return out;
}

function meta(bead: SupervisorBead, key: string): string {
  const value = bead.metadata?.[key];
  return typeof value === 'string' ? value.trim() : '';
}

function isWorkflowRoot(bead: SupervisorBead): boolean {
  return meta(bead, KIND_META_KEY) === 'workflow';
}

function stamp(bead: SupervisorBead): string {
  return bead.updated_at ?? bead.created_at ?? '';
}

class UnionFind {
  private parent = new Map<string, string>();

  find(id: string): string {
    let root = id;
    for (;;) {
      const next = this.parent.get(root);
      if (next === undefined || next === root) break;
      root = next;
    }
    // Path compression.
    let cur = id;
    while (cur !== root) {
      const next = this.parent.get(cur) ?? root;
      this.parent.set(cur, root);
      cur = next;
    }
    if (!this.parent.has(root)) this.parent.set(root, root);
    return root;
  }

  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    // Keep the lexically smaller id as the representative (deterministic).
    if (ra < rb) this.parent.set(rb, ra);
    else this.parent.set(ra, rb);
  }
}

/**
 * Split beads into dependency groups plus the loose remainder.
 *
 * Two beads share a group when a dependency joins them (directly or through
 * an id outside the list, e.g. a closed workflow root), or when they name the
 * same `pc.root_bead_id`. A request card whose `inbox.workflow` names a group
 * member becomes that group's title instead of a loose bead.
 */
export function groupBeads(beads: readonly SupervisorBead[]): BeadGrouping {
  const uf = new UnionFind();
  const linked = new Set<string>();

  for (const bead of beads) {
    uf.find(bead.id);
    for (const { id } of depLinks(bead)) {
      uf.union(bead.id, id);
      linked.add(bead.id);
      linked.add(id);
    }
    const root = meta(bead, ROOT_META_KEY);
    if (root.length > 0 && root !== bead.id) {
      uf.union(bead.id, root);
      linked.add(bead.id);
      linked.add(root);
    }
  }

  // Request cards: attach to the workflow they name when that workflow is a
  // group here. They are the group's title, not a node.
  const requestOf = new Map<string, SupervisorBead>();
  const requestIds = new Set<string>();
  for (const bead of beads) {
    const workflow = meta(bead, WORKFLOW_META_KEY);
    if (workflow.length === 0 || linked.has(bead.id)) continue;
    if (!linked.has(workflow)) continue;
    const key = uf.find(workflow);
    if (!requestOf.has(key)) requestOf.set(key, bead);
    requestIds.add(bead.id);
  }

  const members = new Map<string, SupervisorBead[]>();
  const loose: SupervisorBead[] = [];
  for (const bead of beads) {
    if (requestIds.has(bead.id)) continue;
    if (!linked.has(bead.id)) {
      loose.push(bead);
      continue;
    }
    const key = uf.find(bead.id);
    const list = members.get(key);
    if (list) list.push(bead);
    else members.set(key, [bead]);
  }
  // A request whose group has no loaded member (cannot happen once the
  // workflow is linked, but stay honest): show it loose rather than drop it.
  for (const [key, request] of requestOf) {
    if (!members.has(key)) loose.push(request);
  }

  const groups: BeadGroup[] = [];
  for (const [key, list] of members) {
    const rootCounts = new Map<string, number>();
    for (const bead of list) {
      const root = meta(bead, ROOT_META_KEY);
      if (root.length > 0) rootCounts.set(root, (rootCounts.get(root) ?? 0) + 1);
    }
    let rootId: string | null = null;
    let best = 0;
    for (const [root, n] of rootCounts) {
      if (n > best || (n === best && rootId !== null && root < rootId)) {
        rootId = root;
        best = n;
      }
    }
    if (rootId === null) {
      const root = list.find(isWorkflowRoot);
      if (root) rootId = root.id;
    }
    const request = requestOf.get(key) ?? null;
    const inProgressAll = list.filter((b) => b.status === 'in_progress');
    const steps = inProgressAll.filter((b) => !isWorkflowRoot(b) && b.id !== rootId);
    const inProgress = steps.length > 0 ? steps : inProgressAll;
    const titleBead =
      request ??
      list.find((b) => b.id === rootId && !isGenericRootTitle(b)) ??
      inProgress[0] ??
      [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
    const latest = [...list, ...(request ? [request] : [])]
      .map(stamp)
      .reduce((a, b) => (a > b ? a : b), '');
    groups.push({
      key: rootId ?? key,
      rootId,
      request,
      beads: list,
      inProgress,
      title: titleBead?.title ?? key,
      titleId: titleBead?.id ?? key,
      latest,
    });
  }

  // Groups with in-progress work first, then the most recently touched.
  groups.sort((a, b) => {
    const ia = a.inProgress.length > 0 ? 0 : 1;
    const ib = b.inProgress.length > 0 ? 0 : 1;
    if (ia !== ib) return ia - ib;
    if (a.latest !== b.latest) return a.latest > b.latest ? -1 : 1;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });

  return { groups, loose };
}

/** A workflow root's title is its formula name (e.g. `inbox-card`) — not a useful row title. */
function isGenericRootTitle(bead: SupervisorBead): boolean {
  return isWorkflowRoot(bead);
}

export interface GroupLayout {
  /** Columns left→right; each column lists bead ids top→bottom. */
  layers: string[][];
  /** Every dependency between two drawn beads. */
  edges: GroupEdge[];
}

/**
 * Lay one group out as columns. A bead sits one column right of the furthest
 * bead it waits on (blocking kinds only — `tracks` and other soft links are
 * drawn but do not push columns, so a workflow root stays leftmost). Order
 * inside a column follows the average row of its neighbours (a few sweeps),
 * which keeps most arrows short and uncrossed.
 */
export function layoutGroup(beads: readonly SupervisorBead[]): GroupLayout {
  const ids = beads.map((b) => b.id);
  const present = new Set(ids);
  const edges: GroupEdge[] = [];
  const upstream = new Map<string, string[]>();
  for (const bead of beads) {
    for (const { id, kind } of depLinks(bead)) {
      if (!present.has(id)) continue;
      edges.push({ from: id, to: bead.id, kind });
      if (isBlockingKind(kind)) {
        const list = upstream.get(bead.id);
        if (list) list.push(id);
        else upstream.set(bead.id, [id]);
      }
    }
  }

  // Longest-path layering, cycle-safe (a back edge is ignored).
  const layerOf = new Map<string, number>();
  const visiting = new Set<string>();
  const depth = (id: string): number => {
    const known = layerOf.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let layer = 0;
    for (const up of upstream.get(id) ?? []) {
      if (visiting.has(up)) continue;
      layer = Math.max(layer, depth(up) + 1);
    }
    visiting.delete(id);
    layerOf.set(id, layer);
    return layer;
  };
  for (const id of ids) depth(id);

  const count = ids.length === 0 ? 0 : Math.max(...ids.map((id) => layerOf.get(id) ?? 0)) + 1;
  const layers: string[][] = Array.from({ length: count }, () => []);
  const sorted = [...beads].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const bead of sorted) layers[layerOf.get(bead.id) ?? 0]?.push(bead.id);

  // Barycenter sweeps over all drawn edges between different columns.
  const neighbours = new Map<string, string[]>();
  for (const edge of edges) {
    if ((layerOf.get(edge.from) ?? 0) === (layerOf.get(edge.to) ?? 0)) continue;
    for (const [a, b] of [
      [edge.from, edge.to],
      [edge.to, edge.from],
    ] as const) {
      const list = neighbours.get(a);
      if (list) list.push(b);
      else neighbours.set(a, [b]);
    }
  }
  const rowOf = new Map<string, number>();
  const index = () => {
    for (const layer of layers) layer.forEach((id, i) => rowOf.set(id, i));
  };
  index();
  for (let sweep = 0; sweep < 4; sweep++) {
    for (const layer of layers) {
      const score = new Map<string, number>();
      for (const id of layer) {
        const rows = (neighbours.get(id) ?? [])
          .map((n) => rowOf.get(n))
          .filter((r): r is number => r !== undefined);
        score.set(
          id,
          rows.length === 0 ? (rowOf.get(id) ?? 0) : rows.reduce((a, b) => a + b, 0) / rows.length,
        );
      }
      layer.sort((a, b) => {
        const d = (score.get(a) ?? 0) - (score.get(b) ?? 0);
        if (d !== 0) return d;
        return (rowOf.get(a) ?? 0) - (rowOf.get(b) ?? 0);
      });
      layer.forEach((id, i) => rowOf.set(id, i));
    }
  }

  return { layers, edges };
}

/** Merge bead lists by id; later lists win (fresher full reads). */
export function mergeBeads(...lists: ReadonlyArray<readonly SupervisorBead[]>): SupervisorBead[] {
  const byId = new Map<string, SupervisorBead>();
  for (const list of lists) for (const bead of list) byId.set(bead.id, bead);
  return [...byId.values()];
}
