import { type RunLane, type RunSummary, type SourceState } from 'gas-city-dashboard-shared';
import { useCallback, useMemo, useState } from 'react';
import { getActiveCity } from '../api/cityBase';
import { useAttentionModel } from '../attention/context';
import { resourceAttentionSeverity } from '../attention/routeHighlight';
import { Button } from '../components/Button';
import { LivePackFrame } from '../components/LivePackFrame';
import { PageHeader } from '../components/PageHeader';
import { PartialDataNotice } from '../components/PartialDataNotice';
import { SseIndicator } from '../components/SseIndicator';
import { RunRequestList, runsInFlight } from '../components/run/RunRequestList';
import { useNow } from '../contexts/NowContext';
import { formatRelative } from '../hooks/time';
import { COMMON } from '../lib/ko/common';
import { RUNS } from '../lib/ko/runs';
import { mainProgressView, progressViewSrc, usePackTabs } from '../runs/progressViews';
import { useRunRequests } from '../runs/requestTitles';
import { useRunSummary } from '../runs/runSummarySubscription';
import { supervisorApi } from '../supervisor/client';
import { PACK_TAB_SANDBOX } from './PackTab';

// /runs route (plasmacity-dashboard-0t6, made live in plasmacity-dashboard-bqn). The
// fetch, SSE refresh, and degraded-load retry live in the shared run-summary
// subscription (plasmacity-dashboard-2j8e.7), which the nav badge reads too —
// so the page and the badge render the same source by construction.
//
// ca-qsaiha.2: one screen, no view picker. A pack tab the city places in the
// progress screen (dashboard_tab_place = "progress") is the main view: its
// first view (the pack's 판정 표) is framed on top at #<view>&embed, sandboxed
// as on a pack tab page — &embed tells the document to hide its own picker.
// Under it, 「지금 진행」 lists the runs in flight, one line per request. A
// city without such a pack tab gets the list alone. Old ?view= links open this
// same screen.
//
// The app-level NowProvider refreshes relative-time labels; the shared
// subscription's SSE path drives actual data updates.

export function RunsPage() {
  const attention = useAttentionModel();
  const { source: data, loading, error, refresh, sseState } = useRunSummary();
  const packTabs = usePackTabs();
  const now = useNow();
  const mainView = useMemo(() => mainProgressView(packTabs), [packTabs]);
  const [packReload, setPackReload] = useState(0);
  const city = getActiveCity();
  const runs = data ?? null;
  const runsData =
    runs?.status === 'fresh' || runs?.status === 'fixture' || runs?.status === 'stale'
      ? runs.data
      : null;
  // plasmacity-dashboard-n6f1: the backend degrades (not collapses) when a
  // single rig's recent-run query fails, flagging lanesPartial. Surface it
  // so the operator reads a short list as "some rigs unavailable" rather
  // than "everything's done."
  const lanesPartial = runsData?.lanesPartial === true;
  const rootIds = useMemo(() => (runs === null ? [] : runsInFlight(runs).map((l) => l.id)), [runs]);
  const requests = useRunRequests(rootIds);

  const runAttentionSeverity = useCallback(
    (lane: RunLane) => resourceAttentionSeverity(attention, 'runs', lane.id),
    [attention],
  );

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

  const frameSrc =
    mainView === null || city === null
      ? null
      : progressViewSrc(supervisorApi().packTabDocumentUrl(city, mainView.tabId), mainView);

  return (
    <section>
      <PageHeader
        title={RUNS.title}
        synopsis={runSynopsis(data)}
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
            <div className="grid w-full min-w-[18rem] grid-cols-[7rem_minmax(6.5rem,1fr)] items-center gap-x-4 gap-y-3 sm:w-[24rem] sm:grid-cols-[7rem_6.5rem_7rem]">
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
                onClick={() => {
                  setPackReload((n) => n + 1);
                  void refresh();
                }}
                disabled={loading}
              >
                {loading ? COMMON.refreshing : COMMON.refresh}
              </Button>
            </div>
          </>
        }
      />

      {mainView !== null && frameSrc !== null && (
        <LivePackFrame
          frameKey={`${mainView.key}:${packReload}`}
          title={mainView.label}
          src={frameSrc}
          sandbox={PACK_TAB_SANDBOX}
          className="w-full h-[calc(100vh-16rem)] min-h-[32rem] border border-rule bg-white"
        />
      )}

      {data === undefined || runs === null ? (
        <p className="mt-8 text-body text-fg-muted italic">{RUNS.loadingRuns}</p>
      ) : (
        <RunRequestList
          source={runs}
          now={now}
          requests={requests}
          attentionSeverity={runAttentionSeverity}
        />
      )}
    </section>
  );
}

function runSynopsis(data: SourceState<RunSummary> | undefined): string {
  if (data === undefined) return RUNS.loadingLanes;
  if (data.status !== 'error') return RUNS.requestsSynopsis(runsInFlight(data).length);
  return RUNS.countsUnavailable(data.error);
}
