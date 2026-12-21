import { useCallback, useEffect, useMemo, useRef } from 'react';
import { type RunSummary, type SourceState } from 'gas-city-dashboard-shared';
import { api, formatApiError } from '../api/client';
import { getActiveCity } from '../api/cityBase';
import { type OperatorConfig } from '../contexts/OperatorConfigContext';
import { useCachedData } from '../hooks/useCachedData';
import { useGcEventRefresh, type GcEventEnvelope } from '../hooks/useGcEvents';
import {
  isHealthEvent,
  isMailEvent,
  isSelfInducedEvent,
  useThrottledCallback,
} from '../hooks/liveRefresh';
import { supervisorEventSignal } from '../supervisor/eventSignals';
import type { TypedEventStreamEnvelope } from 'gas-city-dashboard-shared/pc-supervisor';
import { listAgentPendingInteractions } from '../supervisor/agentPending';
import { listSupervisorBeads, listSupervisorConvoys } from '../supervisor/beadReads';
import {
  SupervisorApiError,
  supervisorApi,
  supervisorApiForRequestBudget,
} from '../supervisor/client';
import { DEFAULT_MAIL_HISTORY_LIMIT, listSupervisorMail } from '../supervisor/mailReads';
import { ATTENTION } from '../lib/ko/attention';
import type { AttentionContributor } from './compose';
import {
  createAttentionContributors,
  PC_ESCALATION_LABEL,
  type ActivityAttentionFacts,
  type AgentsAttentionFacts,
  type AttentionContributorFacts,
  type BeadsAttentionFacts,
  type HealthAttentionFacts,
  type MailAttentionFacts,
  type RunsAttentionFacts,
} from './registry';

const ATTENTION_LIST_LIMIT = 1000;
const ACTIVITY_EVENT_FETCH_LIMIT = 100;
const ACTIVITY_EVENT_WINDOW = '24h';
const HEALTH_ATTENTION_SUPERVISOR_TIMEOUT_MS = 2_500;
// Cover the normal supervisor registration window without hammering its shared
// readiness boundary. A longer outage renders consistently unavailable, then
// revalidates at the slower cadence below for as long as this city stays mounted.
const BEADS_ATTENTION_CITY_RETRY_DELAYS_MS = [250, 500, 1_000, 2_000] as const;
const BEADS_ATTENTION_CITY_REVALIDATE_DELAY_MS = 5_000;
const CITY_NOT_FOUND_CODE = 'city-not-found';

// Live badge: one event subscription for the whole header (every stream is a
// browser connection), sorted per event into the domains it touches; each
// domain re-reads at most once per its window. Mail is one small list and
// follows quickly; the bead and agent reads fan out, so they get wider windows.
const ATTENTION_EVENT_PREFIXES: ReadonlyArray<string> = [
  'mail.',
  'bead.',
  'session.',
  'agent.',
  'order.failed',
  'request.failed',
  'pc.store.',
  'supervisor.',
  'events.',
  'controller.',
  'control.',
  'city.',
  'storage.',
  'beads.',
  'provider.',
  'emergency.',
];
const ATTENTION_REFRESH_MIN_MS = {
  mail: 0,
  agents: 10_000,
  beads: 15_000,
  activity: 10_000,
  health: 15_000,
} as const;
type AttentionLiveDomain = keyof typeof ATTENTION_REFRESH_MIN_MS;

/** Which attention reads an event makes stale. */
export function attentionDomainsForEvent(event: GcEventEnvelope): AttentionLiveDomain[] {
  if (isSelfInducedEvent(event)) return [];
  const domains: AttentionLiveDomain[] = [];
  if (isMailEvent(event)) {
    domains.push('mail');
  } else if (event.type.startsWith('bead.')) {
    domains.push('beads');
  }
  if (event.type.startsWith('session.') || event.type.startsWith('agent.')) {
    domains.push('agents');
  }
  if (supervisorEventSignal(event as unknown as TypedEventStreamEnvelope) !== 'event') {
    domains.push('activity');
  }
  if (isHealthEvent(event)) domains.push('health');
  return domains;
}

export function useLiveAttentionContributors(
  operator: OperatorConfig,
  runsSource: SourceState<RunSummary> | undefined,
): readonly AttentionContributor[] {
  const cityName = getActiveCity();
  const cacheSuffix = cityName ?? 'no-city';
  // The decision label + operator wire alias come from /config
  // (plasmacity-dashboard-bhvn). Encode them into the relevant cache keys so a
  // pre-config fallback → real-config transition refetches with the resolved
  // identity (useCachedData only refetches on key change).
  const { decisionLabel, operatorWireAlias } = operator;
  // plasmacity-dashboard-2j8e.7: the Runs badge reads the SAME shared run-summary
  // subscription the /runs page renders (passed in as runsSource), not its own
  // fan-out — one fetch, by-construction parity, and SSE refresh reach the badge.
  const runs = useMemo(() => runsFactsFromSource(runsSource), [runsSource]);
  const agents = useCachedData<AgentsAttentionFacts>(`attention:agents:${cacheSuffix}`, (signal) =>
    fetchAgentsAttention(cityName, signal),
  );
  const beads = useCachedData<BeadsAttentionFacts>(
    `attention:beads:${cacheSuffix}:${decisionLabel}`,
    (signal) => fetchBeadsAttention(cityName, decisionLabel, signal),
  );
  const mail = useCachedData<MailAttentionFacts>(
    `attention:mail:${cacheSuffix}:${operatorWireAlias}`,
    () => fetchMailAttention(cityName, operator),
  );
  const activity = useCachedData<ActivityAttentionFacts>(`attention:activity:${cacheSuffix}`, () =>
    fetchActivityAttention(cityName),
  );
  const health = useCachedData<HealthAttentionFacts>(`attention:health:${cacheSuffix}`, () =>
    fetchHealthAttention(cityName),
  );
  const beadsData = beads.data;
  const refreshBeads = beads.refresh;

  const refreshMailLive = useThrottledCallback(
    () => void mail.refresh(),
    ATTENTION_REFRESH_MIN_MS.mail,
  );
  const refreshAgentsLive = useThrottledCallback(
    () => void agents.refresh(),
    ATTENTION_REFRESH_MIN_MS.agents,
  );
  const refreshBeadsLive = useThrottledCallback(
    () => void beads.refresh(),
    ATTENTION_REFRESH_MIN_MS.beads,
  );
  const refreshActivityLive = useThrottledCallback(
    () => void activity.refresh(),
    ATTENTION_REFRESH_MIN_MS.activity,
  );
  const refreshHealthLive = useThrottledCallback(
    () => void health.refresh(),
    ATTENTION_REFRESH_MIN_MS.health,
  );
  const dirtyRef = useRef(new Set<AttentionLiveDomain>());
  const flushDirty = useCallback(() => {
    const dirty = dirtyRef.current;
    dirtyRef.current = new Set();
    if (dirty.has('mail')) refreshMailLive();
    if (dirty.has('agents')) refreshAgentsLive();
    if (dirty.has('beads')) refreshBeadsLive();
    if (dirty.has('activity')) refreshActivityLive();
    if (dirty.has('health')) refreshHealthLive();
  }, [
    refreshActivityLive,
    refreshAgentsLive,
    refreshBeadsLive,
    refreshHealthLive,
    refreshMailLive,
  ]);
  useGcEventRefresh(cityName === null ? [] : ATTENTION_EVENT_PREFIXES, flushDirty, {
    matches: (event) => {
      const domains = attentionDomainsForEvent(event);
      for (const domain of domains) dirtyRef.current.add(domain);
      return domains.length > 0;
    },
    // Back from a long hidden spell without the missed events: every domain
    // may be stale.
    onResync: () => {
      for (const domain of Object.keys(ATTENTION_REFRESH_MIN_MS) as AttentionLiveDomain[]) {
        dirtyRef.current.add(domain);
      }
      flushDirty();
    },
  });

  useEffect(() => {
    if (beadsData?.cityUnavailable !== true) return;
    const timeout = setTimeout(() => {
      void refreshBeads();
    }, BEADS_ATTENTION_CITY_REVALIDATE_DELAY_MS);
    return () => clearTimeout(timeout);
  }, [beadsData, refreshBeads]);

  return useMemo(
    () =>
      createAttentionContributors(
        compactFacts({
          activity: activity.data,
          agents: agents.data,
          beads: beadsData,
          health: health.data,
          mail: mail.data,
          runs,
        }),
      ),
    [activity.data, agents.data, beadsData, health.data, mail.data, runs],
  );
}

/**
 * Project the shared run-summary subscription's source onto the Runs badge
 * facts. The badge counts genuinely-blocked runs from `summary.blockedLanes` —
 * the same selectBlockedRuns the /runs page renders — so reading the page's exact
 * source object makes the badge and the page agree by construction, not merely by
 * shared selector (plasmacity-dashboard-2j8e.7). The source's own status flows
 * through as provenance and is carried onto `unavailable`-tier items so a
 * degraded read can be aged rather than rendered as current truth; `fetchedAt`
 * carries the exact read time for any age comparison.
 */
export function runsFactsFromSource(
  source: SourceState<RunSummary> | undefined,
): RunsAttentionFacts | undefined {
  if (source === undefined) return undefined;
  if (source.status === 'error') {
    return { error: source.error, provenance: 'error' };
  }
  return { summary: source.data, provenance: source.status, fetchedAt: source.fetchedAt };
}

async function fetchAgentsAttention(
  cityName: string | null,
  signal: AbortSignal,
): Promise<AgentsAttentionFacts> {
  if (cityName === null) return {};
  try {
    // Start alongside the bead contributor and route so all three can join
    // the same in-flight session walk, regardless of agent-list latency.
    const [agentRead, sessionRead] = await Promise.allSettled([
      supervisorApi().listAgents(cityName),
      listCitySessions(cityName),
    ]);
    signal.throwIfAborted();
    if (agentRead.status === 'rejected') throw agentRead.reason;
    const list = agentRead.value;
    const facts: AgentsAttentionFacts = {
      items: list.items ?? [],
      partial: list.partial === true,
    };
    try {
      if (sessionRead.status === 'rejected') throw sessionRead.reason;
      const sessions = sessionRead.value;
      if (sessions.partial || sessions.partial_errors?.length) facts.partial = true;
      facts.pendingInteractions = await listAgentPendingInteractions(
        list.items ?? [],
        sessions.items ?? [],
        cityName,
        signal,
      );
    } catch (err) {
      facts.pendingError = formatApiError(err, ATTENTION.fallback.agentPending);
    }
    return facts;
  } catch (err) {
    return { error: formatApiError(err, ATTENTION.fallback.agentList) };
  }
}

export async function fetchBeadsAttention(
  cityName: string | null,
  decisionLabel: string,
  signal?: AbortSignal,
): Promise<BeadsAttentionFacts> {
  if (cityName === null) return { decisionLabel };
  // Five independent reads: the general bead list (capped), two dedicated
  // label+status-filtered queues — the mayor-decision queue and the escalation
  // queue — and the session list for the stalled-in-progress check (gp-6xd).
  // The queues bypass the general list's pc:-label filter and are always
  // complete. Settled separately so one failing does not blank the others — the
  // decision queue, the escalation queue, and generic bead alerts are distinct
  // signals (plasmacity-dashboard-2j8e.3).
  const read = () =>
    Promise.allSettled([
      listSupervisorBeads({
        limit: ATTENTION_LIST_LIMIT,
        city: cityName,
        ...(signal === undefined ? {} : { signal }),
      }),
      listDecisionBeads(cityName, decisionLabel, signal),
      listEscalationBeads(cityName, signal),
      listCitySessions(cityName),
      listSupervisorConvoys({ city: cityName, ...(signal === undefined ? {} : { signal }) }),
    ] as const);
  throwIfAborted(signal);
  let reads = await read();
  throwIfAborted(signal);
  for (const retryDelayMs of BEADS_ATTENTION_CITY_RETRY_DELAYS_MS) {
    if (!reads.some(isCityUnavailableRead)) break;
    await delay(retryDelayMs, signal);
    throwIfAborted(signal);
    reads = await read();
    throwIfAborted(signal);
  }
  const [list, decisions, escalations, sessions, convoys] = reads;
  const facts: BeadsAttentionFacts = { nowMs: Date.now(), decisionLabel };
  const cityUnavailable = reads.find(isCityUnavailableRead);
  if (cityUnavailable !== undefined && cityUnavailable.status === 'rejected') {
    const error = formatApiError(cityUnavailable.reason, ATTENTION.fallback.city);
    return {
      ...facts,
      cityUnavailable: true,
      error,
      decisionsError: error,
      escalationsError: error,
    };
  }
  if (list.status === 'fulfilled') {
    facts.items = list.value.items;
    facts.partial = list.value.partial === true;
  } else {
    facts.error = formatApiError(list.reason, ATTENTION.fallback.beadList);
  }
  if (decisions.status === 'fulfilled') {
    facts.decisions = decisions.value.items ?? [];
  } else {
    facts.decisionsError = formatApiError(decisions.reason, ATTENTION.fallback.decisionQueue);
  }
  if (escalations.status === 'fulfilled') {
    facts.escalations = escalations.value.items ?? [];
  } else {
    facts.escalationsError = formatApiError(escalations.reason, ATTENTION.fallback.escalationQueue);
  }
  // Session-read failure — including a partial list, where a missing shard's
  // workers would read as sessionless — degrades silently: the selector then
  // skips the session-dependent stall checks (waiting-human still works)
  // rather than raising false stalled alerts or a fourth error identity.
  if (sessions.status === 'fulfilled' && sessions.value.partial !== true) {
    facts.sessions = sessions.value.items ?? [];
  }
  // Convoys only tie a continued request to its run (one 내 차례 per request);
  // a failed read just leaves that request counted per run.
  if (convoys.status === 'fulfilled') {
    facts.convoys = convoys.value;
  }
  return facts;
}

function isCityUnavailableRead(result: PromiseSettledResult<unknown>): boolean {
  return (
    result.status === 'rejected' &&
    result.reason instanceof SupervisorApiError &&
    result.reason.status === 404 &&
    result.reason.code === CITY_NOT_FOUND_CODE
  );
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal === undefined) return new Promise((resolve) => setTimeout(resolve, ms));
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    const abort = () => {
      clearTimeout(timeout);
      reject(abortReason(signal));
    };
    signal.addEventListener('abort', abort, { once: true });
  });
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw abortReason(signal);
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The operation was aborted', 'AbortError');
}

async function listDecisionBeads(cityName: string, decisionLabel: string, signal?: AbortSignal) {
  return supervisorApi().listBeads(
    cityName,
    {
      label: decisionLabel,
      status: 'open',
    },
    signal,
  );
}

async function listEscalationBeads(cityName: string, signal?: AbortSignal) {
  return supervisorApi().listBeads(
    cityName,
    {
      label: PC_ESCALATION_LABEL,
      status: 'open',
    },
    signal,
  );
}

// Async so a client that is missing `listSessions` entirely (a partial test
// double, an older generated client) becomes a REJECTED leg rather than a
// synchronous throw out of the `Promise.allSettled` argument list — which
// would abandon the three sibling reads before allSettled ever saw them.
async function listCitySessions(cityName: string) {
  return supervisorApi().listSessions(cityName);
}

async function fetchMailAttention(
  cityName: string | null,
  operator: OperatorConfig,
): Promise<MailAttentionFacts> {
  if (cityName === null) return {};
  try {
    // The operator inbox (to:operator). selectOperatorActionableUnread then
    // folds the pool-worker firehose, so the badge counts only needs-you mail
    // (plasmacity-dashboard-2j8e.5).
    const list = await listSupervisorMail(
      'inbox',
      operator.operatorAlias,
      operator,
      DEFAULT_MAIL_HISTORY_LIMIT,
    );
    // The badge is the unread count of 받은 메일 (ca-a8i4rq): the same number
    // the Mail page shows beside 받은 메일 and in its summary line.
    return {
      items: list.items ?? [],
      nowMs: Date.now(),
      partial: list.partial === true,
    };
  } catch (err) {
    return {
      error: formatApiError(err, ATTENTION.fallback.mailList),
    };
  }
}

async function fetchActivityAttention(cityName: string | null): Promise<ActivityAttentionFacts> {
  const [deploys, events] = await Promise.allSettled([
    api.listBuilds(),
    cityName === null
      ? Promise.resolve(null)
      : supervisorApi().listEvents(cityName, {
          limit: ACTIVITY_EVENT_FETCH_LIMIT,
          since: ACTIVITY_EVENT_WINDOW,
        }),
  ]);
  const facts: ActivityAttentionFacts = {};

  if (deploys.status === 'fulfilled') {
    facts.deploys = deploys.value;
  } else {
    facts.deploysError = formatApiError(deploys.reason, ATTENTION.fallback.deployActivity);
  }

  if (events.status === 'fulfilled') {
    if (events.value !== null) {
      facts.events = events.value.items ?? [];
      facts.eventsPartial = events.value.partial === true;
      if (events.value.partial_errors !== null && events.value.partial_errors !== undefined) {
        facts.eventsDegraded = events.value.partial_errors.join('; ');
      }
    }
  } else {
    facts.eventsError = formatApiError(events.reason, ATTENTION.fallback.eventHistory);
  }

  return facts;
}

async function fetchHealthAttention(cityName: string | null): Promise<HealthAttentionFacts> {
  if (cityName === null) return {};
  const [system, supervisor, trend] = await Promise.allSettled([
    api.systemHealth(),
    supervisorApiForRequestBudget(HEALTH_ATTENTION_SUPERVISOR_TIMEOUT_MS).cityHealth(cityName),
    api.doltTrend(),
  ]);
  const facts: HealthAttentionFacts = {};
  const dashboardErrors: string[] = [];

  if (system.status === 'fulfilled') {
    facts.system = system.value;
  } else {
    dashboardErrors.push(formatApiError(system.reason, ATTENTION.fallback.dashboardHealth));
  }

  if (supervisor.status === 'fulfilled') {
    facts.supervisor = { status: 'available', data: supervisor.value };
  } else {
    facts.supervisor = {
      status: 'unavailable',
      error: formatApiError(supervisor.reason, ATTENTION.fallback.supervisorHealth),
    };
  }

  if (trend.status === 'fulfilled') {
    facts.trend = trend.value;
  } else {
    dashboardErrors.push(formatApiError(trend.reason, ATTENTION.fallback.doltTrend));
  }

  if (dashboardErrors.length > 0) {
    facts.dashboardError = dashboardErrors.join('; ');
  }
  return facts;
}

function compactFacts(facts: {
  [K in keyof AttentionContributorFacts]: AttentionContributorFacts[K] | undefined;
}): AttentionContributorFacts {
  const out: AttentionContributorFacts = {};
  for (const [key, value] of Object.entries(facts)) {
    if (value !== undefined) {
      (out as Record<string, unknown>)[key] = value;
    }
  }
  return out;
}
