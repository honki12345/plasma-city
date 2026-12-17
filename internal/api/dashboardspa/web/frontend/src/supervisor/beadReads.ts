import type {
  Bead,
  GetV0CityByCityNameBeadsData,
  ListBodyBead,
} from 'gas-city-dashboard-shared/pc-supervisor';
import { activeCityOrThrow } from '../api/cityBase';
import { SupervisorApiError, supervisorApi } from './client';

export type SupervisorBead = Bead;

export interface SupervisorBeadList extends Omit<ListBodyBead, 'items' | 'total'> {
  items: SupervisorBead[];
  total: number;
  upstream_total?: number;
  upstream_fetched: number;
  fetch_limit: number;
  /** How many fetched beads the default view hid, by reason (board only). */
  hidden?: { autoRecords: number; steps: number };
  /**
   * Every fetched not-closed bead BEFORE the view filter — workflow step
   * cards, child cards and mail included. The "needs you" stall check reads
   * it to judge a request card by the step that is actually being worked
   * (see beadsNeedingAttention workflow context). Same reads, nothing extra
   * fetched.
   */
  context?: SupervisorBead[];
  /**
   * The window leg returned every bead the store reports (no truncation), so a
   * bead id missing from `context` can be read as closed. When false, a
   * dependency on an unseen bead is unknown, not satisfied.
   */
  contextComplete?: boolean;
}

export interface ListSupervisorBeadsOptions {
  includeClosed?: boolean;
  includeBookkeeping?: boolean;
  /** Also keep automatic records (wisps, order runs, sessions, mail); see isAutoRecordBead. */
  includeAutoRecords?: boolean;
  /** Also keep workflow step cards; see isWorkflowStepBead. */
  includeSteps?: boolean;
  rigFilter?: string;
  limit?: number;
  city?: string;
  signal?: AbortSignal;
}

// Pre-exposure load bounds (plasmacity-dashboard-q89b): board and detail-fallback
// list fetches run per client, so keep them modest. Truncation degrades
// visibly: upstream_total vs fetch_limit feeds the board's truncation notice.
const BEADS_FETCH_LIMIT = 1000;
const ASSIGNED_BEADS_FETCH_LIMIT = 200;
const DETAIL_FALLBACK_FETCH_LIMIT = 1000;
// The "real work" bead types the board fans out (one typed query each),
// then keeps via defaultBeadFilter — the bookkeeping types
// (message/session/molecule/…) are dropped. Every entry MUST be a type the
// live gc/bd backend accepts as a `type=` filter: a rig-scoped include-closed
// (`all=true`) query for a type the backend rejects fails closed (HTTP 503
// "invalid issue type") and that one rejected leg blanks the whole board.
const ENGINEERING_BEAD_TYPES: ReadonlySet<string> = new Set([
  'feature',
  'bug',
  'task',
  'epic',
  'chore',
  'decision',
]);

export async function listSupervisorBeads(
  options: ListSupervisorBeadsOptions = {},
): Promise<SupervisorBeadList> {
  const cityName = options.city ?? activeCityOrThrow('list supervisor beads');
  const limit = options.limit ?? BEADS_FETCH_LIMIT;
  const rigFilter = options.rigFilter?.trim() ?? '';
  const includeClosed = options.includeClosed ?? false;
  const includeBookkeeping = options.includeBookkeeping ?? false;
  const includeAutoRecords = options.includeAutoRecords ?? false;
  const includeSteps = options.includeSteps ?? false;
  const baseQuery: NonNullable<GetV0CityByCityNameBeadsData['query']> = {
    limit,
    ...(includeClosed ? { all: true } : {}),
    ...(rigFilter.length === 0 ? {} : { rig: rigFilter }),
  };
  // The windowed list is newest-created-first, so long-running in-progress work
  // ages out of it — exactly the beads an operator most needs to see (gp-6xd
  // F1: 7 of 9 in-progress beads sat past the window). A second, dedicated
  // status=in_progress leg fetches that set whole — it is tiny by definition —
  // and merges into the window. Best-effort: if the leg fails, the board
  // degrades to the window (with its truncation notice) instead of blanking.
  const inProgressQuery: NonNullable<GetV0CityByCityNameBeadsData['query']> = {
    limit,
    status: 'in_progress',
    ...(rigFilter.length === 0 ? {} : { rig: rigFilter }),
  };
  const listWith = (query: NonNullable<GetV0CityByCityNameBeadsData['query']>) =>
    options.signal === undefined
      ? supervisorApi().listBeads(cityName, query)
      : supervisorApi().listBeads(cityName, query, options.signal);
  const [list, inProgress] = await Promise.all([
    listWith(baseQuery),
    listWith(inProgressQuery).catch(() => null),
  ]);
  const windowItems = uniqueById(list.items ?? []);
  const items = uniqueById([...windowItems, ...(inProgress?.items ?? [])]);
  const statusFiltered = includeClosed ? items : items.filter((bead) => bead.status !== 'closed');
  let hiddenAuto = 0;
  let hiddenSteps = 0;
  const filtered = includeBookkeeping
    ? statusFiltered
    : statusFiltered.filter((bead) => {
        if (isBoardHumanGate(bead)) return true;
        if (isAutoRecordBead(bead)) {
          if (includeAutoRecords) return true;
          hiddenAuto += 1;
          return false;
        }
        if (!defaultBeadFilter(bead)) return false;
        if (isWorkflowStepBead(bead) && !includeSteps) {
          hiddenSteps += 1;
          return false;
        }
        return true;
      });
  const upstreamTotal = countAsNumber(list.total);
  return {
    items: filtered,
    total: filtered.length,
    ...(upstreamTotal === undefined ? {} : { upstream_total: upstreamTotal }),
    // Counted from the WINDOW leg alone, against which `upstream_total` is
    // reported. Counting the merged array would let beads recovered by the
    // in-progress leg pad the figure past the window size and silence the
    // truncation notice precisely when window beads really were dropped.
    upstream_fetched: windowItems.length,
    fetch_limit: limit,
    hidden: { autoRecords: hiddenAuto, steps: hiddenSteps },
    context: items.filter((bead) => bead.status !== 'closed'),
    contextComplete: upstreamTotal !== undefined && windowItems.length >= upstreamTotal,
  };
}

export async function listSupervisorBeadsAssignedTo(
  assignees: readonly string[],
  options: Pick<ListSupervisorBeadsOptions, 'includeClosed' | 'limit'> = {},
): Promise<SupervisorBeadList> {
  const cityName = activeCityOrThrow('list supervisor assigned beads');
  const uniqueAssignees = uniqueNonEmpty(assignees);
  const limit = options.limit ?? ASSIGNED_BEADS_FETCH_LIMIT;
  const includeClosed = options.includeClosed ?? false;
  if (uniqueAssignees.length === 0) {
    return {
      items: [],
      total: 0,
      upstream_fetched: 0,
      fetch_limit: limit,
    };
  }
  const lists = await Promise.all(
    uniqueAssignees.map((assignee) =>
      supervisorApi().listBeads(cityName, {
        assignee,
        limit,
        ...(includeClosed ? { all: true } : {}),
      }),
    ),
  );
  const items = uniqueById(lists.flatMap((list) => list.items ?? []));
  const upstreamTotal = sumTotals(lists);
  return {
    items,
    total: items.length,
    ...(upstreamTotal === undefined ? {} : { upstream_total: upstreamTotal }),
    upstream_fetched: items.length,
    fetch_limit: limit,
  };
}

export async function fetchSupervisorBead(id: string): Promise<SupervisorBead> {
  const cityName = activeCityOrThrow('fetch supervisor bead');
  try {
    return await supervisorApi().getBead(cityName, id);
  } catch (err) {
    if (!(err instanceof SupervisorApiError) || err.status !== 404) throw err;

    const list = await supervisorApi().listBeads(cityName, {
      limit: DETAIL_FALLBACK_FETCH_LIMIT,
    });
    const hit = (list.items ?? []).find((bead) => bead.id === id);
    if (hit !== undefined) return hit;
    throw err;
  }
}

// A human gate (formula `[steps.gate] type="human"`, await_type=human) is the
// card a person must decide on, so the board keeps it even though gate is a
// bookkeeping type. Other gates (timers, session waits) stay hidden.
function isBoardHumanGate(bead: SupervisorBead): boolean {
  if (bead.issue_type !== 'gate') return false;
  const awaitType = bead.await_type;
  if (awaitType !== undefined && awaitType.length > 0) return awaitType === 'human';
  return bead.title.startsWith('Gate: human');
}

// Labels the city puts on its own automatic records: an order (자동 점검)
// run's tracking bead, and a session's bookkeeping bead.
const AUTO_RECORD_LABELS: ReadonlySet<string> = new Set(['order-tracking', 'pc:session']);

/**
 * An automatic, one-off record rather than a work card: a wisp (ephemeral
 * bead, `<prefix>-wisp-<id>`), an order-run tracking bead, a session or a
 * mail message. These outnumber real cards by far (hundreds of order runs a
 * day) and drown the board, so the board hides them unless the operator asks
 * for them (「자동 기록도 보기」).
 */
export function isAutoRecordBead(bead: SupervisorBead): boolean {
  if (bead.ephemeral === true) return true;
  if (/-wisp-/.test(bead.id)) return true;
  if (bead.issue_type === 'session' || bead.issue_type === 'message') return true;
  return Array.isArray(bead.labels) && bead.labels.some((label) => AUTO_RECORD_LABELS.has(label));
}

// pc.kind values a formula stamps on the cards it creates under a workflow
// root (one request can fan out to ~50 of them: step specs, scope checks,
// retries, finalize …). The root itself is `workflow`.
const WORKFLOW_STEP_KINDS: ReadonlySet<string> = new Set([
  'step',
  'spec',
  'scope',
  'scope-check',
  'check',
  'retry',
  'retry-run',
  'retry-eval',
  'ralph',
  'fanout',
  'drain',
  'cleanup',
  'workflow-finalize',
]);

/**
 * A card a formula created under a workflow root, rather than a request card
 * (the workflow root or a card a person filed). The board shows request cards
 * by default; step cards are behind 「단계 카드도 보기」 and live in the Runs view.
 */
export function isWorkflowStepBead(bead: SupervisorBead): boolean {
  const metadata = bead.metadata ?? {};
  const kind = metadata['pc.kind'];
  if (kind === 'workflow') return false;
  if (typeof kind === 'string' && WORKFLOW_STEP_KINDS.has(kind)) return true;
  const root = metadata['pc.root_bead_id'];
  return typeof root === 'string' && root.length > 0 && root !== bead.id;
}

function defaultBeadFilter(bead: SupervisorBead): boolean {
  if (isBoardHumanGate(bead)) return true;
  if (isAutoRecordBead(bead)) return false;
  if (!ENGINEERING_BEAD_TYPES.has(bead.issue_type)) return false;
  if (Array.isArray(bead.labels) && bead.labels.some((label) => label.startsWith('pc:'))) {
    return false;
  }
  return true;
}
function countAsNumber(value: ListBodyBead['total']): number | undefined {
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  return undefined;
}

function sumTotals(lists: readonly ListBodyBead[]): number | undefined {
  let total = 0;
  for (const list of lists) {
    const value = countAsNumber(list.total);
    if (value === undefined) return undefined;
    total += value;
  }
  return total;
}

function uniqueById(items: readonly SupervisorBead[]): SupervisorBead[] {
  const seen = new Set<string>();
  const unique: SupervisorBead[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    unique.push(item);
  }
  return unique;
}

function uniqueNonEmpty(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }
  return unique;
}
