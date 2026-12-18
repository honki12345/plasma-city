import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { Link } from 'react-router-dom';
import type {
  ListBodySessionResponse,
  RunsCensusOutputBody,
  StatusBody,
  UsageBody,
  UsageTotals,
} from 'gas-city-dashboard-shared/pc-supervisor';
import { activeCityOrThrow, getActiveCity } from '../api/cityBase';
import { useAttentionModel } from '../attention/context';
import {
  ActivityTrace,
  ContextMeters,
  Gauge,
  InstrumentNote,
  Odometer,
  PipelineBar,
  RunRings,
  StatTile,
  StatusLamps,
  type LampState,
} from '../components/cockpit/Instruments';
import {
  burnPerHour,
  laneToRing,
  pipelineSegments,
  tokensPerMinute,
} from '../components/cockpit/model';
import { PageHeader } from '../components/PageHeader';
import { SseIndicator } from '../components/SseIndicator';
import { useCachedData } from '../hooks/useCachedData';
import { useGcEventRefresh } from '../hooks/useGcEvents';
import { LIVE_COALESCE_MS, LIVE_FALLBACK_POLL_MS } from '../hooks/liveRefresh';
import { COCKPIT } from '../lib/ko/home';
import { useRunSummary } from '../runs/runSummarySubscription';
import { SUPERVISOR_REQUEST_TIMEOUT_MS, supervisorApi } from '../supervisor/client';

const POLL_MS = 15_000;
// Live: session.* moves the session and status readings, bead.* the status
// (work counts) and run census. Usage has no event, so it keeps its poll.
const HOME_EVENT_PREFIXES: ReadonlyArray<string> = ['session.', 'bead.'];
const MAX_TRACE_SAMPLES = 48;
const MAX_RINGS = 8;
const SECONDS_PER_DAY = 86_400;

export function CockpitHomePage() {
  const city = getActiveCity();
  const cityKey = city ?? 'no-city';
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const usageState = useCachedData<UsageBody>(`cockpit:usage:${cityKey}`, () =>
    supervisorApi().cityUsage(activeCityOrThrow('cockpit usage read')),
  );
  const statusState = useCachedData<StatusBody>(`cockpit:status:${cityKey}`, () =>
    supervisorApi().cityStatus(activeCityOrThrow('cockpit status read')),
  );
  const runsState = useCachedData<RunsCensusOutputBody>(`cockpit:runs:${cityKey}`, () =>
    supervisorApi().runCensus(activeCityOrThrow('cockpit run census read')),
  );
  const sessionsState = useCachedData<ListBodySessionResponse>(`cockpit:sessions:${cityKey}`, () =>
    supervisorApi().listSessions(activeCityOrThrow('cockpit sessions read')),
  );
  const runSummary = useRunSummary();
  const attention = useAttentionModel();

  const dirtyRef = useRef({ sessions: false, beads: false });
  const sseState = useGcEventRefresh(
    HOME_EVENT_PREFIXES,
    () => {
      const dirty = dirtyRef.current;
      dirtyRef.current = { sessions: false, beads: false };
      // Paused instruments hold still; the poll picks up after resume.
      if (pausedRef.current) return;
      if (dirty.sessions) void sessionsState.refresh();
      if (dirty.sessions || dirty.beads) void statusState.refresh();
      if (dirty.beads) void runsState.refresh();
    },
    {
      coalesceMs: LIVE_COALESCE_MS.normal,
      matches: (event) => {
        if (event.type.startsWith('session.')) dirtyRef.current.sessions = true;
        else dirtyRef.current.beads = true;
        return true;
      },
      // Back after a long hidden spell (the shared stream closes in hidden tabs
      // and did not replay what it missed): every live reading may be stale.
      onResync: () => {
        if (pausedRef.current) return;
        void sessionsState.refresh();
        void statusState.refresh();
        void runsState.refresh();
      },
    },
  );
  // While the stream is open the event-driven readings only need a slow
  // safety-net poll; a closed stream falls back to the old cadence.
  const livePollMs = sseState === 'open' ? LIVE_FALLBACK_POLL_MS : POLL_MS;

  usePoll(usageState.refresh, usageState.loading, pausedRef);
  usePoll(statusState.refresh, statusState.loading, pausedRef, livePollMs);
  usePoll(runsState.refresh, runsState.loading, pausedRef, livePollMs);
  usePoll(sessionsState.refresh, sessionsState.loading, pausedRef, livePollMs);

  const usageReading = useFrozenWhilePaused(useReadingSnapshot(usageState, cityKey), paused);
  const statusReading = useFrozenWhilePaused(useReadingSnapshot(statusState, cityKey), paused);
  const runsReading = useFrozenWhilePaused(useReadingSnapshot(runsState, cityKey), paused);
  const sessionsReading = useFrozenWhilePaused(useReadingSnapshot(sessionsState, cityKey), paused);
  const runProjection = useFrozenWhilePaused(
    {
      source: runSummary.source,
      loading: runSummary.loading,
      sseState: runSummary.sseState,
    },
    paused,
  );

  const usage = usageReading.data;
  const status = statusReading.data;
  const canonicalRuns = runsReading.data;
  const sessions = sessionsReading.data;
  const richRuns = runProjection.source;

  const [activitySamples, setActivitySamples] = useState<number[]>([]);
  const lastUsageSampleRef = useRef<string | null>(null);
  useEffect(() => {
    if (paused || usage === undefined || !usage.available) return;
    if (lastUsageSampleRef.current === usage.updated_at) return;
    lastUsageSampleRef.current = usage.updated_at;
    const next = Math.max(0, usage.recent.invocations);
    setActivitySamples((previous) => [...previous, next].slice(-MAX_TRACE_SAMPLES));
  }, [paused, usage]);

  const usageAvailable = usage?.available === true;
  // last_24h is optional on the wire: a server or public-front proxy that
  // predates the field omits it, so every read must treat it as possibly absent.
  const last24h = usage?.last_24h;
  const usageDomainNote =
    usage === undefined
      ? undefined
      : [
          !usage.available ? COCKPIT.usageNotLocal : undefined,
          usage.available && !usage.recording ? COCKPIT.usageRecordingOff : undefined,
          usage.partial
            ? usage.partial_reasons?.join(' · ') || COCKPIT.usageEstimatePartial
            : undefined,
          usage.today.unpriced > 0 ||
          usage.recent.unpriced > 0 ||
          (usage.last_24h?.unpriced ?? 0) > 0
            ? COCKPIT.costExcludesUnpriced
            : undefined,
        ]
          .filter((note): note is string => note !== undefined)
          .join(' · ') || undefined;
  // Model facts mint in a burst when a session retires (the end-of-interval
  // sweep), so the live 5-minute window is empty on a busy pipeline almost all
  // the time. Drive the rate dials off whichever window actually has model
  // activity: the live window when it does, else the rolling 24h average. With
  // neither, the dials read unavailable — a structural zero would render as a
  // real "0 / min", which it is not.
  const rateWindow: { totals: UsageTotals; seconds: number; basis?: string } | null =
    !usageAvailable
      ? null
      : usage.recent.invocations > 0
        ? { totals: usage.recent, seconds: usage.recent_window_secs }
        : last24h !== undefined && last24h.invocations > 0
          ? { totals: last24h, seconds: SECONDS_PER_DAY, basis: COCKPIT.rateBasis24h }
          : null;
  const recentTokens = rateWindow ? tokensPerMinute(rateWindow.totals, rateWindow.seconds) : null;
  const recentBurn = rateWindow ? burnPerHour(rateWindow.totals, rateWindow.seconds) : null;
  const activeSessionsFromStatus = status?.session_counts_detail?.active;
  const activeSessions =
    activeSessionsFromStatus ??
    (sessions === undefined
      ? null
      : (sessions.items ?? []).filter((session) => session.running).length);
  const segments = useMemo(
    () => pipelineSegments(canonicalRuns?.status_counts ?? null),
    [canonicalRuns?.status_counts],
  );
  const contextMeters = useMemo(
    () =>
      (sessions?.items ?? [])
        .filter(
          (session) =>
            session.running &&
            typeof session.context_pct === 'number' &&
            Number.isFinite(session.context_pct),
        )
        .sort((a, b) => (b.context_pct ?? 0) - (a.context_pct ?? 0))
        .slice(0, 8)
        .map((session) => ({
          id: session.id,
          label: session.title || session.session_name || session.template,
          value: session.context_pct ?? 0,
          href: '/agents',
        })),
    [sessions?.items],
  );
  const rings = useMemo(() => {
    if (richRuns === undefined || richRuns.status === 'error') return [];
    return [...richRuns.data.lanes, ...richRuns.data.blockedLanes]
      .slice(0, MAX_RINGS)
      .map(laneToRing);
  }, [richRuns]);

  const feedState: LampState = runProjection.sseState === 'open' ? 'healthy' : 'unknown';
  const statusStale = status !== undefined && statusReading.stale;
  const statusPartial = status?.partial === true;
  const statusProvenance = statusStale
    ? COCKPIT.provenance.stale
    : statusPartial
      ? COCKPIT.provenance.partial
      : null;
  const lamps = [
    {
      key: 'feed',
      label: COCKPIT.lamp.feed,
      value: connectionLabel(runProjection.sseState),
      state: feedState,
      href: '/activity',
    },
    status === undefined
      ? {
          key: 'store',
          label: COCKPIT.lamp.store,
          value: COCKPIT.unavailable,
          state: 'unknown' as const,
          href: '/health',
        }
      : status.store_health === undefined
        ? {
            key: 'store',
            label: COCKPIT.lamp.store,
            value: COCKPIT.notReported,
            state: 'unknown' as const,
            href: '/health',
          }
        : {
            key: 'store',
            label: COCKPIT.lamp.store,
            value:
              statusProvenance === null
                ? COCKPIT.storeHealth[storeHealthKey(status.store_health)]
                : COCKPIT.lastReported(
                    statusProvenance,
                    COCKPIT.storeHealth[storeHealthKey(status.store_health)],
                  ),
            state:
              statusProvenance !== null
                ? ('unknown' as const)
                : storeHealthKey(status.store_health) !== 'healthy'
                  ? ('warning' as const)
                  : ('healthy' as const),
            href: '/health',
          },
    status === undefined
      ? {
          key: 'mail',
          label: COCKPIT.lamp.mail,
          value: COCKPIT.unavailable,
          state: 'unknown' as const,
          href: '/mail',
        }
      : {
          key: 'mail',
          label: COCKPIT.lamp.mail,
          value:
            statusProvenance === null
              ? COCKPIT.unread(status.mail.unread)
              : COCKPIT.lastReported(statusProvenance, COCKPIT.unread(status.mail.unread)),
          state:
            statusProvenance !== null
              ? ('unknown' as const)
              : status.mail.unread > 0
                ? ('warning' as const)
                : ('healthy' as const),
          href: '/mail',
        },
    status === undefined
      ? {
          key: 'agents',
          label: COCKPIT.lamp.agents,
          value: COCKPIT.unavailable,
          state: 'unknown' as const,
          href: '/agents',
        }
      : {
          key: 'agents',
          label: COCKPIT.lamp.agents,
          value: (() => {
            const reading =
              status.agents.quarantined > 0
                ? COCKPIT.quarantined(status.agents.quarantined)
                : COCKPIT.agentsRunning(status.agents.running, status.agents.total);
            return statusProvenance === null
              ? reading
              : COCKPIT.lastReported(statusProvenance, reading);
          })(),
          state:
            statusProvenance !== null
              ? ('unknown' as const)
              : status.agents.quarantined > 0 || status.agents.suspended > 0
                ? ('warning' as const)
                : ('healthy' as const),
          href: '/agents',
        },
  ];

  const usageNote = readingNote(usageReading, COCKPIT.source.usage, usageDomainNote);
  // Rate dials say which window they read so a 24h-average fallback never
  // masquerades as a live-window rate.
  const rateNote =
    [rateWindow?.basis, usageNote]
      .filter((note): note is string => note !== undefined)
      .join(' · ') || undefined;
  const statusNote = readingNote(
    statusReading,
    COCKPIT.source.cityStatus,
    status?.partial ? COCKPIT.cityStatusPartial : undefined,
  );
  const runsNote = readingNote(
    runsReading,
    COCKPIT.source.runStates,
    canonicalRuns?.partial ? COCKPIT.runProjectionPartial : undefined,
  );
  const sessionsNote = readingNote(
    sessionsReading,
    COCKPIT.source.sessions,
    sessions?.partial ? COCKPIT.sessionListPartial : undefined,
  );
  const activeSessionsNote = activeSessionsFromStatus === undefined ? sessionsNote : statusNote;
  const ringsNote =
    richRuns === undefined
      ? runProjection.loading
        ? COCKPIT.loadingRunProgress
        : COCKPIT.runProgressUnavailable
      : richRuns.status === 'error'
        ? COCKPIT.runProgressUnavailable
        : richRuns.status === 'stale'
          ? COCKPIT.runProgressStale
          : rings.length === 0
            ? COCKPIT.noRunsInFlight
            : undefined;

  const synopsis = COCKPIT.synopsis(
    city,
    formatCount(activeSessions),
    formatCount(canonicalRuns?.status_counts.active),
    usageAvailable
      ? formatCompact(
          usage.today.input_tokens +
            usage.today.output_tokens +
            usage.today.cache_read_tokens +
            usage.today.cache_creation_tokens,
        )
      : '—',
  );

  return (
    <section>
      <PageHeader
        title={COCKPIT.title}
        synopsis={synopsis}
        meta={
          <>
            <SseIndicator state={sseState} />
            <button
              type="button"
              aria-pressed={paused}
              onClick={() => setPaused((current) => !current)}
              className="focus-mark min-h-6 border-b border-rule text-fg-muted hover:text-fg"
            >
              {paused ? COCKPIT.resumeInstruments : COCKPIT.pauseInstruments}
            </button>
          </>
        }
      />

      <NeedsYouStrip items={attention.topItems} />

      <div className="mb-8">
        <ActivityTrace
          samples={activitySamples}
          available={usageAvailable}
          note={
            usageNote ?? (activitySamples.length === 0 ? COCKPIT.waitingFirstSample : undefined)
          }
        />
      </div>

      <div
        className="mb-8 grid items-start justify-items-center gap-x-4 gap-y-8 [grid-template-columns:repeat(auto-fit,minmax(150px,1fr))]"
        data-testid="dial-grid"
      >
        <Odometer
          label={COCKPIT.modelCallsToday}
          value={usageAvailable ? usage.today.invocations : null}
          note={
            usageAvailable
              ? [COCKPIT.estimatedToday(formatUsd(usage.today.cost_usd_estimate)), usageNote]
                  .filter((note): note is string => note !== undefined)
                  .join(' · ')
              : usageNote
          }
        />
        <Gauge
          label={COCKPIT.activeSessions}
          value={activeSessions}
          max={Math.max(10, (activeSessions ?? 0) * 1.25)}
          formatted={formatCount(activeSessions)}
          href="/agents"
          note={activeSessionsNote}
        />
        <Gauge
          label={COCKPIT.tokensPerMinute}
          value={recentTokens}
          max={Math.max(1_000, (recentTokens ?? 0) * 1.25)}
          formatted={recentTokens === null ? '—' : formatCompact(recentTokens)}
          href="/activity"
          note={rateNote}
        />
        <Gauge
          label={COCKPIT.burnPerHour}
          value={recentBurn}
          max={Math.max(10, (recentBurn ?? 0) * 1.25)}
          formatted={recentBurn === null ? '—' : formatUsd(recentBurn)}
          href="/activity"
          note={rateNote}
        />
      </div>

      <section className="mb-8" aria-labelledby="last24h-title">
        <h2 id="last24h-title" className="mb-2 text-label uppercase tracking-wider text-fg-faint">
          {COCKPIT.last24Hours}
        </h2>
        <div
          className="grid items-start justify-items-center gap-x-4 gap-y-4 [grid-template-columns:repeat(auto-fit,minmax(120px,1fr))]"
          data-testid="last24h-grid"
        >
          <StatTile
            label={COCKPIT.tokensIn}
            value={
              usageAvailable && last24h !== undefined ? formatCompact(last24h.input_tokens) : null
            }
          />
          <StatTile
            label={COCKPIT.tokensOut}
            value={
              usageAvailable && last24h !== undefined ? formatCompact(last24h.output_tokens) : null
            }
          />
          <StatTile
            label={COCKPIT.modelCalls}
            value={
              usageAvailable && last24h !== undefined ? formatCount(last24h.invocations) : null
            }
          />
          <StatTile
            label={COCKPIT.estCost}
            value={
              usageAvailable && last24h !== undefined ? formatUsd(last24h.cost_usd_estimate) : null
            }
          />
        </div>
        {usageNote && <InstrumentNote>{usageNote}</InstrumentNote>}
      </section>

      <section className="mb-8" aria-labelledby="run-state-title">
        <h2 id="run-state-title" className="mb-2 text-label uppercase tracking-wider text-fg-faint">
          {COCKPIT.runsInFlightCanonical}
        </h2>
        <PipelineBar segments={segments} available={canonicalRuns !== undefined} />
        {runsNote && <InstrumentNote>{runsNote}</InstrumentNote>}
      </section>

      <div className="grid grid-cols-1 gap-10 lg:[grid-template-columns:5fr_4fr_3fr]">
        <section aria-labelledby="context-title">
          <h2 id="context-title" className="mb-2 text-label uppercase tracking-wider text-fg-faint">
            {COCKPIT.liveSessionContext}
          </h2>
          <ContextMeters meters={contextMeters} />
          {(sessionsNote || contextMeters.length === 0) && (
            <InstrumentNote>{sessionsNote ?? COCKPIT.noLiveSessionContext}</InstrumentNote>
          )}
        </section>

        <section aria-labelledby="progress-title">
          <h2
            id="progress-title"
            className="mb-2 text-label uppercase tracking-wider text-fg-faint"
          >
            {COCKPIT.formulaRunProgress}
          </h2>
          <RunRings runs={rings} />
          {ringsNote && <InstrumentNote>{ringsNote}</InstrumentNote>}
        </section>

        <section aria-labelledby="systems-title">
          <h2 id="systems-title" className="mb-2 text-label uppercase tracking-wider text-fg-faint">
            {COCKPIT.systems}
          </h2>
          <StatusLamps lamps={lamps} />
        </section>
      </div>
    </section>
  );
}

function usePoll(
  refresh: () => Promise<void>,
  loading: boolean,
  pausedRef: MutableRefObject<boolean>,
  pollMs: number = POLL_MS,
) {
  useEffect(() => {
    // A fixed interval can supersede every response that takes longer than the
    // cadence because useCachedData publishes only its latest run. Keep one
    // timer instead: poll after settlement, or elect a recovery attempt after
    // the supervisor request budget if a broken fetch never settles.
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function schedule(delay: number) {
      if (stopped) return;
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(run, delay);
    }

    function run() {
      timer = undefined;
      // A hidden tab reads nothing: its event stream is released too (see
      // hooks/cityEventHub), so without this the fallback cadence would make a
      // background home poll faster than a visible one.
      if (pausedRef.current || document.hidden) {
        schedule(pollMs);
        return;
      }

      const pending = refresh();
      schedule(SUPERVISOR_REQUEST_TIMEOUT_MS);
      void pending.then(
        () => schedule(pollMs),
        () => schedule(pollMs),
      );
    }

    schedule(loading ? SUPERVISOR_REQUEST_TIMEOUT_MS : pollMs);
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [loading, pausedRef, pollMs, refresh]);
}

function useFrozenWhilePaused<T>(live: T, paused: boolean): T {
  const valueRef = useRef(live);
  if (!paused) valueRef.current = live;
  return valueRef.current;
}

function useReadingSnapshot<T>(
  state: {
    data: T | undefined;
    loading: boolean;
    error: string | null;
    fetchedAt: string | undefined;
  },
  key: string,
) {
  const failedRef = useRef<{ key: string; data: T; fetchedAt: string | undefined } | null>(null);
  if (failedRef.current?.key !== key) failedRef.current = null;

  if (state.error !== null && state.data !== undefined) {
    failedRef.current = { key, data: state.data, fetchedAt: state.fetchedAt };
  } else if (failedRef.current !== null && !state.loading) {
    failedRef.current = null;
  }

  const failed = failedRef.current;
  return {
    data: failed?.data ?? state.data,
    loading: state.loading,
    fetchedAt: failed?.fetchedAt ?? state.fetchedAt,
    stale: failed !== null,
  };
}

function readingNote<T>(
  state: {
    data: T | undefined;
    loading: boolean;
    fetchedAt: string | undefined;
    stale: boolean;
  },
  label: string,
  domainNote?: string,
): string | undefined {
  if (state.data === undefined) {
    if (state.loading) return COCKPIT.loadingSource(label);
    return COCKPIT.sourceUnavailable(label);
  }
  if (state.stale) {
    return COCKPIT.sourceStale(label);
  }
  if (domainNote) return domainNote;
  return undefined;
}

function storeHealthKey(
  storeHealth: NonNullable<StatusBody['store_health']>,
): keyof typeof COCKPIT.storeHealth {
  const lastMaintenanceStatus = storeHealth.last_gc_status?.trim();
  if (lastMaintenanceStatus && lastMaintenanceStatus !== 'success') return 'maintenanceFailed';
  return storeHealth.warning ? 'maintenanceOverdue' : 'healthy';
}

function NeedsYouStrip({
  items,
}: {
  items: readonly { id: string; title: string; href?: string; severity: string }[];
}) {
  const item = items.find((candidate) => candidate.severity === 'attention');
  if (!item) return null;
  const body = (
    <>
      <span className="mr-2 uppercase tracking-wider">{COCKPIT.needsYou}</span>
      <span className="text-fg">{item.title}</span>
    </>
  );
  return (
    <div className="mb-8 border-y border-accent/30 py-2 text-label text-accent">
      {item.href ? (
        <Link to={item.href} className="focus-mark inline-block min-h-6 no-underline">
          {body}
        </Link>
      ) : (
        body
      )}
    </div>
  );
}

function connectionLabel(state: string): string {
  switch (state) {
    case 'open':
      return COCKPIT.connection.open;
    case 'connecting':
      return COCKPIT.connection.connecting;
    case 'degraded':
      return COCKPIT.connection.degraded;
    default:
      return COCKPIT.connection.disconnected;
  }
}

function formatCount(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? String(Math.max(0, Math.round(value)))
    : '—';
}

function formatCompact(value: number): string {
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(
    Math.max(0, value),
  );
}

function formatUsd(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
  }).format(Math.max(0, value));
}
