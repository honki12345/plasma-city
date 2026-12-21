import type { AttentionItem } from './compose';

// ca-y1mxzx: one request, one "내 차례" entry. A request waiting on the
// operator used to surface twice — the decision on its step card and the
// "waiting" hold on the request card — so the nav badge counted 8 for 6
// requests and the 카드 tab listed the same request above and below. These
// helpers rank a request's attention items and keep the one that says best
// why it waits; the badge (registry) and the tab (Beads) both read them.

export type RequestAttentionKind =
  | 'decision'
  | 'escalated'
  | 'waiting-human'
  | 'stalled'
  | 'ready-unclaimed';

const KIND_RANK: Readonly<Record<RequestAttentionKind, number>> = {
  decision: 0,
  escalated: 1,
  'waiting-human': 2,
  stalled: 3,
  'ready-unclaimed': 4,
};

/** The bead an item is about, from its `/beads?bead=…` href. */
export function beadIdFromHref(href: string | undefined): string | null {
  if (href === undefined) return null;
  const queryStart = href.indexOf('?');
  if (queryStart < 0) return null;
  const beadId = new URLSearchParams(href.slice(queryStart + 1)).get('bead');
  return beadId !== null && beadId.length > 0 ? beadId : null;
}

/** What kind of bead attention an item is (from its id suffix); null for status items. */
export function requestAttentionKind(item: AttentionItem): RequestAttentionKind | null {
  if (item.domain !== 'beads' || beadIdFromHref(item.href) === null) return null;
  if (item.id.endsWith(':mayor-decision')) return 'decision';
  for (const kind of ['escalated', 'waiting-human', 'stalled', 'ready-unclaimed'] as const) {
    if (item.id.endsWith(`:${kind}`)) return kind;
  }
  return null;
}

/** Decision first, then escalation, waiting, stalled, unclaimed; older first within a kind. */
export function compareRequestAttention(a: AttentionItem, b: AttentionItem): number {
  const ra = KIND_RANK[requestAttentionKind(a) ?? 'ready-unclaimed'];
  const rb = KIND_RANK[requestAttentionKind(b) ?? 'ready-unclaimed'];
  if (ra !== rb) return ra - rb;
  const ua = a.updatedAt ?? '';
  const ub = b.updatedAt ?? '';
  if (ua !== ub) return ua < ub ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** The bead ids an item stands for: its own bead, then the related ids it carries. */
export function attentionBeadIds(item: AttentionItem): string[] {
  const own = beadIdFromHref(item.href);
  return [...(own === null ? [] : [own]), ...(item.relatedIds ?? [])];
}

/**
 * True when a bead-attention item belongs to no request but its card is a
 * listed bead on no request (the 카드 tab's folded 「따로 있는 비즈」 line).
 * Such items are not a 내 차례 of their own: the tab marks the bead inside
 * that line and neither the tab nor the badge counts it (ca-y1mxzx). Items
 * whose cards are not listed at all are not loose — they stay visible.
 */
export function onLooseBeadOnly(
  item: AttentionItem,
  looseIds: ReadonlySet<string>,
  keyOf: (beadId: string) => string | null,
): boolean {
  if (requestAttentionKind(item) === null) return false;
  const ids = attentionBeadIds(item);
  if (ids.some((id) => keyOf(id) !== null)) return false;
  return ids.some((id) => looseIds.has(id));
}

/**
 * Keep one bead-attention item per request. `keyOf` names the request a bead
 * id belongs to (null when unknown — the item then stands alone). The kept
 * item is the best-ranked one; its `relatedIds` gain the dropped items' beads
 * so a page can still place it, and its severity is the strongest of the set.
 * Items with no bead (read errors, partial lists) pass through untouched.
 * Order follows the first item of each request.
 */
export function collapseByRequest(
  items: readonly AttentionItem[],
  keyOf: (beadId: string) => string | null,
): AttentionItem[] {
  const buckets = new Map<string, AttentionItem[]>();
  const order: Array<string | AttentionItem> = [];
  for (const item of items) {
    const kind = requestAttentionKind(item);
    if (kind === null) {
      order.push(item);
      continue;
    }
    const ids = attentionBeadIds(item);
    const key = ids.map(keyOf).find((k): k is string => k !== null) ?? `bead:${ids[0]}`;
    const bucket = buckets.get(key);
    if (bucket === undefined) {
      buckets.set(key, [item]);
      order.push(key);
    } else bucket.push(item);
  }
  const out: AttentionItem[] = [];
  for (const entry of order) {
    if (typeof entry !== 'string') {
      out.push(entry);
      continue;
    }
    const bucket = buckets.get(entry) ?? [];
    const [best, ...rest] = [...bucket].sort(compareRequestAttention);
    if (best === undefined) continue;
    if (rest.length === 0) {
      out.push(best);
      continue;
    }
    const related = new Set(best.relatedIds ?? []);
    for (const other of rest) for (const id of attentionBeadIds(other)) related.add(id);
    const own = beadIdFromHref(best.href);
    if (own !== null) related.delete(own);
    const severity = bucket.some((item) => item.severity === 'attention')
      ? 'attention'
      : best.severity;
    out.push({ ...best, severity, relatedIds: [...related] });
  }
  return out;
}
