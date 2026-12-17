import type { DeployList, DeployRecord, GitCommit, GitCommitList } from 'gas-city-dashboard-shared';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, formatApiError } from '../api/client';
import { getActiveCity } from '../api/cityBase';
import { useAttentionModel } from '../attention/context';
import { attentionRowProps, resourceAttentionSeverity } from '../attention/routeHighlight';
import { Button } from '../components/Button';
import { PageHeader } from '../components/PageHeader';
import { SseIndicator } from '../components/SseIndicator';
import { StatusBadge, type StatusTone } from '../components/StatusBadge';
import type { TypedEventStreamEnvelope } from 'gas-city-dashboard-shared/pc-supervisor';
import { formatClockTime, formatShortDate } from '../hooks/time';
import { useCachedData } from '../hooks/useCachedData';
import { useVisibleRefresh } from '../hooks/useVisibleRefresh';
import { useGcEventRefresh, type GcEventEnvelope } from '../hooks/useGcEvents';
import { isSelfInducedEvent, LIVE_COALESCE_MS } from '../hooks/liveRefresh';
import { ACTIVITY } from '../lib/ko/activity';
import {
  DEFAULT_EVENT_WINDOW,
  listSupervisorEvents,
  type SupervisorEventList,
} from '../supervisor/eventReads';
import {
  supervisorEventDetail,
  supervisorEventSignal,
  type SupervisorEventSignal,
} from '../supervisor/eventSignals';

type ActivityMode = 'all' | 'events' | 'deploys' | 'commits';
type EventSignalFilter = SupervisorEventSignal | 'all';

interface ActivityBundle {
  commits: GitCommitList | null;
  commitsError?: string;
  deploys: DeployList | null;
  deploysError?: string;
  events: SupervisorEventList | null;
  eventsError?: string;
}

const MODES: ReadonlyArray<{ mode: ActivityMode; label: string }> = (
  ['all', 'events', 'deploys', 'commits'] as const
).map((mode) => ({ mode, label: ACTIVITY.modeLabel(mode) }));
const EVENT_WINDOWS = [
  { value: '1h', label: ACTIVITY.eventWindowLabel('1h') },
  { value: DEFAULT_EVENT_WINDOW, label: ACTIVITY.eventWindowLabel('24h') },
  { value: '7d', label: ACTIVITY.eventWindowLabel('7d') },
] as const;
const EVENT_SIGNAL_FILTERS: ReadonlyArray<{ value: EventSignalFilter; label: string }> = (
  ['all', 'attention', 'watch', 'event'] as const
).map((value) => ({ value, label: ACTIVITY.signalLabel(value) }));
// 거름 칸 예시. 사건 종류·주체 이름은 데이터라 영어 그대로 둔다.
const EVENT_TYPE_EXAMPLE = 'session.crashed';
const EVENT_ACTOR_EXAMPLE = 'supervisor';

export function ActivityPage() {
  const attention = useAttentionModel();
  const [searchParams, setSearchParams] = useSearchParams();
  const mode = readMode(searchParams);
  const eventsVisible = shouldShow(mode, 'events');
  const eventType = eventsVisible ? normalizedParam(searchParams.get('type')) : null;
  const eventActor = eventsVisible ? normalizedParam(searchParams.get('actor')) : null;
  const eventWindow = eventsVisible ? readEventWindow(searchParams) : DEFAULT_EVENT_WINDOW;
  const eventSignal = eventsVisible ? readEventSignal(searchParams) : 'all';
  const textFilter = eventsVisible ? normalizedParam(searchParams.get('q')) : null;
  const cityName = getActiveCity();
  const cacheKey = [
    'activity:bundle',
    cityName ?? 'no-city',
    mode,
    eventType ?? 'all',
    eventActor ?? 'all',
    eventWindow,
    eventSignal,
    textFilter ?? '',
  ].join(':');
  const { data, loading, error, refresh } = useCachedData(cacheKey, () =>
    fetchActivityBundle(mode, eventType, eventActor, eventWindow, eventSignal, textFilter),
  );

  // Live: while the event log is on screen, a new city event matching the
  // filters re-reads it. The log is a whole-window list, so a burst re-reads
  // at most once per heavy window. Deploys and commits are not city events and
  // keep the 30s poll; the events-only view, fed by the stream, polls slowly.
  const sseState = useGcEventRefresh(eventsVisible ? [eventType ?? ''] : [], () => void refresh(), {
    coalesceMs: LIVE_COALESCE_MS.heavy,
    matches: (event) =>
      activityEventMatches(event, { type: eventType, actor: eventActor, signal: eventSignal }),
  });
  useVisibleRefresh(refresh, mode === 'events' && sseState === 'open' ? 120_000 : 30_000);

  return (
    <section>
      <PageHeader
        title={ACTIVITY.title}
        synopsis={activitySynopsis(mode, eventType)}
        meta={
          <>
            {eventsVisible && <SseIndicator state={sseState} />}
            {error && (
              <span className="normal-case text-body text-accent" role="alert">
                {error}
              </span>
            )}
            <Button size="sm" onClick={() => void refresh()} disabled={loading}>
              {loading ? ACTIVITY.refreshing : ACTIVITY.refresh}
            </Button>
          </>
        }
      />

      <ActivityModeNav active={mode} eventType={eventType} />
      {eventsVisible && (
        <ActivityFilters
          eventType={eventType}
          eventActor={eventActor}
          eventWindow={eventWindow}
          eventSignal={eventSignal}
          searchParams={searchParams}
          setSearchParams={setSearchParams}
          textFilter={textFilter}
        />
      )}

      <div className="mt-10 space-y-12">
        {shouldShow(mode, 'events') && (
          <EventsSection
            events={data?.events ?? null}
            {...(data?.eventsError !== undefined ? { error: data.eventsError } : {})}
            filterActive={
              eventType !== null ||
              eventActor !== null ||
              eventSignal !== 'all' ||
              textFilter !== null
            }
            loading={loading}
            attentionSeverity={(event) =>
              resourceAttentionSeverity(attention, 'activity', eventResourceId(event))
            }
          />
        )}
        {shouldShow(mode, 'deploys') && (
          <DeploysSection
            deploys={data?.deploys ?? null}
            {...(data?.deploysError !== undefined ? { error: data.deploysError } : {})}
            loading={loading}
            attentionSeverity={(deploy) =>
              resourceAttentionSeverity(attention, 'activity', deployResourceId(deploy))
            }
          />
        )}
        {shouldShow(mode, 'commits') && (
          <CommitsSection
            commits={data?.commits ?? null}
            {...(data?.commitsError !== undefined ? { error: data.commitsError } : {})}
            loading={loading}
          />
        )}
      </div>
    </section>
  );
}

/**
 * Whether a streamed event belongs in the event log as filtered. The text
 * filter is left to the re-read (it searches rendered fields). The
 * supervisor's per-request audit line is skipped unless asked for by type:
 * the re-read itself emits one.
 */
export function activityEventMatches(
  event: GcEventEnvelope,
  filter: { type: string | null; actor: string | null; signal: EventSignalFilter },
): boolean {
  if (filter.type !== null) {
    if (event.type !== filter.type) return false;
  } else if (isSelfInducedEvent(event)) {
    return false;
  }
  if (filter.actor !== null && event.actor !== filter.actor) return false;
  if (
    filter.signal !== 'all' &&
    supervisorEventSignal(event as unknown as TypedEventStreamEnvelope) !== filter.signal
  ) {
    return false;
  }
  return true;
}

async function fetchActivityBundle(
  mode: ActivityMode,
  eventType: string | null,
  eventActor: string | null,
  eventWindow: string,
  eventSignal: EventSignalFilter,
  textFilter: string | null,
): Promise<ActivityBundle> {
  const [events, deploys, commits] = await Promise.allSettled([
    shouldShow(mode, 'events')
      ? fetchFilteredEvents(eventType, eventActor, eventWindow, eventSignal, textFilter)
      : Promise.resolve(null),
    shouldShow(mode, 'deploys') ? api.listBuilds() : Promise.resolve(null),
    shouldShow(mode, 'commits') ? api.listCommits('recent-all') : Promise.resolve(null),
  ]);
  return {
    commits: settledValue(commits),
    ...(commits.status === 'rejected'
      ? { commitsError: formatApiError(commits.reason, ACTIVITY.commitsFetchFailed) }
      : {}),
    deploys: settledValue(deploys),
    ...(deploys.status === 'rejected'
      ? { deploysError: formatApiError(deploys.reason, ACTIVITY.deploysFetchFailed) }
      : {}),
    events: settledValue(events),
    ...(events.status === 'rejected'
      ? { eventsError: formatApiError(events.reason, ACTIVITY.eventsFetchFailed) }
      : {}),
  };
}

async function fetchFilteredEvents(
  eventType: string | null,
  eventActor: string | null,
  eventWindow: string,
  eventSignal: EventSignalFilter,
  textFilter: string | null,
): Promise<SupervisorEventList> {
  const list = await listSupervisorEvents({
    since: eventWindow,
    ...(eventType === null ? {} : { type: eventType }),
    ...(eventActor === null ? {} : { actor: eventActor }),
  });
  const query = textFilter?.toLowerCase() ?? '';
  const items = list.items.filter((event) => {
    if (eventType !== null && event.type !== eventType) return false;
    if (eventActor !== null && event.actor !== eventActor) return false;
    if (eventSignal !== 'all' && supervisorEventSignal(event) !== eventSignal) return false;
    if (query.length === 0) return true;
    return searchableEventText(event).includes(query);
  });
  return { ...list, items, total: items.length };
}

function settledValue<T>(result: PromiseSettledResult<T | null>): T | null {
  return result.status === 'fulfilled' ? result.value : null;
}

function ActivityModeNav({
  active,
  eventType,
}: {
  active: ActivityMode;
  eventType: string | null;
}) {
  return (
    <nav aria-label={ACTIVITY.modesAria}>
      <ul className="flex flex-wrap gap-2">
        {MODES.map(({ mode, label }) => {
          const isActive = active === mode;
          return (
            <li key={mode}>
              <Link
                to={modeHref(mode, eventType)}
                aria-current={isActive ? 'page' : undefined}
                className={[
                  'inline-flex items-center rounded-sm border px-2.5 py-1 text-label uppercase tracking-wider transition-colors duration-150 ease-out-quart focus-mark',
                  isActive
                    ? 'border-fg text-fg'
                    : 'border-rule text-fg-muted hover:text-fg hover:bg-surface-tint',
                ].join(' ')}
              >
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function ActivityFilters({
  eventActor,
  eventSignal,
  eventType,
  eventWindow,
  searchParams,
  setSearchParams,
  textFilter,
}: {
  eventActor: string | null;
  eventSignal: EventSignalFilter;
  eventType: string | null;
  eventWindow: string;
  searchParams: URLSearchParams;
  setSearchParams: ReturnType<typeof useSearchParams>[1];
  textFilter: string | null;
}) {
  return (
    <div className="mt-6 flex flex-wrap items-end gap-4">
      <label className="grid gap-1 text-label uppercase tracking-wider text-fg-muted">
        {ACTIVITY.filterWindow}
        <select
          aria-label={ACTIVITY.filterWindow}
          value={eventWindow}
          onChange={(event) =>
            setActivitySearchParam(
              setSearchParams,
              searchParams,
              'since',
              event.currentTarget.value,
              DEFAULT_EVENT_WINDOW,
            )
          }
          className="min-w-36 rounded-sm border border-rule bg-surface px-2 py-1 text-body normal-case tracking-normal text-fg focus-mark"
        >
          {EVENT_WINDOWS.map((window) => (
            <option key={window.value} value={window.value}>
              {window.label}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-label uppercase tracking-wider text-fg-muted">
        {ACTIVITY.filterType}
        <input
          aria-label={ACTIVITY.filterType}
          value={eventType ?? ''}
          onChange={(event) =>
            setActivitySearchParam(setSearchParams, searchParams, 'type', event.currentTarget.value)
          }
          placeholder={ACTIVITY.filterTypePlaceholder(EVENT_TYPE_EXAMPLE)}
          className="min-w-44 rounded-sm border border-rule bg-surface px-2 py-1 text-body normal-case tracking-normal text-fg placeholder:text-fg-faint focus-mark"
        />
      </label>
      <label className="grid gap-1 text-label uppercase tracking-wider text-fg-muted">
        {ACTIVITY.filterActor}
        <input
          aria-label={ACTIVITY.filterActor}
          value={eventActor ?? ''}
          onChange={(event) =>
            setActivitySearchParam(
              setSearchParams,
              searchParams,
              'actor',
              event.currentTarget.value,
            )
          }
          placeholder={ACTIVITY.filterActorPlaceholder(EVENT_ACTOR_EXAMPLE)}
          className="min-w-40 rounded-sm border border-rule bg-surface px-2 py-1 text-body normal-case tracking-normal text-fg placeholder:text-fg-faint focus-mark"
        />
      </label>
      <label className="grid gap-1 text-label uppercase tracking-wider text-fg-muted">
        {ACTIVITY.filterSignal}
        <select
          aria-label={ACTIVITY.filterSignal}
          value={eventSignal}
          onChange={(event) =>
            setActivitySearchParam(
              setSearchParams,
              searchParams,
              'signal',
              event.currentTarget.value,
              'all',
            )
          }
          className="min-w-36 rounded-sm border border-rule bg-surface px-2 py-1 text-body normal-case tracking-normal text-fg focus-mark"
        >
          {EVENT_SIGNAL_FILTERS.map((signal) => (
            <option key={signal.value} value={signal.value}>
              {signal.label}
            </option>
          ))}
        </select>
      </label>
      <label className="grid min-w-56 flex-1 gap-1 text-label uppercase tracking-wider text-fg-muted">
        {ACTIVITY.filterSearch}
        <input
          aria-label={ACTIVITY.filterSearch}
          value={textFilter ?? ''}
          onChange={(event) =>
            setActivitySearchParam(setSearchParams, searchParams, 'q', event.currentTarget.value)
          }
          placeholder={ACTIVITY.filterSearchPlaceholder}
          className="rounded-sm border border-rule bg-surface px-2 py-1 text-body normal-case tracking-normal text-fg placeholder:text-fg-faint focus-mark"
        />
      </label>
    </div>
  );
}

function EventsSection({
  error,
  events,
  filterActive,
  loading,
  attentionSeverity,
}: {
  error?: string;
  events: SupervisorEventList | null;
  filterActive: boolean;
  loading: boolean;
  attentionSeverity: (event: TypedEventStreamEnvelope) => 'attention' | 'watch' | null;
}) {
  const items = events?.items ?? [];
  const partialErrors = eventPartialErrors(events);
  return (
    <ActivitySection
      id="supervisor-events"
      title={ACTIVITY.eventsTitle}
      meta={events === null ? null : ACTIVITY.eventsCount(events.total)}
    >
      {error !== undefined && (
        <p className="text-body text-accent" role="alert">
          {ACTIVITY.eventsUnavailable(error)}
        </p>
      )}
      {events?.partial === true && (
        <p className="text-body text-warn">
          {ACTIVITY.eventsIncomplete}
          {partialErrors.length > 0 ? `: ${partialErrors.join('; ')}` : '.'}
        </p>
      )}
      <ActivityTable label={ACTIVITY.eventsTitle}>
        <thead>
          <tr className="border-b border-rule text-label uppercase tracking-wider text-fg-muted">
            <th scope="col" className="pb-3 pr-6 text-left font-medium">
              {ACTIVITY.colTime}
            </th>
            <th scope="col" className="pb-3 pr-6 text-left font-medium">
              {ACTIVITY.colSignal}
            </th>
            <th scope="col" className="pb-3 pr-6 text-left font-medium">
              {ACTIVITY.colType}
            </th>
            <th scope="col" className="pb-3 pr-6 text-left font-medium">
              {ACTIVITY.colEventSubject}
            </th>
            <th scope="col" className="pb-3 pr-6 text-left font-medium">
              {ACTIVITY.colDetail}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <EmptyRow colSpan={5}>
              {loading
                ? ACTIVITY.eventsReading
                : error !== undefined
                  ? ACTIVITY.eventsUnavailableShort
                  : filterActive
                    ? ACTIVITY.eventsNoMatch
                    : ACTIVITY.eventsNone}
            </EmptyRow>
          ) : (
            items.map((event, index) => (
              <tr
                // Audit-forwarded events all arrive at seq 0; index breaks ties.
                key={`${event.seq}:${event.type}:${index}`}
                {...attentionRowProps(attentionSeverity(event))}
                className={`border-b border-rule ${
                  attentionRowProps(attentionSeverity(event)).className ?? ''
                }`}
              >
                <td className="py-3 pr-6 align-baseline text-fg-muted">
                  <TimeStamp ts={event.ts} />
                </td>
                <td className="py-3 pr-6 align-baseline">
                  <EventSignalBadge signal={supervisorEventSignal(event)} />
                </td>
                <td className="py-3 pr-6 align-baseline font-medium text-fg">{event.type}</td>
                <td className="py-3 pr-6 align-baseline text-fg-muted">{event.subject ?? '·'}</td>
                <td className="py-3 pr-6 align-baseline text-fg-muted">
                  {supervisorEventDetail(event)}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </ActivityTable>
    </ActivitySection>
  );
}

function DeploysSection({
  deploys,
  error,
  loading,
  attentionSeverity,
}: {
  deploys: DeployList | null;
  error?: string;
  loading: boolean;
  attentionSeverity: (deploy: DeployRecord) => 'attention' | 'watch' | null;
}) {
  const items = deploys?.items ?? [];
  return (
    <ActivitySection
      id="deploy-history"
      title={ACTIVITY.deploysTitle}
      meta={
        deploys?.failed_marker === true ? ACTIVITY.deploysFailedMarker : (deploys?.source ?? null)
      }
    >
      {error !== undefined && (
        <p className="text-body text-accent" role="alert">
          {ACTIVITY.deploysUnavailable(error)}
        </p>
      )}
      <ActivityTable label={ACTIVITY.deploysTitle}>
        <thead>
          <tr className="border-b border-rule text-label uppercase tracking-wider text-fg-muted">
            <th scope="col" className="pb-3 pr-6 text-left font-medium">
              {ACTIVITY.colTime}
            </th>
            <th scope="col" className="pb-3 pr-6 text-left font-medium">
              {ACTIVITY.colStatus}
            </th>
            <th scope="col" className="pb-3 pr-6 text-left font-medium">
              {ACTIVITY.colDetail}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <EmptyRow colSpan={3}>
              {loading ? ACTIVITY.deploysReading : ACTIVITY.deploysNone}
            </EmptyRow>
          ) : (
            items.map((deploy) => (
              <tr
                key={`${deploy.at}:${deploy.detail}`}
                {...attentionRowProps(attentionSeverity(deploy))}
                className={`border-b border-rule ${
                  attentionRowProps(attentionSeverity(deploy)).className ?? ''
                }`}
              >
                <td className="py-3 pr-6 align-baseline text-fg-muted">
                  <TimeStamp ts={deploy.at} />
                </td>
                <td className="py-3 pr-6 align-baseline">
                  <DeployStatusBadge deploy={deploy} />
                </td>
                <td className="py-3 pr-6 align-baseline text-fg-muted">{deploy.detail}</td>
              </tr>
            ))
          )}
        </tbody>
      </ActivityTable>
    </ActivitySection>
  );
}

function CommitsSection({
  commits,
  error,
  loading,
}: {
  commits: GitCommitList | null;
  error?: string;
  loading: boolean;
}) {
  const items = commits?.items ?? [];
  return (
    <ActivitySection
      id="git-commits"
      title={ACTIVITY.commitsTitle}
      meta={commits === null ? null : ACTIVITY.gitViewLabel(commits.view)}
    >
      {error !== undefined && (
        <p className="text-body text-accent" role="alert">
          {ACTIVITY.commitsUnavailable(error)}
        </p>
      )}
      <ActivityTable label={ACTIVITY.commitsTitle}>
        <thead>
          <tr className="border-b border-rule text-label uppercase tracking-wider text-fg-muted">
            <th scope="col" className="pb-3 pr-6 text-left font-medium">
              {ACTIVITY.colTime}
            </th>
            <th scope="col" className="pb-3 pr-6 text-left font-medium">
              {ACTIVITY.colCommit}
            </th>
            <th scope="col" className="pb-3 pr-6 text-left font-medium">
              {ACTIVITY.colAuthor}
            </th>
            <th scope="col" className="pb-3 pr-6 text-left font-medium">
              {ACTIVITY.colCommitSubject}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <EmptyRow colSpan={4}>
              {loading ? ACTIVITY.commitsReading : ACTIVITY.commitsNone}
            </EmptyRow>
          ) : (
            items.map((commit) => <CommitRow key={commit.sha} commit={commit} />)
          )}
        </tbody>
      </ActivityTable>
    </ActivitySection>
  );
}

function CommitRow({ commit }: { commit: GitCommit }) {
  return (
    <tr className="border-b border-rule">
      <td className="py-3 pr-6 align-baseline text-fg-muted">
        <TimeStamp ts={commit.date} />
      </td>
      <td className="py-3 pr-6 align-baseline font-medium text-fg">{commit.short_sha}</td>
      <td className="py-3 pr-6 align-baseline text-fg-muted">{commit.author}</td>
      <td className="py-3 pr-6 align-baseline text-fg-muted">{commit.subject}</td>
    </tr>
  );
}

function ActivitySection({
  children,
  id,
  meta,
  title,
}: {
  children: ReactNode;
  /** 영어 고정 키. 한국어 제목에서 id를 만들면 섹션끼리 겹친다. */
  id: string;
  meta: string | null;
  title: string;
}) {
  return (
    <section aria-labelledby={sectionId(id)} className="space-y-4">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id={sectionId(id)} className="text-headline font-semibold tracking-tight text-fg">
          {title}
        </h2>
        {meta !== null && (
          <span className="text-label uppercase tracking-wider text-fg-muted">{meta}</span>
        )}
      </div>
      {children}
    </section>
  );
}

function ActivityTable({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="overflow-x-auto">
      <table aria-label={label} className="w-full text-body tnum">
        {children}
      </table>
    </div>
  );
}

function EmptyRow({ children, colSpan }: { children: ReactNode; colSpan: number }) {
  return (
    <tr>
      <td colSpan={colSpan} className="py-10 text-center text-fg-muted italic">
        {children}
      </td>
    </tr>
  );
}

function TimeStamp({ ts }: { ts: string }) {
  return <span title={formatShortDate(ts)}>{formatClockTime(ts)}</span>;
}

function EventSignalBadge({ signal }: { signal: SupervisorEventSignal }) {
  const tone: StatusTone =
    signal === 'attention' ? 'stuck' : signal === 'watch' ? 'warn' : 'neutral';
  return <StatusBadge tone={tone} label={ACTIVITY.signalLabel(signal)} />;
}

function DeployStatusBadge({ deploy }: { deploy: DeployRecord }) {
  const tone: StatusTone =
    deploy.status === 'ok'
      ? 'ok'
      : deploy.status === 'failed'
        ? 'stuck'
        : deploy.status === 'in-progress'
          ? 'warn'
          : 'neutral';
  return <StatusBadge tone={tone} label={ACTIVITY.deployStatusLabel(deploy.status)} />;
}

function activitySynopsis(mode: ActivityMode, eventType: string | null): string {
  if (mode === 'events' && eventType !== null) return ACTIVITY.synopsisEventsOfType(eventType);
  if (mode === 'events') return ACTIVITY.synopsisEvents;
  if (mode === 'deploys') return ACTIVITY.synopsisDeploys;
  if (mode === 'commits') return ACTIVITY.synopsisCommits;
  return ACTIVITY.synopsisAll;
}

function eventResourceId(event: TypedEventStreamEnvelope): string {
  return `event:${String(event.seq)}:${event.type}`;
}

function deployResourceId(deploy: DeployRecord): string {
  if (deploy.status === 'failed' || deploy.status === 'in-progress') {
    return `deploy:${deploy.at}:${deploy.status}`;
  }
  return `deploy:${deploy.at}`;
}

function modeHref(mode: ActivityMode, eventType: string | null): string {
  if (mode === 'all') return '/activity';
  const params = new URLSearchParams();
  params.set('mode', mode);
  if (mode === 'events' && eventType !== null) params.set('type', eventType);
  return `/activity?${params.toString()}`;
}

function shouldShow(active: ActivityMode, section: Exclude<ActivityMode, 'all'>): boolean {
  return active === 'all' || active === section;
}

function readMode(searchParams: URLSearchParams): ActivityMode {
  const mode = searchParams.get('mode');
  return mode === 'events' || mode === 'deploys' || mode === 'commits' ? mode : 'all';
}

function normalizedParam(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function readEventWindow(searchParams: URLSearchParams): string {
  const raw = normalizedParam(searchParams.get('since'));
  return raw !== null && EVENT_WINDOWS.some((window) => window.value === raw)
    ? raw
    : DEFAULT_EVENT_WINDOW;
}

function readEventSignal(searchParams: URLSearchParams): EventSignalFilter {
  const raw = normalizedParam(searchParams.get('signal'));
  return raw === 'attention' || raw === 'watch' || raw === 'event' ? raw : 'all';
}

function setActivitySearchParam(
  setSearchParams: ReturnType<typeof useSearchParams>[1],
  current: URLSearchParams,
  key: 'actor' | 'q' | 'signal' | 'since' | 'type',
  rawValue: string,
  defaultValue?: string,
): void {
  const next = new URLSearchParams(current);
  const value = rawValue.trim();
  if (value.length === 0 || value === defaultValue) {
    next.delete(key);
  } else {
    next.set(key, value);
  }
  setSearchParams(next);
}

function searchableEventText(event: TypedEventStreamEnvelope): string {
  return [event.type, event.actor, event.subject, event.message, supervisorEventDetail(event)]
    .filter((value): value is string => typeof value === 'string')
    .join('\n')
    .toLowerCase();
}

function eventPartialErrors(events: SupervisorEventList | null): string[] {
  const errors = events?.partial_errors;
  return Array.isArray(errors)
    ? errors.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
    : [];
}

function sectionId(key: string): string {
  return `activity-${key}`;
}
