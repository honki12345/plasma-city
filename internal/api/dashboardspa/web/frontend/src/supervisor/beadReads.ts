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
}

export interface ListSupervisorBeadsOptions {
  includeClosed?: boolean;
  includeBookkeeping?: boolean;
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
  const filtered = includeBookkeeping ? statusFiltered : statusFiltered.filter(defaultBeadFilter);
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

/** Metadata key a workflow's step beads carry, naming their workflow root. */
const GROUP_ROOT_META_KEY = 'pc.root_bead_id';

/**
 * Every bead of one workflow, closed ones included (ca-l7x0z): the 카드 tab
 * draws a dependency group whole when its row is expanded, while the board
 * list itself stays open-only. One metadata-filtered read; the filter is
 * re-applied here so an older supervisor that ignores `metadata` (and returns
 * an unfiltered page) never pads the group with unrelated beads.
 */
export async function listSupervisorGroupBeads(
  rootId: string,
  signal?: AbortSignal,
): Promise<SupervisorBead[]> {
  const cityName = activeCityOrThrow('list supervisor group beads');
  // The root itself does not name itself as root; read it by id alongside
  // (best-effort — a missing root only drops its own box).
  const [list, root] = await Promise.all([
    supervisorApi().listBeads(
      cityName,
      { metadata: `${GROUP_ROOT_META_KEY}=${rootId}`, all: true, limit: BEADS_FETCH_LIMIT },
      signal,
    ),
    supervisorApi()
      .getBead(cityName, rootId)
      .catch(() => null),
  ]);
  const steps = (list.items ?? []).filter(
    (bead) => bead.metadata?.[GROUP_ROOT_META_KEY] === rootId,
  );
  return uniqueById(root === null ? steps : [root, ...steps]);
}

// Open input convoys (ca-y1mxzx): a run's root names its convoy
// (`pc.input_convoy_id`) and the convoy tracks the request card it carries.
// That is the only link from a continued request (`<id>.2`, no
// `inbox.workflow`) to its run, so the 카드 tab and the 내 차례 count read
// them to keep one request on one row. The general list drops this type;
// the open set is small (one per request in flight).
const CONVOY_FETCH_LIMIT = 1000;

export async function listSupervisorConvoys(
  options: { city?: string; signal?: AbortSignal } = {},
): Promise<SupervisorBead[]> {
  const cityName = options.city ?? activeCityOrThrow('list supervisor convoys');
  const list = await supervisorApi().listBeads(
    cityName,
    { type: 'convoy', status: 'open', limit: CONVOY_FETCH_LIMIT },
    options.signal,
  );
  return (list.items ?? []).filter((bead) => bead.issue_type === 'convoy');
}

// Finished requests for the 카드 tab's 끝남 view (ca-y1mxzx). The closed
// window (newest 1000 beads, all=true) is mostly run steps — ~50 per request —
// so it holds only a handful of closed request cards. Request cards that came
// in through the inbox window carry `intake.source=입구창`; one filtered read
// lists those whole. Requests from elsewhere still show when they are inside
// the closed window.
const CLOSED_REQUEST_META = 'intake.source=입구창';
const CLOSED_REQUEST_FETCH_LIMIT = 300;

export async function listSupervisorClosedRequests(
  options: { rigFilter?: string; signal?: AbortSignal } = {},
): Promise<SupervisorBead[]> {
  const cityName = activeCityOrThrow('list supervisor closed requests');
  const rigFilter = options.rigFilter?.trim() ?? '';
  const list = await supervisorApi().listBeads(
    cityName,
    {
      status: 'closed',
      metadata: CLOSED_REQUEST_META,
      limit: CLOSED_REQUEST_FETCH_LIMIT,
      ...(rigFilter.length === 0 ? {} : { rig: rigFilter }),
    },
    options.signal,
  );
  return (list.items ?? []).filter((bead) => bead.status === 'closed' && defaultBeadFilter(bead));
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

function defaultBeadFilter(bead: SupervisorBead): boolean {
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

/** Card metadata key naming the mail thread the card's human conversation runs in. */
export const CARD_THREAD_META_KEY = 'inbox.thread';
/** Mail metadata key: the thread whose report (report.v<N>) this mail holds (mail-report.sh · ca-nt6s46). */
export const REPORT_THREAD_META_KEY = 'report.thread';

/**
 * 카드에 안 묶인 대화의 보고서를 둔 메일들(2026-12-21 훈기님 B안 · ca-nt6s46): metadata report.thread=<스레드>.
 * mayor 가 답할 때(plasma-city-rules mail-report.sh) 스레드 첫 메일에 판을 적는다. 필터를 무시하는 옛 supervisor 를 위해 다시 거른다.
 */
export async function listSupervisorThreadReportHolders(
  threadId: string,
  signal?: AbortSignal,
): Promise<SupervisorBead[]> {
  const cityName = activeCityOrThrow('find thread report');
  const list = await supervisorApi().listBeads(
    cityName,
    { metadata: `${REPORT_THREAD_META_KEY}=${threadId}`, all: true, limit: 20 },
    signal,
  );
  return (list.items ?? []).filter((bead) => bead.metadata?.[REPORT_THREAD_META_KEY] === threadId);
}

/**
 * The card a mail conversation belongs to: the bead whose `inbox.thread`
 * metadata names the thread (open first, then closed). Null when no card names
 * it. The filter is re-applied here so an older supervisor that ignores the
 * `metadata` query (and returns an unfiltered page) never yields a wrong card.
 */
export async function findSupervisorThreadCard(
  threadId: string,
  signal?: AbortSignal,
): Promise<SupervisorBead | null> {
  const cityName = activeCityOrThrow('find thread card');
  const list = await supervisorApi().listBeads(
    cityName,
    // 단계·[답장] 카드가 같은 스레드에 쌓이므로 넉넉히 읽는다(요청 카드가 잘리지 않게 · ca-fhac1n).
    { metadata: `${CARD_THREAD_META_KEY}=${threadId}`, all: true, limit: 200 },
    signal,
  );
  return pickThreadCard(
    (list.items ?? []).filter((bead) => bead.metadata?.[CARD_THREAD_META_KEY] === threadId),
  );
}

/**
 * 같은 inbox.thread 를 적은 카드들 중 대화의 주인 카드를 고른다(ca-fhac1n).
 * 단계 카드(pc.step_id)와 [답장] 카드(inbox.kind=thread-reply)도 같은 스레드를 적으므로
 * 순서표가 딸린 요청 카드(inbox.workflow) → 단계·[답장]이 아닌 카드 → 아무 카드 순으로,
 * 각 단계 안에서는 열린 카드를 먼저 고른다.
 */
export function pickThreadCard(matches: ReadonlyArray<SupervisorBead>): SupervisorBead | null {
  const isStepOrReply = (bead: SupervisorBead) =>
    Boolean(bead.metadata?.['pc.step_id']) || bead.metadata?.['inbox.kind'] === 'thread-reply';
  const tiers = [
    matches.filter((bead) => Boolean(bead.metadata?.['inbox.workflow']) && !isStepOrReply(bead)),
    matches.filter((bead) => !isStepOrReply(bead)),
    [...matches],
  ];
  for (const tier of tiers) {
    const pick = tier.find((bead) => bead.status !== 'closed') ?? tier[0];
    if (pick !== undefined) return pick;
  }
  return null;
}

/** 한 순서표(inbox.workflow)의 단계 카드들 — 요청 보고서의 조사·결정·결과물을 채운다(ca-fhac1n). */
export async function listSupervisorWorkflowSteps(
  workflowId: string,
  signal?: AbortSignal,
): Promise<SupervisorBead[]> {
  const cityName = activeCityOrThrow('list workflow steps');
  const list = await supervisorApi().listBeads(
    cityName,
    { metadata: `pc.root_bead_id=${workflowId}`, all: true, limit: 200 },
    signal,
  );
  return (list.items ?? []).filter((bead) => bead.metadata?.['pc.root_bead_id'] === workflowId);
}
