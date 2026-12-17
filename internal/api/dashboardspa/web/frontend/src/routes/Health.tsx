import { useCallback, type ReactNode } from 'react';
import type {
  DoltNomsTrend,
  HealthMetric,
  LocalToolVersion,
  LocalToolVersions,
  RigStoreHealth,
  RigStoreHealthReport,
  RigStoreHealthUnavailableReason,
  RigStoreRollup,
  SupervisorStatusReport,
  SystemHealth,
} from 'gas-city-dashboard-shared';
import { api, formatApiError } from '../api/client';
import { getActiveCity } from '../api/cityBase';
import { useAttentionModel } from '../attention/context';
import { attentionSectionProps, prefixedAttentionSeverity } from '../attention/routeHighlight';
import { Button } from '../components/Button';
import { PageHeader } from '../components/PageHeader';
import { SseIndicator } from '../components/SseIndicator';
import { StatusBadge, type StatusTone } from '../components/StatusBadge';
import type {
  HealthOutputBody,
  StatusBody,
  StatusStoreHealth,
  StatusWorkCounts,
} from 'gas-city-dashboard-shared/pc-supervisor';
import { useCachedData } from '../hooks/useCachedData';
import { useVisibleRefresh } from '../hooks/useVisibleRefresh';
import { useGcEventRefresh } from '../hooks/useGcEvents';
import { HEALTH_EVENT_PREFIXES, isHealthEvent, LIVE_COALESCE_MS } from '../hooks/liveRefresh';
import { formatHumanSize } from '../lib/format';
import { formatShortDate } from '../hooks/time';
import { supervisorApiForRequestBudget } from '../supervisor/client';
import { COMMON } from '../lib/ko/common';
import {
  HEALTH,
  formatHealthDuration,
  maintenanceStatusLabel,
  supervisorStatusLabel,
} from '../lib/ko/health';

const HEALTH_SUPERVISOR_REQUEST_TIMEOUT_MS = 2_500;
const UNAVAILABLE_METRIC = HEALTH.unavailableMetric;

export function HealthPage() {
  const attention = useAttentionModel();
  const cityName = getActiveCity();
  const systemHealth = useCachedData('health:system', fetchSystemHealth);
  const supervisorHealth = useCachedData(
    `health:supervisor:${cityName ?? 'no-city'}`,
    fetchSupervisorHealth,
  );
  const supervisorStatusCache = useCachedData(
    `health:status:${cityName ?? 'no-city'}`,
    fetchSupervisorStatus,
  );
  const localToolVersions = useCachedData('health:local-tools', fetchLocalToolVersions);
  const doltNomsTrend = useCachedData(
    `health:dolt-noms-trend:${cityName ?? 'no-city'}`,
    fetchDoltNomsTrend,
  );
  const rigStoreHealth = useCachedData(
    `health:rig-store:${cityName ?? 'no-city'}`,
    fetchRigStoreHealth,
  );
  const refreshSystemHealth = systemHealth.refresh;
  const refreshSupervisorHealth = supervisorHealth.refresh;
  const refreshSupervisorStatus = supervisorStatusCache.refresh;
  const refreshLocalToolVersions = localToolVersions.refresh;
  const refreshDoltNomsTrend = doltNomsTrend.refresh;
  const refreshRigStoreHealth = rigStoreHealth.refresh;
  const sourceLoading =
    systemHealth.loading ||
    supervisorHealth.loading ||
    supervisorStatusCache.loading ||
    localToolVersions.loading ||
    doltNomsTrend.loading ||
    rigStoreHealth.loading;
  const error =
    [
      systemHealth.error,
      supervisorHealth.error,
      supervisorStatusCache.error,
      localToolVersions.error,
      doltNomsTrend.error,
      rigStoreHealth.error,
    ]
      .filter((value): value is string => value !== null)
      .join('; ') || null;
  const refresh = useCallback(async () => {
    await Promise.all([
      refreshSystemHealth(),
      refreshSupervisorHealth(),
      refreshSupervisorStatus(),
      refreshLocalToolVersions(),
      refreshDoltNomsTrend(),
      refreshRigStoreHealth(),
    ]);
  }, [
    refreshDoltNomsTrend,
    refreshLocalToolVersions,
    refreshRigStoreHealth,
    refreshSupervisorHealth,
    refreshSupervisorStatus,
    refreshSystemHealth,
  ]);
  const healthState = systemHealth.data ?? null;
  const health = healthState?.status === 'available' ? healthState.data : null;
  const healthError = healthState?.status === 'unavailable' ? healthState.error : null;
  const supervisor = supervisorHealth.data ?? null;
  const status = supervisorStatusCache.data ?? null;
  const localTools = localToolVersions.data ?? null;
  const trend = doltNomsTrend.data ?? null;
  const rigStores = rigStoreHealth.data ?? null;
  const rigStoreSummary = rigStores ? rigStoreSummaryStatus(rigStores) : undefined;
  const hasAnyData =
    healthState !== null ||
    supervisor !== null ||
    status !== null ||
    localTools !== null ||
    trend !== null ||
    rigStores !== null;
  const hostMemoryFreeRatio = health === null ? null : memoryFreeRatio(health);
  const hostHealthStatus = health ? hostStatus(health) : undefined;
  const supervisorAttention = prefixedAttentionSeverity(attention, 'health', [
    'health:supervisor-',
  ]);
  const hostAttention = prefixedAttentionSeverity(attention, 'health', [
    'health:load-',
    'health:memory-',
  ]);
  const adminAttention = prefixedAttentionSeverity(attention, 'health', ['health:dashboard-']);
  const doltNomsAttention = prefixedAttentionSeverity(attention, 'health', ['health:dolt-noms-']);

  // Live: supervisor, controller, store and provider events re-read the
  // supervisor-side readings at once instead of waiting for the 30s poll. The
  // host machine readings and tool versions have no event and stay on the poll.
  const sseState = useGcEventRefresh(
    HEALTH_EVENT_PREFIXES,
    () => {
      void refreshSupervisorHealth();
      void refreshSupervisorStatus();
      void refreshRigStoreHealth();
      void refreshDoltNomsTrend();
    },
    { coalesceMs: LIVE_COALESCE_MS.heavy, matches: isHealthEvent },
  );

  useVisibleRefresh(refresh, 30_000);

  return (
    <section>
      <PageHeader
        title={HEALTH.title}
        synopsis={hasAnyData ? buildSynopsis(health, supervisor) : HEALTH.readingSynopsis}
        meta={
          <>
            <SseIndicator state={sseState} />
            {error && (
              <span className="normal-case text-body text-accent" role="alert">
                {error}
              </span>
            )}
            <Button size="sm" onClick={() => void refresh()}>
              {sourceLoading && !hasAnyData ? COMMON.loading : COMMON.refresh}
            </Button>
          </>
        }
      />

      {hasAnyData ? (
        <div className="space-y-12">
          <Section
            title={HEALTH.sections.supervisor}
            attention={supervisorAttention}
            {...(supervisor ? { status: supervisorStatus(supervisor) } : {})}
          >
            {supervisor === null ? (
              <p className="text-body text-fg-muted italic">{HEALTH.supervisorLoading}</p>
            ) : supervisor.status === 'available' ? (
              <KvList>
                {/* izgc F7/F8: city + version are optional per supervisor's
                    OpenAPI. Absence is itself a wire-drift signal — render
                    in 'warn' tone rather than coalescing to a glanceable
                    em-dash, so the operator notices the regression. */}
                {supervisor.data.city !== undefined ? (
                  <Kv label={HEALTH.kv.city} value={supervisor.data.city} />
                ) : (
                  <Kv label={HEALTH.kv.city} value={HEALTH.notReportedBySupervisor} tone="warn" />
                )}
                {supervisor.data.version !== undefined ? (
                  <Kv label={HEALTH.kv.version} value={supervisor.data.version} />
                ) : (
                  <Kv
                    label={HEALTH.kv.version}
                    value={HEALTH.notReportedBySupervisor}
                    tone="warn"
                  />
                )}
                <Kv label={HEALTH.kv.uptime} value={formatDuration(supervisor.data.uptime_sec)} />
                <Kv
                  label={HEALTH.kv.status}
                  value={supervisorStatusLabel(supervisor.data.status)}
                />
              </KvList>
            ) : (
              <p className="text-body text-accent">{HEALTH.supervisorUnreachable}</p>
            )}
          </Section>

          <Section
            title={HEALTH.sections.host}
            attention={hostAttention}
            {...(hostHealthStatus ? { status: hostHealthStatus } : {})}
          >
            {healthState === null ? (
              <p className="text-body text-fg-muted italic">{HEALTH.hostLoading}</p>
            ) : health === null ? (
              <p className="text-body text-accent">{HEALTH.hostUnavailable(healthError)}</p>
            ) : (
              <KvList>
                <Kv
                  label={HEALTH.kv.cpus}
                  value={formatPositiveInteger(health.host.cpu_count)}
                  {...(!isPositiveInteger(health.host.cpu_count) ? { tone: 'warn' as const } : {})}
                />
                <Kv
                  label={HEALTH.kv.load}
                  value={formatLoadAverages(health)}
                  {...(!hasValidHostComputeTelemetry(health) ||
                  loadAverage1(health) > health.host.cpu_count
                    ? { tone: 'warn' as const }
                    : {})}
                />
                <Kv
                  label={HEALTH.kv.memoryFree}
                  value={formatMemoryFree(health)}
                  {...(hostMemoryFreeRatio === null || hostMemoryFreeRatio < 0.1
                    ? { tone: 'warn' as const }
                    : {})}
                />
                <Kv
                  label={HEALTH.kv.hostUptime}
                  value={formatHealthMetricDuration(health.host.uptime)}
                  {...(!hasPositiveMetricValue(health.host.uptime)
                    ? { tone: 'warn' as const }
                    : {})}
                />
              </KvList>
            )}
          </Section>

          <Section title={HEALTH.sections.admin} attention={adminAttention}>
            {healthState === null ? (
              <p className="text-body text-fg-muted italic">{HEALTH.adminLoading}</p>
            ) : health === null ? (
              <p className="text-body text-accent">{HEALTH.adminUnavailable(healthError)}</p>
            ) : (
              <KvList>
                <Kv
                  label={HEALTH.kv.pid}
                  value={formatPositiveInteger(health.admin.pid)}
                  {...(!isPositiveInteger(health.admin.pid) ? { tone: 'warn' as const } : {})}
                />
                <Kv
                  label={HEALTH.kv.uptime}
                  value={formatPositiveDuration(health.admin.uptime_sec)}
                  {...(!isPositiveFinite(health.admin.uptime_sec) ? { tone: 'warn' as const } : {})}
                />
                <Kv
                  label={HEALTH.kv.rss}
                  value={formatHealthMetricSize(health.admin.rss)}
                  {...(!hasPositiveMetricValue(health.admin.rss) ? { tone: 'warn' as const } : {})}
                />
                <Kv
                  label={HEALTH.kv.heapUsed}
                  value={formatPositiveSize(health.admin.heap_used_bytes)}
                  {...(!isPositiveFinite(health.admin.heap_used_bytes)
                    ? { tone: 'warn' as const }
                    : {})}
                />
                <Kv label={HEALTH.kv.node} value={health.admin.node_version} />
              </KvList>
            )}
          </Section>

          <Section title={HEALTH.sections.toolVersions}>
            <ToolVersionsTable state={localTools} />
          </Section>

          <Section title={HEALTH.sections.diagnostics}>
            <div className="space-y-8">
              <DoltUsageBlock usage={doltUsageOf(status)} />
              <BeadsUsageBlock usage={beadsUsageOf(status)} />
            </div>
          </Section>

          <Section
            title={HEALTH.sections.rigStores}
            meta={rigStoreMeta(rigStores)}
            {...(rigStoreSummary ? { status: rigStoreSummary } : {})}
          >
            <RigStoreHealthBlock report={rigStores} />
          </Section>

          <Section title={HEALTH.sections.storeThresholds}>
            <ConfigComparison comparison={configComparisonOf(status)} />
          </Section>

          <Section
            title={HEALTH.sections.doltNoms}
            attention={doltNomsAttention}
            meta={
              trend && trend.samples.length > 0
                ? HEALTH.doltNomsSamples(trend.samples.length)
                : undefined
            }
          >
            {trend === null ? (
              <p className="text-body text-fg-muted italic">{COMMON.loadingDots}</p>
            ) : !trend.available ? (
              <p className="text-body text-fg-muted italic">
                {HEALTH.doltNomsUnavailable(doltUnavailableCopy(trend.reason))}
              </p>
            ) : trend.samples.length === 0 ? (
              <p className="text-body text-fg-muted italic">{HEALTH.doltNomsNoSamples}</p>
            ) : (
              <Sparkline samples={trend.samples} />
            )}
          </Section>
        </div>
      ) : (
        <p className="text-body text-fg-muted italic">{COMMON.loadingDots}</p>
      )}
    </section>
  );
}

function Section({
  title,
  status,
  meta,
  attention,
  children,
}: {
  title: string;
  status?: { tone: StatusTone; label: string };
  meta?: ReactNode;
  attention?: ReturnType<typeof prefixedAttentionSeverity>;
  children: ReactNode;
}) {
  return (
    <section {...attentionSectionProps(attention ?? null)}>
      <header className="flex items-baseline justify-between gap-4 mb-4 pb-2 border-b border-rule">
        <h2 className="text-headline font-semibold text-fg">{title}</h2>
        <div className="flex items-baseline gap-4">
          {meta && (
            <span className="text-label uppercase tracking-wider text-fg-muted">{meta}</span>
          )}
          {status && <StatusBadge tone={status.tone} label={status.label} />}
        </div>
      </header>
      {children}
    </section>
  );
}

function KvList({ children }: { children: ReactNode }) {
  // Two-column typeset list. Label left, value right, hairlines
  // between rows. Tabular numerals for value alignment.
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-8 gap-y-3 max-w-prose">{children}</dl>
  );
}

function Kv({ label, value, tone }: { label: string; value: string; tone?: 'warn' | 'stuck' }) {
  const valueColor = tone === 'warn' ? 'text-warn' : tone === 'stuck' ? 'text-accent' : 'text-fg';
  return (
    <>
      <dt className="text-body text-fg-muted">{label}</dt>
      <dd className={`text-body tnum font-medium ${valueColor}`}>{value}</dd>
    </>
  );
}

type DiagnosticDatum<T> =
  | { status: 'available'; value: T; source: string; stale?: string }
  | { status: 'unavailable'; reason: string };

interface ConfigComparisonRow {
  label: string;
  recommended: string;
  loaded: string;
  withinRecommendation: boolean;
}

function ToolVersionsTable({ state }: { state: LocalToolVersionsState | null }) {
  if (state === null) {
    return <p className="text-body text-fg-muted italic">{HEALTH.tools.loading}</p>;
  }
  if (state.status === 'unavailable') {
    return (
      <p className="text-body text-fg-muted italic">{HEALTH.tools.unavailable(state.error)}</p>
    );
  }
  // pc first (it frames the section), then the tools the operator most often
  // checks. A plain passthrough of each installed version — pc owns version-floor
  // policy, so the panel reports what is installed without judging it.
  const rows: { label: string; tool: LocalToolVersion }[] = [
    { label: 'pc', tool: state.data.pc },
    { label: 'bd', tool: state.data.beads },
    { label: 'dolt', tool: state.data.dolt },
  ];
  return (
    <div className="grid grid-cols-[1fr_max-content] gap-x-8 gap-y-3 max-w-prose">
      <div className="text-label uppercase tracking-wider text-fg-muted">{HEALTH.tools.tool}</div>
      <div className="text-label uppercase tracking-wider text-fg-muted text-right">
        {HEALTH.tools.installed}
      </div>
      {rows.map((row) => (
        <ToolVersionRow key={row.label} label={row.label} tool={row.tool} />
      ))}
    </div>
  );
}

function ToolVersionRow({ label, tool }: { label: string; tool: LocalToolVersion }) {
  // `contents` makes the row's cells participate directly in the parent grid.
  return (
    <div className="contents" data-tool-version-row={label}>
      <div className="text-body text-fg">{label}</div>
      <div className="text-right">
        {tool.status === 'available' ? (
          <span className="text-body tnum font-medium text-fg">{tool.version}</span>
        ) : (
          <div className="space-y-1">
            <div className="text-body tnum font-medium text-warn">
              {HEALTH.tools.probeUnavailable}
            </div>
            <div className="text-label text-fg-muted normal-case">{tool.reason}</div>
          </div>
        )}
      </div>
    </div>
  );
}

function DoltUsageBlock({ usage }: { usage: DiagnosticDatum<StatusStoreHealth> }) {
  if (usage.status === 'unavailable') {
    return <UnavailableNote heading={HEALTH.doltUsage} reason={usage.reason} />;
  }
  const u = usage.value;
  return (
    <div className="space-y-2">
      <h3 className="text-label uppercase tracking-wider text-fg-muted">{HEALTH.doltUsage}</h3>
      {usage.stale !== undefined && <StaleNote message={usage.stale} />}
      <KvList>
        <Kv label={HEALTH.kv.onDiskSize} value={formatHumanSize(statusNumber(u.size_bytes))} />
        <Kv label={HEALTH.kv.liveRows} value={u.live_rows.toLocaleString()} />
        <Kv label={HEALTH.kv.mbPerRow} value={u.ratio_mb_per_row.toString()} />
        <Kv
          label={HEALTH.kv.lastMaintenance}
          value={
            u.last_gc_status !== undefined
              ? maintenanceStatusLabel(u.last_gc_status)
              : HEALTH.notReported
          }
          {...(u.last_gc_status !== undefined && u.last_gc_status !== 'success'
            ? { tone: 'warn' as const }
            : {})}
        />
        {u.last_gc_at !== undefined && (
          <Kv label={HEALTH.kv.lastMaintenanceAt} value={formatShortDate(u.last_gc_at)} />
        )}
        <Kv label={HEALTH.kv.storePath} value={u.path} />
      </KvList>
    </div>
  );
}

function BeadsUsageBlock({ usage }: { usage: DiagnosticDatum<StatusWorkCounts> }) {
  if (usage.status === 'unavailable') {
    return <UnavailableNote heading={HEALTH.beadsUsage} reason={usage.reason} />;
  }
  const u = usage.value;
  return (
    <div className="space-y-2">
      <h3 className="text-label uppercase tracking-wider text-fg-muted">{HEALTH.beadsUsage}</h3>
      {usage.stale !== undefined && <StaleNote message={usage.stale} />}
      <KvList>
        <Kv label={HEALTH.kv.open} value={u.open.toString()} />
        <Kv label={HEALTH.kv.ready} value={u.ready.toString()} />
        <Kv label={HEALTH.kv.inProgress} value={u.in_progress.toString()} />
      </KvList>
    </div>
  );
}

function RigStoreHealthBlock({ report }: { report: RigStoreHealthReport | null }) {
  if (report === null) {
    return <p className="text-body text-fg-muted italic">{HEALTH.rigStores.loading}</p>;
  }
  if (!report.available && report.rigs.length === 0) {
    return (
      <p className="text-body text-fg-muted italic">
        {HEALTH.rigStores.unavailable(rigStoreUnavailableCopy(report.reason))}
      </p>
    );
  }
  // Sort worst-first so a degraded store is never buried below healthy ones.
  const rigs = [...report.rigs].sort((a, b) => rollupRank(b.rollup) - rollupRank(a.rollup));
  return (
    <div className="space-y-6 max-w-prose">
      {!report.available && (
        <p className="text-body text-warn italic">
          {HEALTH.showingLastSample(rigStoreUnavailableCopy(report.reason))}
        </p>
      )}
      {rigs.map((rig) => (
        <RigStoreRow key={rig.rig} rig={rig} />
      ))}
    </div>
  );
}

function RigStoreRow({ rig }: { rig: RigStoreHealth }) {
  const status = rigRollupStatus(rig);
  return (
    <div className="space-y-2 border-b border-rule pb-4 last:border-b-0">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-body font-medium text-fg">{rig.rig}</span>
        <StatusBadge tone={status.tone} label={status.label} />
      </div>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1">
        <Kv
          label={HEALTH.kv.doltServer}
          value={rigDoltServerValue(rig)}
          {...(rig.doltConnected === false ? { tone: 'stuck' as const } : {})}
        />
      </dl>
      {rig.problems.length > 0 && (
        <ul className="space-y-1">
          {rig.problems.map((p) => (
            <li
              key={`${p.category}/${p.name}`}
              className={`text-label ${p.status === 'error' ? 'text-accent' : 'text-warn'}`}
            >
              {p.name}: {p.message}
            </li>
          ))}
        </ul>
      )}
      {rig.note !== undefined && <p className="text-label text-fg-muted italic">{rig.note}</p>}
    </div>
  );
}

function rigDoltServerValue(rig: RigStoreHealth): string {
  const endpoint = rig.doltEndpoint ?? HEALTH.rigStores.noEndpoint;
  if (rig.doltConnected === true) return HEALTH.rigStores.serverUp(endpoint);
  if (rig.doltConnected === false) return HEALTH.rigStores.serverDown(endpoint);
  return HEALTH.rigStores.serverUnknown(endpoint);
}

function rigRollupStatus(rig: RigStoreHealth): { tone: StatusTone; label: string } {
  switch (rig.rollup) {
    case 'ok':
      return { tone: 'ok', label: HEALTH.badge.healthy };
    case 'warn':
      return { tone: 'warn', label: HEALTH.badge.warnings };
    case 'down':
      if (!rig.reachable) return { tone: 'stuck', label: HEALTH.badge.unreachable };
      if (rig.doltConnected === false) return { tone: 'stuck', label: HEALTH.badge.doltDown };
      return { tone: 'stuck', label: HEALTH.badge.errors };
  }
}

function rollupRank(rollup: RigStoreRollup): number {
  return rollup === 'down' ? 2 : rollup === 'warn' ? 1 : 0;
}

function rigStoreMeta(report: RigStoreHealthReport | null): string | undefined {
  if (report === null || report.rigs.length === 0) return undefined;
  const counts = { ok: 0, warn: 0, down: 0 };
  for (const rig of report.rigs) counts[rig.rollup] += 1;
  return HEALTH.rigStores.meta(counts.ok, counts.warn, counts.down);
}

function rigStoreSummaryStatus(
  report: RigStoreHealthReport,
): { tone: StatusTone; label: string } | undefined {
  if (report.rigs.some((r) => r.rollup === 'down')) {
    return { tone: 'stuck', label: HEALTH.badge.attention };
  }
  if (report.rigs.some((r) => r.rollup === 'warn')) {
    return { tone: 'warn', label: HEALTH.badge.warnings };
  }
  if (report.rigs.length > 0) return { tone: 'ok', label: HEALTH.badge.healthy };
  return undefined;
}

function rigStoreUnavailableCopy(reason: RigStoreHealthUnavailableReason): string {
  switch (reason) {
    case 'not_sampled_yet':
      return HEALTH.rigStores.reason.notSampledYet;
    case 'rig_list_failed':
      return HEALTH.rigStores.reason.rigListFailed;
    case 'fetch_failed':
      return HEALTH.rigStores.reason.fetchFailed;
  }
}

function ConfigComparison({ comparison }: { comparison: DiagnosticDatum<ConfigComparisonRow[]> }) {
  if (comparison.status === 'unavailable') {
    return (
      <p className="text-body text-fg-muted italic">
        {HEALTH.comparison.unavailable(comparison.reason)}
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {comparison.stale !== undefined && <StaleNote message={comparison.stale} />}
      <div className="grid grid-cols-[1fr_max-content_max-content] gap-x-8 gap-y-3 max-w-prose">
        <div className="text-label uppercase tracking-wider text-fg-muted">
          {HEALTH.comparison.setting}
        </div>
        <div className="text-label uppercase tracking-wider text-fg-muted text-right">
          {HEALTH.comparison.recommended}
        </div>
        <div className="text-label uppercase tracking-wider text-fg-muted text-right">
          {HEALTH.comparison.loaded}
        </div>
        {comparison.value.map((row) => (
          <ComparisonRow key={row.label} row={row} />
        ))}
      </div>
    </div>
  );
}

function ComparisonRow({ row }: { row: ConfigComparisonRow }) {
  const tone = row.withinRecommendation ? 'text-fg' : 'text-warn';
  return (
    <div className={`contents ${tone}`} data-comparison-row={row.label}>
      <div className={`text-body ${tone}`}>
        {row.label}
        {!row.withinRecommendation && (
          <span className="text-label uppercase tracking-wider text-warn">
            {HEALTH.comparison.over}
          </span>
        )}
      </div>
      <div className="text-body tnum text-fg-muted text-right">{row.recommended}</div>
      <div className={`text-body tnum font-medium text-right ${tone}`}>{row.loaded}</div>
    </div>
  );
}

function UnavailableNote({ heading, reason }: { heading: string; reason: string }) {
  return (
    <div className="space-y-2">
      <h3 className="text-label uppercase tracking-wider text-fg-muted">{heading}</h3>
      <p className="text-body text-fg-muted italic">{HEALTH.unavailableNote(reason)}</p>
    </div>
  );
}

// Warn-toned "showing last sample" line for cached diagnostics whose latest read
// failed, matching the rig-store-health stale affordance.
function StaleNote({ message }: { message: string }) {
  return <p className="text-body text-warn italic">{message}</p>;
}

function Sparkline({ samples }: { samples: { ts: string; bytes: number }[] }) {
  if (samples.length === 0) return null;
  const max = Math.max(...samples.map((s) => s.bytes));
  const min = Math.min(...samples.map((s) => s.bytes));
  const range = max - min || 1;
  const width = 600;
  const height = 60;
  const stepX = samples.length > 1 ? width / (samples.length - 1) : width;
  const points = samples
    .map((s, i) => {
      const x = i * stepX;
      const y = height - ((s.bytes - min) / range) * height;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <div className="space-y-3 max-w-prose">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="w-full h-16"
        aria-label={HEALTH.trendAriaLabel}
      >
        <polyline
          fill="none"
          stroke="currentColor"
          strokeWidth="1"
          className="text-accent"
          points={points}
        />
      </svg>
      <div className="flex items-baseline justify-between text-label uppercase tracking-wider text-fg-muted tnum">
        <span>{HEALTH.trendMin(formatHumanSize(min))}</span>
        <span>{HEALTH.trendMax(formatHumanSize(max))}</span>
      </div>
    </div>
  );
}

function doltUnavailableCopy(
  reason: Extract<DoltNomsTrend, { available: false }>['reason'],
): string {
  switch (reason) {
    case 'store_health_absent':
      return HEALTH.doltNomsReason.storeHealthAbsent;
    case 'sample_failed':
      return HEALTH.doltNomsReason.sampleFailed;
  }
}

type SupervisorHealthState =
  | { status: 'available'; data: HealthOutputBody }
  | { status: 'unavailable'; error: string };

type SystemHealthState =
  | { status: 'available'; data: SystemHealth }
  | { status: 'unavailable'; error: string };

type SupervisorStatusState =
  // `staleReason` is set when the data is the last good snapshot served after a
  // later sample failed (degraded, not blank) — drives the "showing last sample"
  // marker on the diagnostics widgets. null means the data is fresh.
  | {
      status: 'available';
      data: StatusBody;
      staleReason: Extract<SupervisorStatusReport, { available: false }>['reason'] | null;
    }
  | { status: 'unavailable'; error: string };

type LocalToolVersionsState =
  | { status: 'available'; data: LocalToolVersions }
  | { status: 'unavailable'; error: string };

async function fetchSystemHealth(): Promise<SystemHealthState> {
  try {
    return {
      status: 'available',
      data: await api.systemHealth(),
    };
  } catch (err) {
    return {
      status: 'unavailable',
      error: formatApiError(err, HEALTH.errors.hostHealthUnavailable),
    };
  }
}

async function fetchSupervisorHealth(): Promise<SupervisorHealthState> {
  const cityName = getActiveCity();
  if (cityName === null) {
    throw new Error(HEALTH.errors.noActiveCity);
  }
  try {
    return {
      status: 'available',
      data: await supervisorApiForRequestBudget(HEALTH_SUPERVISOR_REQUEST_TIMEOUT_MS).cityHealth(
        cityName,
      ),
    };
  } catch {
    return {
      status: 'unavailable',
      error: HEALTH.errors.supervisorHealthUnavailable,
    };
  }
}

function supervisorStatusUnavailableCopy(
  reason: Extract<SupervisorStatusReport, { available: false }>['reason'],
): string {
  switch (reason) {
    case 'not_sampled_yet':
      return HEALTH.errors.supervisorStatusWarming;
    case 'status_read_failed':
      return HEALTH.errors.supervisorStatusReadFailed;
  }
}

// Stale marker shown above cached diagnostics, mirroring the rig-store-health
// "Showing the last sample" affordance so a degraded snapshot is never mistaken
// for a fresh read.
function supervisorStatusStaleCopy(
  reason: Extract<SupervisorStatusReport, { available: false }>['reason'],
): string {
  return HEALTH.showingLastSample(supervisorStatusUnavailableCopy(reason));
}

// plasmacity-dashboard-4bol: read the dashboard backend's cached /status snapshot
// (sampled on the background ceiling) instead of racing the slow supervisor on a
// short interactive budget — live /status runs 10–38s (honki12345/plasma-city-dashboard#88).
// A degraded report still carries the last good status, so the store-thresholds /
// dolt-usage / beads-usage widgets show real (cached) data with a "stale" marker
// rather than "supervisor status unavailable".
async function fetchSupervisorStatus(): Promise<SupervisorStatusState> {
  try {
    const report = await api.supervisorStatus();
    if (report.available) {
      return { status: 'available', data: report.status, staleReason: null };
    }
    if (report.status !== null) {
      return { status: 'available', data: report.status, staleReason: report.reason };
    }
    return {
      status: 'unavailable',
      error: supervisorStatusUnavailableCopy(report.reason),
    };
  } catch (err) {
    return {
      status: 'unavailable',
      error: formatApiError(err, HEALTH.errors.supervisorStatusUnavailable),
    };
  }
}

async function fetchLocalToolVersions(): Promise<LocalToolVersionsState> {
  try {
    return {
      status: 'available',
      data: await api.localToolVersions(),
    };
  } catch {
    return {
      status: 'unavailable',
      error: HEALTH.tools.fetchFailed,
    };
  }
}

async function fetchDoltNomsTrend(): Promise<DoltNomsTrend> {
  try {
    return await api.doltTrend();
  } catch {
    return {
      available: false,
      reason: 'sample_failed',
      samples: [],
    };
  }
}

async function fetchRigStoreHealth(): Promise<RigStoreHealthReport> {
  try {
    return await api.rigStoreHealth();
  } catch {
    // Transport-level failure (backend unreachable / 5xx / decode) — a
    // distinct root cause from the backend's own 'rig_list_failed', so it must
    // not borrow that reason and point the operator at the supervisor.
    return { available: false, reason: 'fetch_failed', rigs: [] };
  }
}

function buildSynopsis(
  h: SystemHealth | null,
  supervisorState: SupervisorHealthState | null,
): string {
  const parts: string[] = [];
  if (supervisorState === null) {
    parts.push(HEALTH.synopsis.supervisorLoading);
  } else if (supervisorState.status === 'available') {
    const supervisor = supervisorState.data;
    const verb = supervisorStatusLabel(supervisor.status);
    // izgc F7/F8: city is optional per OpenAPI. Skip the locator clause if
    // absent rather than rendering "Supervisor healthy on undefined" — the
    // adjacent Kv block surfaces the absence with a warn tone.
    parts.push(
      HEALTH.synopsis.supervisor(verb, formatDuration(supervisor.uptime_sec), supervisor.city),
    );
  } else {
    parts.push(HEALTH.synopsis.supervisorUnreachable);
  }
  if (h === null) {
    parts.push(HEALTH.synopsis.hostUnavailable);
    return parts.join(' ');
  }
  const freeRatio = memoryFreeRatio(h);
  const memorySynopsis =
    freeRatio === null
      ? HEALTH.synopsis.memoryUnavailable
      : HEALTH.synopsis.memoryUsed(Math.round(100 * (1 - freeRatio)));
  const computeSynopsis = hasValidHostComputeTelemetry(h)
    ? HEALTH.synopsis.compute(h.host.cpu_count, loadAverage1(h).toFixed(2))
    : HEALTH.synopsis.computeUnavailable;
  parts.push(HEALTH.synopsis.hostLine(memorySynopsis, computeSynopsis));
  return parts.join(' ');
}

function supervisorStatus(supervisorState: SupervisorHealthState): {
  tone: StatusTone;
  label: string;
} {
  if (supervisorState.status === 'unavailable') {
    return { tone: 'stuck', label: HEALTH.badge.offline };
  }
  if (supervisorState.data.status === 'ok') return { tone: 'ok', label: HEALTH.badge.healthy };
  return { tone: 'warn', label: supervisorState.data.status };
}

function hostStatus(h: SystemHealth): { tone: StatusTone; label: string } | undefined {
  const memPct = memoryFreeRatio(h);
  if (
    memPct === null ||
    !hasValidHostComputeTelemetry(h) ||
    !hasNonNegativeMetricValue(h.host.uptime)
  ) {
    return { tone: 'warn', label: HEALTH.badge.telemetryUnavailable };
  }
  if (memPct < 0.05) return { tone: 'stuck', label: HEALTH.badge.memoryCritical };
  if (memPct < 0.1) return { tone: 'warn', label: HEALTH.badge.memoryLow };
  if (loadAverage1(h) > h.host.cpu_count * 1.5) {
    return { tone: 'warn', label: HEALTH.badge.loadHigh };
  }
  return undefined;
}

function hasValidHostComputeTelemetry(h: SystemHealth): boolean {
  if (h.host.load.status !== 'available') return false;
  const load = h.host.load.value;
  return (
    isPositiveInteger(h.host.cpu_count) &&
    isNonNegativeFinite(load.load_avg_1) &&
    isNonNegativeFinite(load.load_avg_5) &&
    isNonNegativeFinite(load.load_avg_15)
  );
}

function memoryFreeRatio(h: SystemHealth): number | null {
  if (h.host.memory.status !== 'available') return null;
  const free = h.host.memory.value.free_mem_bytes;
  const total = h.host.memory.value.total_mem_bytes;
  if (!Number.isFinite(free) || !Number.isFinite(total) || free < 0 || total <= 0 || free > total) {
    return null;
  }
  return free / total;
}

function formatMemoryFree(h: SystemHealth): string {
  if (memoryFreeRatio(h) === null) return UNAVAILABLE_METRIC;
  if (h.host.memory.status !== 'available') return UNAVAILABLE_METRIC;
  return HEALTH.memoryFree(
    formatHumanSize(h.host.memory.value.free_mem_bytes),
    formatHumanSize(h.host.memory.value.total_mem_bytes),
  );
}

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function isNonNegativeFinite(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

function formatPositiveInteger(value: number): string {
  return isPositiveInteger(value) ? value.toString() : UNAVAILABLE_METRIC;
}

function formatLoadAverages(h: SystemHealth): string {
  if (!hasValidHostComputeTelemetry(h)) return UNAVAILABLE_METRIC;
  if (h.host.load.status !== 'available') return UNAVAILABLE_METRIC;
  const load = h.host.load.value;
  return `${load.load_avg_1.toFixed(2)}, ${load.load_avg_5.toFixed(2)}, ${load.load_avg_15.toFixed(2)}`;
}

function loadAverage1(h: SystemHealth): number {
  return h.host.load.status === 'available' && isNonNegativeFinite(h.host.load.value.load_avg_1)
    ? h.host.load.value.load_avg_1
    : 0;
}

function hasPositiveMetricValue(metric: HealthMetric<number>): boolean {
  return metric.status === 'available' && isPositiveFinite(metric.value);
}

function hasNonNegativeMetricValue(metric: HealthMetric<number>): boolean {
  return metric.status === 'available' && isNonNegativeFinite(metric.value);
}

function formatHealthMetricDuration(metric: HealthMetric<number>): string {
  return hasPositiveMetricValue(metric) && metric.status === 'available'
    ? formatDuration(metric.value)
    : UNAVAILABLE_METRIC;
}

function formatHealthMetricSize(metric: HealthMetric<number>): string {
  return hasPositiveMetricValue(metric) && metric.status === 'available'
    ? formatHumanSize(metric.value)
    : UNAVAILABLE_METRIC;
}

function formatPositiveDuration(seconds: number): string {
  return isPositiveFinite(seconds) ? formatDuration(seconds) : UNAVAILABLE_METRIC;
}

function formatPositiveSize(bytes: number): string {
  return isPositiveFinite(bytes) ? formatHumanSize(bytes) : UNAVAILABLE_METRIC;
}

function doltUsageOf(
  statusState: SupervisorStatusState | null,
): DiagnosticDatum<StatusStoreHealth> {
  if (statusState === null) {
    return { status: 'unavailable', reason: HEALTH.errors.supervisorStatusLoading };
  }
  if (statusState.status === 'unavailable') {
    return { status: 'unavailable', reason: statusState.error };
  }
  const storeHealth = statusState.data.store_health;
  if (storeHealth === undefined) {
    return {
      status: 'unavailable',
      reason: HEALTH.errors.storeHealthNotReported,
    };
  }
  return {
    status: 'available',
    value: storeHealth,
    source: 'supervisor status.store_health',
    ...(statusState.staleReason !== null
      ? { stale: supervisorStatusStaleCopy(statusState.staleReason) }
      : {}),
  };
}

function beadsUsageOf(
  statusState: SupervisorStatusState | null,
): DiagnosticDatum<StatusWorkCounts> {
  if (statusState === null) {
    return { status: 'unavailable', reason: HEALTH.errors.supervisorStatusLoading };
  }
  if (statusState.status === 'unavailable') {
    return { status: 'unavailable', reason: statusState.error };
  }
  return {
    status: 'available',
    value: statusState.data.work,
    source: 'supervisor status.work',
    ...(statusState.staleReason !== null
      ? { stale: supervisorStatusStaleCopy(statusState.staleReason) }
      : {}),
  };
}

function configComparisonOf(
  statusState: SupervisorStatusState | null,
): DiagnosticDatum<ConfigComparisonRow[]> {
  const usage = doltUsageOf(statusState);
  if (usage.status === 'unavailable') {
    return { status: 'unavailable', reason: usage.reason };
  }
  const storeHealth = usage.value;
  return {
    status: 'available',
    source: 'supervisor status.store_health (threshold vs actual)',
    ...(usage.stale !== undefined ? { stale: usage.stale } : {}),
    value: [
      {
        label: HEALTH.comparison.doltMbPerRow,
        recommended: `<= ${storeHealth.threshold_mb_per_row}`,
        loaded: String(storeHealth.ratio_mb_per_row),
        withinRecommendation: !storeHealth.warning,
      },
    ],
  };
}

function statusNumber(value: number | bigint): number {
  return typeof value === 'bigint' ? Number(value) : value;
}

function formatDuration(sec: number): string {
  return formatHealthDuration(sec);
}
