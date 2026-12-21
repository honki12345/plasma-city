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
  /** Every run root of the group, the request's original run first. */
  rootIds: string[];
  /** The request card the row is titled by (the original of a continued request). */
  request: SupervisorBead | null;
  /** Every request card of the group: the original, then its continuations (`.2`). */
  requests: SupervisorBead[];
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
  /** The request is over (every request card closed; with no request, every bead). */
  done: boolean;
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

/** Metadata on a workflow root naming the input convoy that started it. */
export const CONVOY_META_KEY = 'pc.input_convoy_id';

function parentIds(bead: SupervisorBead): string[] {
  return (bead.dependencies ?? [])
    .filter((dep) => dep.type === 'parent-child' && dep.depends_on_id !== bead.id)
    .map((dep) => dep.depends_on_id);
}

/**
 * Split beads into request groups plus the loose remainder (ca-y1mxzx).
 *
 * Two beads share a group when a dependency joins them (directly or through
 * an id outside the list, e.g. a closed workflow root), or when they name the
 * same `pc.root_bead_id`. A request card — a bead naming its run in
 * `inbox.workflow`, or tracked by a run's input convoy (a continued `.2`
 * request has no `inbox.workflow`; only its convoy says which run carries it)
 * — joins the group of its run and becomes its title instead of a node. A
 * continued request (`<id>.2`, parent-child to `<id>`) is the same request,
 * so every run of one request lands in one group; `rootIds` lists those runs.
 *
 * `convoys` are the open `convoy` beads (the board list drops that type); when
 * omitted, a continued request's later run stays its own group.
 */
export function groupBeads(
  beads: readonly SupervisorBead[],
  convoys: readonly SupervisorBead[] = [],
): BeadGrouping {
  const uf = new UnionFind();
  const linked = new Set<string>();
  const byId = new Map(beads.map((bead) => [bead.id, bead]));
  const isMember = (bead: SupervisorBead) =>
    meta(bead, ROOT_META_KEY).length > 0 || isWorkflowRoot(bead);

  // Convoy id -> the request ids it tracks.
  const trackedBy = new Map<string, string[]>();
  for (const convoy of convoys) {
    const ids = (convoy.dependencies ?? [])
      .filter((dep) => dep.type === 'tracks')
      .map((dep) => dep.depends_on_id)
      .filter((id) => id.length > 0);
    if (ids.length > 0) trackedBy.set(convoy.id, ids);
  }
  const convoyTracked = new Set([...trackedBy.values()].flat());

  // Request cards: not a run member, and either naming a run or tracked by a
  // convoy. A parent/child of a request (the `.2` continuation and its
  // original) is part of the same request.
  const requestIds = new Set<string>();
  for (const bead of beads) {
    if (isMember(bead)) continue;
    if (meta(bead, WORKFLOW_META_KEY).length > 0 || convoyTracked.has(bead.id)) {
      requestIds.add(bead.id);
    }
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const bead of beads) {
      if (isMember(bead)) continue;
      for (const parentId of parentIds(bead)) {
        const parent = byId.get(parentId);
        if (requestIds.has(parentId) && !requestIds.has(bead.id)) {
          requestIds.add(bead.id);
          changed = true;
        }
        if (
          requestIds.has(bead.id) &&
          parent !== undefined &&
          !isMember(parent) &&
          !requestIds.has(parentId)
        ) {
          requestIds.add(parentId);
          changed = true;
        }
      }
    }
  }

  const join = (a: string, b: string) => {
    uf.union(a, b);
    linked.add(a);
    linked.add(b);
  };
  // Run roots a request is carried by (inbox.workflow, or its convoy's run).
  const runsOfRequest = new Map<string, string[]>();
  const addRun = (requestId: string, rootId: string) => {
    const list = runsOfRequest.get(requestId);
    if (list === undefined) runsOfRequest.set(requestId, [rootId]);
    else if (!list.includes(rootId)) list.push(rootId);
  };
  for (const bead of beads) {
    uf.find(bead.id);
    for (const { id } of depLinks(bead)) join(bead.id, id);
    const root = meta(bead, ROOT_META_KEY);
    if (root.length > 0 && root !== bead.id) join(bead.id, root);
    if (requestIds.has(bead.id)) {
      const workflow = meta(bead, WORKFLOW_META_KEY);
      if (workflow.length > 0) {
        join(bead.id, workflow);
        addRun(bead.id, workflow);
      }
    }
    const convoy = isWorkflowRoot(bead) ? meta(bead, CONVOY_META_KEY) : '';
    for (const requestId of trackedBy.get(convoy) ?? []) {
      if (!byId.has(requestId)) continue;
      join(bead.id, requestId);
      addRun(requestId, bead.id);
    }
  }

  const members = new Map<string, SupervisorBead[]>();
  const requestsOf = new Map<string, SupervisorBead[]>();
  const loose: SupervisorBead[] = [];
  const push = (map: Map<string, SupervisorBead[]>, key: string, bead: SupervisorBead) => {
    const list = map.get(key);
    if (list) list.push(bead);
    else map.set(key, [bead]);
  };
  for (const bead of beads) {
    if (requestIds.has(bead.id)) {
      push(requestsOf, uf.find(bead.id), bead);
      continue;
    }
    if (!linked.has(bead.id)) {
      loose.push(bead);
      continue;
    }
    push(members, uf.find(bead.id), bead);
  }

  const groups: BeadGroup[] = [];
  for (const key of new Set([...members.keys(), ...requestsOf.keys()])) {
    const list = members.get(key) ?? [];
    // Original request first (a `.2` continuation after the card it continues).
    const requests = [...(requestsOf.get(key) ?? [])].sort((a, b) => {
      const pa = parentIds(a).some((id) => requestIds.has(id)) ? 1 : 0;
      const pb = parentIds(b).some((id) => requestIds.has(id)) ? 1 : 0;
      if (pa !== pb) return pa - pb;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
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
    // Every run of the group: the request's runs in request order, then any
    // other root the members name (most members first).
    const rootIds: string[] = [];
    const addRoot = (id: string) => {
      if (id.length > 0 && !rootIds.includes(id)) rootIds.push(id);
    };
    for (const request of requests)
      for (const id of runsOfRequest.get(request.id) ?? []) addRoot(id);
    for (const [id] of [...rootCounts].sort((a, b) => b[1] - a[1])) addRoot(id);
    for (const bead of list) if (isWorkflowRoot(bead)) addRoot(bead.id);
    if (rootId === null) rootId = rootIds[0] ?? null;
    if (rootId !== null) addRoot(rootId);

    const request = requests[0] ?? null;
    const inProgressAll = list.filter((b) => b.status === 'in_progress');
    const steps = inProgressAll.filter((b) => !isWorkflowRoot(b) && !rootIds.includes(b.id));
    const inProgress = steps.length > 0 ? steps : inProgressAll;
    const titleBead =
      request ??
      list.find((b) => b.id === rootId && !isGenericRootTitle(b)) ??
      inProgress[0] ??
      [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
    const latest = [...list, ...requests].map(stamp).reduce((a, b) => (a > b ? a : b), '');
    // A request is over when every card of it is closed; a group with no
    // request card is over when all its beads are.
    const done =
      requests.length > 0
        ? requests.every((b) => b.status === 'closed')
        : list.every((b) => b.status === 'closed');
    groups.push({
      key: rootId ?? key,
      rootId,
      rootIds,
      request,
      requests,
      beads: list,
      inProgress,
      title: titleBead?.title ?? key,
      titleId: titleBead?.id ?? key,
      latest,
      done,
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

/**
 * The group a bead belongs to: by its own id (member or request card), else by
 * the run root it names (a decision step outside the board list). Null when
 * the bead is in no group.
 */
export function groupKeyIndex(
  groups: readonly BeadGroup[],
): (bead: { id: string; metadata?: Record<string, string> | null }) => string | null {
  const byId = new Map<string, string>();
  for (const group of groups) {
    for (const bead of [...group.requests, ...group.beads]) byId.set(bead.id, group.key);
    for (const root of group.rootIds) if (!byId.has(root)) byId.set(root, group.key);
  }
  return (bead) => {
    const own = byId.get(bead.id);
    if (own !== undefined) return own;
    const root = bead.metadata?.[ROOT_META_KEY]?.trim() ?? '';
    return root.length > 0 ? (byId.get(root) ?? null) : null;
  };
}

/**
 * A group's beads split per run, in `rootIds` order — a request carried by two
 * runs (the original and its `.2` continuation) draws one graph per run, one
 * above the other. Beads naming no listed run go with the first run.
 */
export function beadsByRun(
  group: Pick<BeadGroup, 'rootIds' | 'beads'>,
): Array<{ rootId: string | null; beads: SupervisorBead[] }> {
  if (group.rootIds.length <= 1) {
    return [{ rootId: group.rootIds[0] ?? null, beads: [...group.beads] }];
  }
  const runs = group.rootIds.map((rootId) => ({ rootId, beads: [] as SupervisorBead[] }));
  for (const bead of group.beads) {
    const root = meta(bead, ROOT_META_KEY);
    const run =
      runs.find((r) => r.rootId === bead.id) ??
      runs.find((r) => root.length > 0 && r.rootId === root) ??
      runs[0];
    run?.beads.push(bead);
  }
  return runs;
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
