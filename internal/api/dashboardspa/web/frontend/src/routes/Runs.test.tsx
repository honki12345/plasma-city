import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  PC_EVENT_PREFIX,
  type RunSummary,
  type SourceStatus,
  type RunLane,
  type SourceState,
} from 'gas-city-dashboard-shared';
import { setActiveCity } from '../api/cityBase';
import { invalidateKey } from '../api/cache';
import { AttentionProvider } from '../attention/context';
import type { AttentionContributor } from '../attention/compose';
import { RUNS, RUN_LIST } from '../lib/ko/runs';
import { listSupervisorBeads, listSupervisorConvoys } from '../supervisor/beadReads';
import { RunsPage } from './Runs';
import { RunSummaryProvider } from '../runs/runSummarySubscription';
import { MemoryRouter } from 'react-router-dom';
import { NowProvider } from '../contexts/NowContext';
import {
  loadSupervisorRunSummaryActiveSource,
  loadSupervisorRunSummaryPreviewSource,
  loadSupervisorRunSummarySource,
} from '../supervisor/runSummary';

// plasmacity-dashboard-bqn: regression coverage for the live-updates wiring
// on /runs. The actual SSE / coalesce / reconnect behavior lives in
// useGcEventRefresh (untested today — separate follow-up bead). These
// tests pin Runs.tsx's contract with that hook + with the api
// client's bypass-TTL refresh path.
//
// What's pinned here:
//   - useGcEventRefresh is called with PC_EVENT_PREFIX.bead and a function.
//   - <SseIndicator state={...} /> renders inside PageHeader meta.
//   - The manual Refresh button refetches the direct supervisor run summary,
//     not the dashboard snapshot facade.
//   - A burst of synthetic SSE matches within the in-component debounce
//     window produces AT MOST one direct run-summary refresh (architect H2
//     upstream-load protection).
//   - The SSE callback no-ops when runs.status !== 'fresh' so
//     fixture-fallback mode isn't hammered (architect H1).

// ca-qsaiha.2: 지금 진행 names a run by its request card, read like the 카드 tab.
vi.mock('../supervisor/beadReads', () => ({
  listSupervisorBeads: vi.fn(),
  listSupervisorConvoys: vi.fn(),
}));

vi.mock('../supervisor/runSummary', () => ({
  loadSupervisorRunSummaryPreviewSource: vi.fn(),
  loadSupervisorRunSummarySource: vi.fn(),
  loadSupervisorRunSummaryActiveSource: vi.fn(),
}));

// Capture the prefixes + onMatch passed to useGcEventRefresh so each
// test can fire synthetic events into Runs' callback directly.
// Bypasses real EventSource — the hook's own coalesce / reconnect is
// not under test here.
const lastHookCall: { prefixes: ReadonlyArray<string> | null; onMatch: (() => void) | null } = {
  prefixes: null,
  onMatch: null,
};
vi.mock('../hooks/useGcEvents', () => ({
  useGcEventRefresh: vi.fn((prefixes: ReadonlyArray<string>, onMatch: () => void) => {
    lastHookCall.prefixes = prefixes;
    lastHookCall.onMatch = onMatch;
    return 'open' as const;
  }),
}));

const mockLoadRunSummaryPreview = loadSupervisorRunSummaryPreviewSource as Mock;
const mockLoadRunSummary = loadSupervisorRunSummarySource as Mock;
// plasmacity-dashboard: SSE-driven refreshes route through the CHEAP active source;
// only the manual Refresh button + one-time first upgrade use the wide source.
const mockLoadRunSummaryActive = loadSupervisorRunSummaryActiveSource as Mock;
const mockListBeads = listSupervisorBeads as Mock;
const mockListConvoys = listSupervisorConvoys as Mock;

function buildRunSource(
  runsStatus: Exclude<SourceStatus, 'error'> = 'fresh',
): SourceState<RunSummary> {
  return {
    source: 'runs',
    status: runsStatus,
    fetchedAt: '2026-05-25T00:00:00.000Z',
    staleAt: '2026-05-25T00:01:00.000Z',
    error: { kind: 'none' },
    data: {
      totalActive: 0,
      totalHistorical: 0,
      historicalLanes: [],
      blockedLanes: [],
      runCounts: {
        total: 0,
        visible: 0,
        prReview: 0,
        designReview: 0,
        bugfix: 0,
        blocked: 0,
        other: 0,
      },
      lanes: [],
      recentChanges: [],
      census: { status: 'unavailable', error: 'run health has not been derived' },
    },
  };
}

function completedLane(): RunLane {
  return {
    id: 'done-root',
    title: 'Completed formula run',
    formula: { status: 'known', name: 'mol-adopt-pr-v2' },
    scope: {
      status: 'available',
      kind: 'city',
      ref: 'racoon-city',
      rootStoreRef: 'city:racoon-city',
    },
    external: { status: 'unavailable', error: 'external unavailable in test' },
    phase: 'complete',
    phaseLabel: 'complete',
    statusCounts: { closed: 2 },
    activeAssignees: [],
    updatedAt: { status: 'available', at: '2026-05-27T22:01:00Z' },
    stages: [
      { key: 'intake', label: 'Intake', status: 'complete' },
      { key: 'implementation', label: 'Implementation', status: 'complete' },
      { key: 'review', label: 'Review', status: 'complete' },
      { key: 'approval', label: 'Approval', status: 'complete' },
      { key: 'finalization', label: 'Finalization', status: 'complete' },
    ],
    progress: {
      status: 'stage_only',
      stage: {
        status: 'available',
        index: 4,
        key: 'finalization',
        label: 'Finalization',
      },
      error: 'active run step unavailable',
    },
    formulaStageResolved: false,
    health: {
      status: 'available',
      data: {
        phaseConfidence: 'known',
        needsOperator: false,
        stuckNode: { status: 'unavailable', error: 'run stuck node unavailable' },
        thrashingDetected: false,
        session: { status: 'unresolved', error: 'run session unresolved' },
      },
    },
  };
}

function requireRunData(source: SourceState<RunSummary>) {
  if (source.status === 'error') throw new Error(source.error);
  return source.data;
}

function activeLane(overrides: Partial<RunLane> = {}): RunLane {
  return {
    ...completedLane(),
    id: 'active-root',
    title: 'Active formula run',
    phase: 'implementation',
    phaseLabel: 'implementation',
    statusCounts: { in_progress: 1 },
    health: {
      status: 'available',
      data: {
        phaseConfidence: 'known',
        needsOperator: false,
        stuckNode: { status: 'unavailable', error: 'run stuck node unavailable' },
        thrashingDetected: false,
        session: { status: 'unresolved', error: 'run session unresolved' },
      },
    },
    ...overrides,
  };
}

function contributor(items: ReturnType<AttentionContributor['getItems']>): AttentionContributor {
  return {
    id: 'runs:test',
    domain: 'runs',
    getItems: () => items,
  };
}

beforeEach(() => {
  setActiveCity('racoon-city');
  mockLoadRunSummaryPreview.mockReset();
  mockLoadRunSummary.mockReset();
  mockLoadRunSummaryActive.mockReset();
  lastHookCall.prefixes = null;
  lastHookCall.onMatch = null;
  invalidateKey('runs:summary:racoon-city');
  invalidateKey('beads:board:racoon-city::open');
  invalidateKey('beads:convoys:racoon-city');
  mockListBeads.mockReset();
  mockListConvoys.mockReset();
  mockListBeads.mockResolvedValue({ items: [], total: 0 });
  mockListConvoys.mockResolvedValue([]);
  mockLoadRunSummaryPreview.mockResolvedValue(buildRunSource('fresh'));
  mockLoadRunSummary.mockResolvedValue(buildRunSource('fresh'));
  mockLoadRunSummaryActive.mockResolvedValue(buildRunSource('fresh'));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function mount(initialPath = '/runs', contributors: readonly AttentionContributor[] = []) {
  return render(
    <MemoryRouter
      initialEntries={[initialPath]}
      future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
    >
      <NowProvider intervalMs={1_000_000}>
        <AttentionProvider contributors={contributors}>
          <RunSummaryProvider>
            <RunsPage />
          </RunSummaryProvider>
        </AttentionProvider>
      </NowProvider>
    </MemoryRouter>,
  );
}

async function waitForMount() {
  // Wait until the Refresh button mounts AND becomes enabled (loading
  // flips back to false after the initial fetcher resolves). Using the
  // disabled-to-enabled transition rather than text presence keeps the
  // wait stable across copy changes and avoids substring collisions
  // (the page renders both "Active" in CountsHeader and "active
  // runs" in the synopsis line).
  //
  // plasmacity-dashboard-fc3k: this only proves the preview fetch resolved
  // and the button enabled — the run-summary lanes / rig headers / counts
  // / error banner paint on a LATER state commit, and the full refresh is
  // dispatched from a useEffect that runs after that. So any assertion
  // that reads loaded run-summary data must use an async query
  // (findByText / findByRole / waitFor), not a synchronous getBy*, or it
  // races the paint under full-suite parallel load.
  const btn = (await screen.findByRole('button', {
    name: /^새로 고(침|치는 중)$/,
  })) as HTMLButtonElement;
  await waitFor(() => expect(btn.disabled).toBe(false));
}

describe('RunsPage — SSE wiring (plasmacity-dashboard-bqn)', () => {
  it('paints from the fast preview source before the full run summary resolves', async () => {
    const preview = buildRunSource('fresh');
    const previewRuns = requireRunData(preview);
    previewRuns.totalActive = 1;
    previewRuns.runCounts.total = 1;
    previewRuns.runCounts.visible = 1;
    previewRuns.lanes = [activeLane({ title: 'Preview formula run' })];
    mockLoadRunSummaryPreview.mockResolvedValue(preview);
    const full = deferred<SourceState<RunSummary>>();
    mockLoadRunSummary.mockReturnValue(full.promise);

    mount();

    expect(await screen.findByRole('link', { name: /Preview formula run/i })).toBeTruthy();
    expect(screen.queryByText(RUNS.loadingRuns)).toBeNull();
    expect(mockLoadRunSummaryPreview).toHaveBeenCalledTimes(1);
    // waitFor (see waitForMount): the full refresh fires from a useEffect a
    // commit after the preview link paints. Mock is called once, so this
    // still pins "exactly one" without weakening the assertion.
    await waitFor(() => expect(mockLoadRunSummary).toHaveBeenCalledTimes(1));

    await act(async () => {
      full.resolve(buildRunSource('fresh'));
      await full.promise;
    });
    await waitForMount();
  });

  it('subscribes to useGcEventRefresh with [bead.] prefix', async () => {
    mount();
    await waitForMount();
    expect(lastHookCall.prefixes).toEqual([PC_EVENT_PREFIX.bead]);
    expect(typeof lastHookCall.onMatch).toBe('function');
  });

  it('renders the SseIndicator in PageHeader meta', async () => {
    mount();
    await waitForMount();
    // SseIndicator with state='open' renders a StatusBadge with label 'live'.
    expect(await screen.findByText('실시간')).toBeTruthy();
  });

  it('marks run lanes that match composed run attention without hiding other runs', async () => {
    const source = buildRunSource('fresh');
    const runs = requireRunData(source);
    const blocked = activeLane({
      id: 'blocked-root',
      title: 'Blocked formula run',
      phase: 'blocked',
      phaseLabel: 'blocked',
      statusCounts: { blocked: 1 },
      health: {
        status: 'available',
        data: {
          phaseConfidence: 'known',
          needsOperator: true,
          stuckNode: { status: 'unavailable', error: 'run stuck node unavailable' },
          thrashingDetected: false,
          session: { status: 'unresolved', error: 'run session unresolved' },
        },
      },
    });
    const calm = activeLane({
      id: 'calm-root',
      title: 'Calm formula run',
      phase: 'implementation',
      phaseLabel: 'implementation',
      statusCounts: { in_progress: 1 },
    });
    runs.totalActive = 2;
    runs.runCounts.total = 2;
    runs.runCounts.blocked = 1;
    runs.lanes = [blocked, calm];
    mockLoadRunSummary.mockResolvedValue(source);

    mount('/runs', [
      contributor([
        {
          id: 'runs:blocked-root:needs-operator',
          domain: 'runs',
          severity: 'attention',
          title: 'Blocked formula run needs operator',
        },
      ]),
    ]);

    const blockedLink = await screen.findByRole('link', { name: /Blocked formula run/i });
    const calmLink = await screen.findByRole('link', { name: /Calm formula run/i });

    expect(blockedLink.closest('li')?.getAttribute('data-attention-severity')).toBe('attention');
    expect(calmLink.closest('li')?.getAttribute('data-attention-severity')).toBeNull();
  });

  it('does not flatten an unavailable run count into zero (first load, no prior data)', async () => {
    // A GENUINE first-load failure — both the preview paint and the full refresh
    // error with no prior good snapshot to retain — still surfaces the error, so
    // an empty view never lies about the store. (A refresh that errors AFTER a
    // good paint is covered by the last-good-retention test in
    // runSummarySubscription.test.tsx: it keeps the good lanes as stale.)
    mockLoadRunSummaryPreview.mockResolvedValue({
      source: 'runs',
      status: 'error',
      error: 'run collector unavailable in test',
    } satisfies SourceState<RunSummary>);
    mockLoadRunSummary.mockResolvedValue({
      source: 'runs',
      status: 'error',
      error: 'run collector unavailable in test',
    } satisfies SourceState<RunSummary>);

    mount();
    await waitForMount();

    expect(
      await screen.findByText(/진행 수 불러오지 못함: run collector unavailable in test/),
    ).toBeTruthy();
    expect(screen.queryByText(RUNS.requestsSynopsis(0))).toBeNull();
  });

  it('manual Refresh button refetches the direct supervisor run summary', async () => {
    mount();
    await waitFor(() => expect(mockLoadRunSummary).toHaveBeenCalledTimes(1));
    await waitForMount();
    // Reset to ignore the mount-effect call.
    mockLoadRunSummary.mockClear();

    const btn = screen.getByRole('button', { name: /^새로 고(침|치는 중)$/ }) as HTMLButtonElement;
    await act(async () => {
      btn.click();
    });

    expect(mockLoadRunSummary).toHaveBeenCalledTimes(1);
  });

  it('coalesces a burst of SSE matches to AT MOST one run-summary refresh within the debounce window', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mount();
    await waitForMount();
    mockLoadRunSummaryActive.mockClear();

    // Simulate a busy slung pipeline: 5 onMatch calls within 1s. The
    // 10s in-component debounce floor must collapse this to a single
    // upstream read. SSE bursts take the CHEAP active source.
    // (useGcEventRefresh's own 2.5s coalesce sits in front of onMatch in
    // production; this test exercises ONLY the Runs-side debounce per
    // architect H2.)
    await act(async () => {
      for (let i = 0; i < 5; i++) {
        lastHookCall.onMatch?.();
        await vi.advanceTimersByTimeAsync(50);
      }
    });

    // Within the 10s window, exactly one (the leading edge) fires.
    // `toBe(1)` rather than `toBeLessThanOrEqual(1)` so a regression
    // that suppresses the leading edge entirely (count would be 0) is
    // caught loudly.
    expect(mockLoadRunSummaryActive.mock.calls.length).toBe(1);
  });

  it('fires a second run-summary refresh once the debounce window elapses', async () => {
    // Pins the trailing edge of the in-component debounce. The burst
    // test above proves we collapse a flurry to one POST; this test
    // proves we DON'T accidentally latch the gate shut forever. If a
    // future refactor drops the `lastRefreshAtRef.current = Date.now()`
    // reset (or fails to clear it on error), the second event would be
    // silently swallowed and the page would stop receiving live updates
    // until full reload. Catch that loudly here.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mount();
    await waitForMount();
    mockLoadRunSummaryActive.mockClear();

    // Leading edge: one event, one CHEAP read.
    await act(async () => {
      lastHookCall.onMatch?.();
    });
    expect(mockLoadRunSummaryActive.mock.calls.length).toBe(1);

    // Advance past the 10s debounce floor (REFRESH_DEBOUNCE_MS = 10_000
    // in the subscription; +100ms cushion so we're unambiguously past it).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_100);
    });

    // Second event after the window must fire a second CHEAP read.
    await act(async () => {
      lastHookCall.onMatch?.();
    });
    expect(mockLoadRunSummaryActive.mock.calls.length).toBe(2);
  });

  it('SSE callback no-ops when runs source status is not fresh', async () => {
    // First load returns a fixture-status source (pc supervisor is
    // down, committed fixtures are serving). SSE-driven force
    // refresh must NOT fire in this state — otherwise we hammer
    // loadFixture every coalesce-tick during a pc outage.
    mockLoadRunSummary.mockResolvedValue(buildRunSource('fixture'));
    mount();
    await waitForMount();
    mockLoadRunSummary.mockClear();
    mockLoadRunSummaryActive.mockClear();

    await act(async () => {
      lastHookCall.onMatch?.();
    });

    // Fixture status short-circuits before any refresh — neither path fires.
    expect(mockLoadRunSummary).not.toHaveBeenCalled();
    expect(mockLoadRunSummaryActive).not.toHaveBeenCalled();
  });
});

describe('RunsPage — partial lane set (plasmacity-dashboard-n6f1)', () => {
  it('surfaces a "runs partial" degraded signal when lanesPartial is set', async () => {
    const source = buildRunSource('fresh');
    requireRunData(source).lanesPartial = true;
    mockLoadRunSummary.mockResolvedValue(source);

    mount();
    await waitForMount();

    const marker = await screen.findByText(RUNS.partial);
    const live = await screen.findByText('실시간');
    expect(marker).toBeTruthy();
    expect(marker.getAttribute('role')).toBe('status');
    expect(live.compareDocumentPosition(marker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('omits the partial signal on a clean direct run source', async () => {
    mount();
    await waitForMount();

    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('RunsPage — 지금 진행 list (ca-qsaiha.2)', () => {
  function blockedLane(): RunLane {
    return activeLane({
      id: 'pc-1920',
      title: 'mol-focus-review latch',
      phase: 'blocked',
      phaseLabel: 'blocked',
      statusCounts: { blocked: 1 },
    });
  }

  it('lists blocked runs first, one line each, and leaves finished runs out', async () => {
    const source = buildRunSource('fresh');
    const runs = requireRunData(source);
    runs.totalActive = 1;
    runs.totalHistorical = 1;
    runs.lanes = [activeLane()];
    runs.blockedLanes = [blockedLane()];
    runs.historicalLanes = [completedLane()];
    mockLoadRunSummary.mockResolvedValue(source);

    mount();
    await waitForMount();

    const list = await screen.findByRole('region', { name: RUN_LIST.region });
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]!.textContent).toContain('✕');
    expect(rows[0]!.textContent).toContain('mol-focus-review latch');
    expect(rows[0]!.textContent).toContain('pc-1920');
    expect(rows[1]!.textContent).toContain('Active formula run');
    expect(list.textContent).not.toContain('Completed formula run');
    expect(within(list).getByText(RUN_LIST.heading(2))).toBeTruthy();
    expect(await screen.findByText(RUNS.requestsSynopsis(2))).toBeTruthy();
    // No 지난 진행 toggle and no old stage-flow grammar line.
    expect(screen.queryByRole('button', { name: /지난 진행/ })).toBeNull();
    expect(screen.queryByText(/단계 흐름/)).toBeNull();
  });

  it('shows an empty line when nothing is in flight', async () => {
    mount();
    await waitForMount();
    const list = await screen.findByRole('region', { name: RUN_LIST.region });
    expect(within(list).getByText(RUN_LIST.empty)).toBeTruthy();
  });

  it('names a run by the request card it carries instead of the formula name', async () => {
    const source = buildRunSource('fresh');
    const runs = requireRunData(source);
    runs.totalActive = 2;
    runs.lanes = [
      activeLane({ id: 'ca-run1', title: 'inbox-card' }),
      activeLane({ id: 'ca-run2', title: 'inbox-card' }),
    ];
    mockLoadRunSummary.mockResolvedValue(source);
    mockListBeads.mockResolvedValue({
      items: [
        {
          id: 'ca-run1',
          title: 'inbox-card',
          status: 'in_progress',
          issue_type: 'task',
          metadata: { 'pc.kind': 'workflow', 'pc.input_convoy_id': 'ca-convoy1' },
        },
        {
          id: 'ca-run2',
          title: 'inbox-card',
          status: 'in_progress',
          issue_type: 'task',
          metadata: { 'pc.kind': 'workflow' },
        },
        {
          id: 'ca-req1.2',
          title: '진행 탭을 판정표 하나로',
          status: 'open',
          issue_type: 'task',
        },
        {
          id: 'ca-req2',
          title: '메일 답장 스위치',
          status: 'in_progress',
          issue_type: 'task',
          metadata: { 'inbox.workflow': 'ca-run2' },
        },
      ],
      total: 4,
    });
    mockListConvoys.mockResolvedValue([
      {
        id: 'ca-convoy1',
        title: 'input convoy for ca-req1.2',
        status: 'open',
        issue_type: 'convoy',
        dependencies: [{ issue_id: 'ca-convoy1', depends_on_id: 'ca-req1.2', type: 'tracks' }],
      },
    ]);

    mount();
    await waitForMount();

    const list = await screen.findByRole('region', { name: RUN_LIST.region });
    const first = await within(list).findByRole('link', { name: '진행 탭을 판정표 하나로' });
    expect(first.getAttribute('href')).toContain('/runs/ca-run1');
    expect(first.closest('li')?.textContent).toContain('ca-req1.2 · ca-run1');
    expect(within(list).getByRole('link', { name: '메일 답장 스위치' })).toBeTruthy();
    expect(within(list).queryByRole('link', { name: 'inbox-card' })).toBeNull();
  });

  it('keeps the run title when the request reads fail', async () => {
    const source = buildRunSource('fresh');
    const runs = requireRunData(source);
    runs.totalActive = 1;
    runs.lanes = [activeLane({ id: 'ca-run1', title: 'inbox-card' })];
    mockLoadRunSummary.mockResolvedValue(source);
    mockListBeads.mockRejectedValue(new Error('beads unavailable'));

    mount();
    await waitForMount();

    const list = await screen.findByRole('region', { name: RUN_LIST.region });
    expect(await within(list).findByRole('link', { name: 'inbox-card' })).toBeTruthy();
  });
});

describe('RunsPage — partial glyph (plasmacity-dashboard-2j8e.2)', () => {
  it('pairs the partial indicator with a ◐ glyph (DESIGN.md status = glyph + word)', async () => {
    const source = buildRunSource('fresh');
    requireRunData(source).lanesPartial = true;
    mockLoadRunSummary.mockResolvedValue(source);

    mount();
    await waitForMount();

    const marker = await screen.findByRole('status');
    expect(marker.textContent).toContain('◐');
    expect(marker.textContent).toContain(RUNS.partial);
  });
});

describe('RunsPage — degraded first load recovery (plasmacity-dashboard-4xcv)', () => {
  it('renders the partial notice, not the empty state, when a partial fetch yields zero lanes', async () => {
    const source = buildRunSource('fresh');
    requireRunData(source).lanesPartial = true;
    mockLoadRunSummary.mockResolvedValue(source);

    mount();
    await waitForMount();

    expect(await screen.findByText(RUN_LIST.partial)).toBeTruthy();
    expect(screen.queryByText(RUN_LIST.empty)).toBeNull();
  });

  const errorSource = {
    source: 'runs',
    status: 'error',
    error: 'supervisor warming up',
  } satisfies SourceState<RunSummary>;

  it('auto-retries a degraded load with backoff, bounded by the retry budget', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // Both fetchers keep failing so the degraded state persists and the
    // retry chain is observable in isolation (a successful retry would
    // also trigger the one-time full refresh, which is covered elsewhere).
    // Fresh object per call: the real loaders construct a new source every
    // load, and React's setState bails out on identical references.
    mockLoadRunSummaryPreview.mockImplementation(async () => ({ ...errorSource }));
    mockLoadRunSummary.mockImplementation(async () => ({ ...errorSource }));

    mount();
    await waitForMount();
    expect(mockLoadRunSummary).not.toHaveBeenCalled();

    // Retries fire on the 2s / 5s / 10s backoff ladder...
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_100);
    });
    expect(mockLoadRunSummary).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100);
    });
    expect(mockLoadRunSummary).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_100);
    });
    expect(mockLoadRunSummary).toHaveBeenCalledTimes(3);

    // ...and stop once the budget is spent (SSE / manual take over).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(mockLoadRunSummary).toHaveBeenCalledTimes(3);
  });

  it('SSE callback refreshes when the runs source is in error state', async () => {
    // The old guard skipped every non-fresh status, so an error first
    // load latched the page dead until a manual refresh. A bead event is
    // exactly the cue to try live data again — via the CHEAP active source.
    mockLoadRunSummaryPreview.mockResolvedValue(errorSource);
    mockLoadRunSummary.mockResolvedValue(errorSource);
    mockLoadRunSummaryActive.mockResolvedValue(errorSource);

    mount();
    await waitForMount();
    mockLoadRunSummaryActive.mockClear();

    await act(async () => {
      lastHookCall.onMatch?.();
    });

    expect(mockLoadRunSummaryActive).toHaveBeenCalledTimes(1);
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
