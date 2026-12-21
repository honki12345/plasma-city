import { type RunLane, type RunSummary, type SourceState } from 'gas-city-dashboard-shared';
import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getActiveCity } from '../api/cityBase';
import { useAttentionModel } from '../attention/context';
import { resourceAttentionSeverity } from '../attention/routeHighlight';
import { Button } from '../components/Button';
import { LivePackFrame } from '../components/LivePackFrame';
import { PageHeader } from '../components/PageHeader';
import { PartialDataNotice } from '../components/PartialDataNotice';
import { SseIndicator } from '../components/SseIndicator';
import { ProgressViewPicker } from '../components/run/ProgressViewPicker';
import { RunMap, RUNS_HISTORICAL_SECTION_ID } from '../components/run/RunMap';
import { useNow } from '../contexts/NowContext';
import { formatRelative } from '../hooks/time';
import { COMMON } from '../lib/ko/common';
import { RUNS } from '../lib/ko/runs';
import {
  PROGRESS_VIEW_PARAM,
  progressViews,
  progressViewSrc,
  usePackTabs,
} from '../runs/progressViews';
import { useRunSummary } from '../runs/runSummarySubscription';
import { supervisorApi } from '../supervisor/client';
import { PACK_TAB_SANDBOX } from './PackTab';

// /runs route (plasmacity-dashboard-0t6, made live in plasmacity-dashboard-bqn). The
// fetch, SSE refresh, and degraded-load retry now live in the shared
// run-summary subscription (plasmacity-dashboard-2j8e.7), which the nav badge reads
// too — so the page and the badge render the same source by construction. This
// component is the source's renderer: it owns only the ?history=1 toggle,
// freshness label, and lane layout.
//
// ca-r5naib: a pack tab the city places in the progress screen
// (dashboard_tab_place = "progress") is not a header tab; its views join
// 「지금 진행」 in a picker under the title. Choosing one frames the pack
// document (sandboxed, as on a pack tab page) at #<view>&embed and keeps the
// choice in ?view=, so a link or reload opens the same view.
//
// The app-level NowProvider refreshes relative-time labels in lane cards; the
// shared subscription's SSE path drives actual data updates.

const RUN_PHASE_GRAMMAR = RUNS.phaseGrammar;
const HISTORY_QUERY_PARAM = 'history';
const HISTORY_QUERY_VALUE = '1';

export function RunsPage() {
  const attention = useAttentionModel();
  const { source: data, loading, error, refresh, sseState } = useRunSummary();
  const [searchParams, setSearchParams] = useSearchParams();
  const packTabs = usePackTabs();
  // plasmacity-dashboard-yh5i: ?history=1 toggles the historical lane
  // section. Pure render-time state — the summary already carries both
  // active + historical arrays, so the toggle does not trigger a fetch
  // and the shared run-summary subscription stays stable across modes.
  const showHistory = searchParams.get(HISTORY_QUERY_PARAM) === HISTORY_QUERY_VALUE;
  const now = useNow();
  const packViews = useMemo(() => progressViews(packTabs), [packTabs]);
  const viewParam = searchParams.get(PROGRESS_VIEW_PARAM);
  const packView = packViews.find((v) => v.key === viewParam) ?? null;
  const [packReload, setPackReload] = useState(0);
  const city = getActiveCity();
  const selectView = useCallback(
    (key: string | null) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (key === null) next.delete(PROGRESS_VIEW_PARAM);
          else next.set(PROGRESS_VIEW_PARAM, key);
          return next;
        },
        { replace: false },
      );
    },
    [setSearchParams],
  );
  const runs = data ?? null;
  const runsData =
    runs?.status === 'fresh' || runs?.status === 'fixture' || runs?.status === 'stale'
      ? runs.data
      : null;
  const totalHistorical = runsData?.totalHistorical ?? 0;
  // plasmacity-dashboard-n6f1: the backend now degrades (not collapses) when a
  // single rig's recent-run query fails, flagging lanesPartial. Surface it
  // so the operator reads a short lane set as "some rigs unavailable" rather
  // than "everything's done." Mirrors the roster-partial signal in Agents.tsx.
  const lanesPartial = runsData?.lanesPartial === true;

  const toggleHistory = useCallback(() => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (showHistory) {
          next.delete(HISTORY_QUERY_PARAM);
        } else {
          next.set(HISTORY_QUERY_PARAM, HISTORY_QUERY_VALUE);
        }
        return next;
      },
      { replace: false },
    );
  }, [showHistory, setSearchParams]);

  const runAttentionSeverity = useCallback(
    (lane: RunLane) => resourceAttentionSeverity(attention, 'runs', lane.id),
    [attention],
  );

  const synopsis = runSynopsis(data);

  const freshnessLabel = runs
    ? runs.status === 'fresh'
      ? null
      : runs.status === 'fixture'
        ? RUNS.fixtureData
        : runs.status === 'error'
          ? RUNS.liveUnavailable
          : runs.fetchedAt
            ? RUNS.staleAgo(formatRelative(runs.fetchedAt, now))
            : RUNS.stale
    : null;

  if (packView !== null) {
    const src =
      city === null
        ? null
        : progressViewSrc(supervisorApi().packTabDocumentUrl(city, packView.tabId), packView);
    return (
      <section>
        <PageHeader
          title={RUNS.title}
          synopsis={RUNS.packViewSynopsis(packView.tabLabel)}
          className="md:items-start"
          meta={
            <Button size="sm" onClick={() => setPackReload((n) => n + 1)}>
              {COMMON.refresh}
            </Button>
          }
        />
        <ProgressViewPicker views={packViews} selected={packView.key} onSelect={selectView} />
        {src !== null && (
          <LivePackFrame
            frameKey={`${packView.key}:${packReload}`}
            title={packView.label}
            src={src}
            sandbox={PACK_TAB_SANDBOX}
            className="w-full h-[calc(100vh-18rem)] min-h-[32rem] border border-rule bg-white"
          />
        )}
      </section>
    );
  }

  return (
    <section>
      <PageHeader
        title={RUNS.title}
        synopsis={synopsis}
        className="md:items-start"
        meta={
          <>
            {error && (
              <span className="normal-case text-body text-accent" role="alert">
                {error}
              </span>
            )}
            {freshnessLabel !== null && (
              <span
                className={`text-label uppercase tracking-wider tnum ${
                  runs?.status === 'error' ? 'text-accent' : 'text-fg-faint'
                }`}
              >
                {freshnessLabel}
              </span>
            )}
            <div className="grid w-full min-w-[18rem] grid-cols-[7rem_minmax(6.5rem,1fr)] items-center gap-x-4 gap-y-3 sm:w-[34rem] sm:grid-cols-[7rem_6.5rem_10rem_7rem]">
              <SseIndicator state={sseState} />
              <span>
                {lanesPartial ? (
                  <PartialDataNotice glyph="◐" label={RUNS.partial} title={RUNS.partialTitle} />
                ) : (
                  <span aria-hidden="true" className="invisible normal-case text-body text-warn">
                    {RUNS.partial}
                  </span>
                )}
              </span>
              <Button
                size="sm"
                className="w-full justify-center"
                onClick={toggleHistory}
                // yh5i: disable only when the toggle is off AND there's
                // nothing to show. If the user already opened history
                // (showHistory=true) we must let them close it, even if
                // the last historical lane has since dropped out — otherwise
                // a back-button + SSE refresh sequence locks the toggle open.
                disabled={!showHistory && totalHistorical === 0}
                aria-expanded={showHistory}
                // aria-controls only references the historical section's id
                // when that element is actually in the DOM; the WAI-ARIA
                // spec requires referenced ids to exist.
                {...(showHistory ? { 'aria-controls': RUNS_HISTORICAL_SECTION_ID } : {})}
                aria-label={
                  showHistory
                    ? RUNS.hideHistoryAria
                    : totalHistorical === 0
                      ? RUNS.noHistoryAria
                      : RUNS.showHistoryAria(totalHistorical)
                }
              >
                {showHistory
                  ? RUNS.hideHistory
                  : totalHistorical > 0
                    ? RUNS.showHistoryCount(totalHistorical)
                    : RUNS.showHistory}
              </Button>
              <Button
                size="sm"
                className="w-full justify-center"
                onClick={() => void refresh()}
                disabled={loading}
              >
                {loading ? COMMON.refreshing : COMMON.refresh}
              </Button>
            </div>
          </>
        }
      />

      {packViews.length > 0 && (
        <ProgressViewPicker views={packViews} selected={null} onSelect={selectView} />
      )}

      {data === undefined || runs === null ? (
        <p className="text-body text-fg-muted italic">{RUNS.loadingRuns}</p>
      ) : (
        <RunMap
          source={runs}
          now={now}
          showHistory={showHistory}
          attentionSeverity={runAttentionSeverity}
        />
      )}
    </section>
  );
}

function runSynopsis(data: SourceState<RunSummary> | undefined): string {
  if (data === undefined) return RUNS.loadingLanes;

  if (data.status !== 'error') {
    return `${RUNS.activeSynopsis(data.data.totalActive)} ${RUN_PHASE_GRAMMAR}`;
  }

  return `${RUNS.countsUnavailable(data.error)} ${RUN_PHASE_GRAMMAR}`;
}
