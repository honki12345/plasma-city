import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { UsageBody } from 'gas-city-dashboard-shared/pc-supervisor';
import { MemoryRouter } from 'react-router-dom';
import type { RunSummarySubscription } from '../runs/runSummarySubscription';
import { invalidate } from '../api/cache';
import { FRAME } from '../lib/ko/frame';
import { COCKPIT } from '../lib/ko/home';
import {
  emitToAllFakeEventSources,
  FakeEventSource,
  fakeEventSources,
  openAllFakeEventSources,
} from '../test/fakeEventSource';
import { CockpitHomePage } from './CockpitHome';

const mocks = vi.hoisted(() => ({
  cityUsage: vi.fn(),
  cityStatus: vi.fn(),
  runCensus: vi.fn(),
  listSessions: vi.fn(),
  runSummary: vi.fn(),
}));

vi.mock('../supervisor/client', () => ({
  SUPERVISOR_REQUEST_TIMEOUT_MS: 60_000,
  supervisorApi: () => ({
    cityUsage: mocks.cityUsage,
    cityStatus: mocks.cityStatus,
    runCensus: mocks.runCensus,
    listSessions: mocks.listSessions,
    cityEventStreamUrl: (city: string) => `/v0/city/${city}/events/stream`,
  }),
}));

vi.mock('../runs/runSummarySubscription', () => ({
  useRunSummary: () => mocks.runSummary() as RunSummarySubscription,
}));

const router = (children: React.ReactNode) => (
  <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
    {children}
  </MemoryRouter>
);

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function emptyTotals() {
  return {
    invocations: 0,
    compute_facts: 0,
    input_tokens: 0,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_creation_tokens: 0,
    wall_seconds: 0,
    cost_usd_estimate: 0,
    unpriced: 0,
  };
}

function availableRunSummary(): RunSummarySubscription {
  return {
    loading: false,
    error: null,
    refresh: vi.fn(),
    sseState: 'open',
    source: {
      source: 'runs',
      status: 'available',
      fetchedAt: '2026-07-14T12:00:00Z',
      data: {
        totalActive: 1,
        totalHistorical: 0,
        runCounts: {
          total: 1,
          visible: 1,
          prReview: 0,
          designReview: 0,
          bugfix: 0,
          blocked: 0,
          other: 1,
        },
        lanes: [
          {
            id: 'run-1',
            title: 'Deploy',
            formula: { status: 'known', name: 'deploy' },
            scope: { status: 'unavailable', error: 'scope missing' },
            external: { status: 'unavailable', error: 'external missing' },
            phase: 'active',
            phaseLabel: 'publish',
            statusCounts: {},
            activeAssignees: [],
            updatedAt: { status: 'unavailable', error: 'unknown' },
            stages: Array.from({ length: 7 }, (_, index) => ({
              key: `s${index}`,
              label: `S${index}`,
            })),
            progress: {
              status: 'active_step',
              stage: { status: 'available', index: 6, key: 's6', label: 'publish' },
              attempt: { status: 'available', value: 2 },
            },
            formulaStageResolved: true,
            health: { status: 'unavailable', error: 'not enriched' },
          },
        ],
        historicalLanes: [],
        blockedLanes: [],
        recentChanges: [],
        census: { status: 'unavailable', error: 'not needed' },
      },
    },
  } as unknown as RunSummarySubscription;
}

describe('<CockpitHomePage>', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  beforeEach(() => {
    invalidate('cockpit:');
    mocks.cityUsage.mockReset().mockResolvedValue({
      available: true,
      recording: true,
      source: 'local_estimate',
      today: {
        invocations: 42,
        compute_facts: 0,
        input_tokens: 1000,
        output_tokens: 200,
        cache_read_tokens: 300,
        cache_creation_tokens: 0,
        wall_seconds: 0,
        cost_usd_estimate: 1.25,
        unpriced: 0,
      },
      last_24h: {
        invocations: 128,
        compute_facts: 0,
        input_tokens: 300000,
        output_tokens: 41000,
        cache_read_tokens: 5000,
        cache_creation_tokens: 0,
        wall_seconds: 0,
        cost_usd_estimate: 3.75,
        unpriced: 0,
      },
      recent: {
        invocations: 3,
        compute_facts: 0,
        input_tokens: 500,
        output_tokens: 100,
        cache_read_tokens: 0,
        cache_creation_tokens: 0,
        wall_seconds: 0,
        cost_usd_estimate: 0.5,
        unpriced: 0,
      },
      recent_by_session: [],
      recent_window_secs: 300,
      updated_at: '2026-07-14T12:00:00Z',
    });
    mocks.cityStatus.mockReset().mockResolvedValue({
      name: 'test-city',
      path: '/tmp/test-city',
      agent_count: 2,
      rig_count: 1,
      running: 2,
      suspended: false,
      uptime_sec: 10,
      agents: { total: 2, running: 2, suspended: 0, quarantined: 0 },
      rigs: { total: 1, suspended: 0 },
      work: { open: 3, ready: 1, in_progress: 1 },
      mail: { total: 2, unread: 0 },
      session_counts_detail: { active: 2, suspended: 0 },
      store_health: {
        live_rows: 10,
        path: '/tmp/store',
        ratio_mb_per_row: 0.1,
        size_bytes: 10,
        threshold_mb_per_row: 1,
        warning: false,
      },
    });
    mocks.runCensus.mockReset().mockResolvedValue({
      runs: [],
      status_counts: {
        pending: 2,
        active: 1,
        waiting: 1,
        canceling: 0,
        completed: 4,
        failed: 0,
        canceled: 0,
        skipped: 0,
      },
    });
    mocks.listSessions.mockReset().mockResolvedValue({
      items: [
        {
          id: 's1',
          session_name: 'worker',
          title: 'Worker',
          provider: 'claude',
          template: 'worker',
          state: 'active',
          attached: false,
          running: true,
          created_at: '2026-07-14T00:00:00Z',
          context_pct: 65,
        },
      ],
      total: 1,
    });
    mocks.runSummary.mockReturnValue(availableRunSummary());
  });

  it('renders real cockpit readings, canonical run states, and variable run progress', async () => {
    render(router(<CockpitHomePage />));
    expect(await screen.findByRole('status', { name: '오늘 모델 호출: 42' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '대기: 2' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'deploy: 7단계 중 7단계, 재시도 2회차' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Worker: 맥락 65% 사용' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '실시간 소식: 정상, 연결됨' })).toBeTruthy();
  });

  it('follows the event stream: a session event re-reads sessions and status, a bead event status and runs', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fakeEventSources.length = 0;
    vi.stubGlobal('EventSource', FakeEventSource);
    try {
      render(router(<CockpitHomePage />));
      await screen.findByRole('status', { name: '오늘 모델 호출: 42' });
      act(() => openAllFakeEventSources());
      expect(await screen.findByText(FRAME.sseLive)).toBeTruthy();
      const before = {
        sessions: mocks.listSessions.mock.calls.length,
        status: mocks.cityStatus.mock.calls.length,
        runs: mocks.runCensus.mock.calls.length,
        usage: mocks.cityUsage.mock.calls.length,
      };

      act(() => emitToAllFakeEventSources({ type: 'session.woke', subject: 's1' }));
      await waitFor(() => expect(mocks.listSessions.mock.calls.length).toBe(before.sessions + 1));
      expect(mocks.cityStatus.mock.calls.length).toBe(before.status + 1);
      expect(mocks.runCensus.mock.calls.length).toBe(before.runs);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_100);
      });
      act(() =>
        emitToAllFakeEventSources({ type: 'bead.updated', payload: { bead: { id: 'b' } } }),
      );
      await waitFor(() => expect(mocks.runCensus.mock.calls.length).toBe(before.runs + 1));
      expect(mocks.cityStatus.mock.calls.length).toBe(before.status + 2);
      expect(mocks.listSessions.mock.calls.length).toBe(before.sessions + 1);
      // Usage has no event; it stays on its own poll.
      expect(mocks.cityUsage.mock.calls.length).toBe(before.usage);

      // Paused instruments hold still.
      fireEvent.click(screen.getByRole('button', { name: COCKPIT.pauseInstruments }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_100);
      });
      act(() => emitToAllFakeEventSources({ type: 'session.stopped', subject: 's1' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(mocks.listSessions.mock.calls.length).toBe(before.sessions + 1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('renders the rolling last-24h token, invocation, and cost tiles', async () => {
    render(router(<CockpitHomePage />));
    expect(await screen.findByRole('status', { name: '입력 토큰: 300K' })).toBeTruthy();
    expect(screen.getByRole('status', { name: '출력 토큰: 41K' })).toBeTruthy();
    expect(screen.getByRole('status', { name: '모델 호출: 128' })).toBeTruthy();
    expect(screen.getByRole('status', { name: '추정 비용: $3.75' })).toBeTruthy();
  });

  it('surfaces last-24h totals when today and recent have reset to zero across midnight', async () => {
    // The exact production shape: an idle stretch crossed UTC midnight, so the
    // today (midnight-reset) and recent (300s) windows read zero while the
    // rolling 24h window still holds yesterday's real work ($1.49 / 341k tokens).
    const usage = (await mocks.cityUsage()) as UsageBody;
    const zeroTotals = {
      invocations: 0,
      compute_facts: 0,
      input_tokens: 0,
      output_tokens: 0,
      cache_read_tokens: 0,
      cache_creation_tokens: 0,
      wall_seconds: 0,
      cost_usd_estimate: 0,
      unpriced: 0,
    };
    mocks.cityUsage.mockResolvedValue({
      ...usage,
      today: { ...zeroTotals },
      recent: { ...zeroTotals },
      last_24h: {
        ...zeroTotals,
        invocations: 128,
        input_tokens: 300000,
        output_tokens: 41000,
        cost_usd_estimate: 1.49,
      },
    });

    render(router(<CockpitHomePage />));

    // today is amnesiac after the reset...
    expect(await screen.findByRole('status', { name: '오늘 모델 호출: 0' })).toBeTruthy();
    // ...but the rolling 24h window still shows the real numbers.
    expect(screen.getByRole('status', { name: '입력 토큰: 300K' })).toBeTruthy();
    expect(screen.getByRole('status', { name: '출력 토큰: 41K' })).toBeTruthy();
    expect(screen.getByRole('status', { name: '모델 호출: 128' })).toBeTruthy();
    expect(screen.getByRole('status', { name: '추정 비용: $1.49' })).toBeTruthy();
  });

  it('labels the last-24h tiles unavailable when usage cannot be read', async () => {
    mocks.cityUsage.mockRejectedValue(new Error('usage down'));

    render(router(<CockpitHomePage />));

    await waitFor(() =>
      expect(screen.getByRole('status', { name: '입력 토큰: 읽을 수 없음' })).toBeTruthy(),
    );
    expect(screen.getByRole('status', { name: '모델 호출: 읽을 수 없음' })).toBeTruthy();
    expect(screen.getByRole('status', { name: '추정 비용: 읽을 수 없음' })).toBeTruthy();
  });

  it('renders the whole cockpit when a skewed server or public-front proxy omits last_24h', async () => {
    // Deploy-order safety: the SPA ships in the pc-front shield binary while the
    // API is the supervisor behind a proxy that re-marshals usage without
    // last_24h. A 200 lacking the field must degrade the 24h tiles to
    // unavailable — never throw a render-time TypeError that latches the route
    // ErrorBoundary for the entire cockpit home.
    const usage = (await mocks.cityUsage()) as UsageBody;
    const { last_24h: _omitted, ...withoutLast24h } = usage;
    mocks.cityUsage.mockResolvedValue(withoutLast24h);

    render(router(<CockpitHomePage />));

    // The rest of the cockpit still mounts.
    expect(await screen.findByRole('status', { name: '오늘 모델 호출: 42' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '실시간 소식: 정상, 연결됨' })).toBeTruthy();
    // The 24h tiles degrade honestly instead of crashing.
    expect(screen.getByRole('status', { name: '입력 토큰: 읽을 수 없음' })).toBeTruthy();
    expect(screen.getByRole('status', { name: '출력 토큰: 읽을 수 없음' })).toBeTruthy();
    expect(screen.getByRole('status', { name: '모델 호출: 읽을 수 없음' })).toBeTruthy();
    expect(screen.getByRole('status', { name: '추정 비용: 읽을 수 없음' })).toBeTruthy();
  });

  it('surfaces the unpriced-cost note when only the 24h window has unpriced calls', async () => {
    const usage = (await mocks.cityUsage()) as UsageBody;
    mocks.cityUsage.mockResolvedValue({
      ...usage,
      today: { ...usage.today, unpriced: 0 },
      recent: { ...usage.recent, unpriced: 0 },
      last_24h: { ...usage.last_24h!, unpriced: 3 },
    });

    render(router(<CockpitHomePage />));

    const odometer = await screen.findByRole('status', { name: '오늘 모델 호출: 42' });
    expect(odometer.textContent).toContain('가격을 모르는 모델 호출은 비용에서 빠짐');
  });

  it('drives the rate dials off the 24h average when the live 5-minute window is empty', async () => {
    // Facts mint in a burst at session retirement, so the 300s window is empty
    // on a busy pipeline. Production shape: recent 0/0, last_24h 184 calls /
    // 2.65M in / 159k out at $24 — the dials must read the 24h average, not 0.
    const usage = (await mocks.cityUsage()) as UsageBody;
    mocks.cityUsage.mockResolvedValue({
      ...usage,
      recent: emptyTotals(),
      last_24h: {
        ...emptyTotals(),
        invocations: 184,
        input_tokens: 2_650_000,
        output_tokens: 159_000,
        cost_usd_estimate: 24.0,
      },
    });

    render(router(<CockpitHomePage />));

    // 2,809,000 tokens / 86,400 s * 60 = 1950.69/min -> "2K"; $24 / 24 h -> $1.00/hr.
    expect(await screen.findByRole('link', { name: '분당 토큰: 2K' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '시간당 비용 · $: $1.00' })).toBeTruthy();
    // Both dials honestly declare the 24h basis instead of posing as a live rate.
    expect(screen.getAllByText('24시간 평균')).toHaveLength(2);
  });

  it('keeps the live 5-minute window on the dials when recent has model activity', async () => {
    render(router(<CockpitHomePage />));

    // Default mock: recent 600 tokens / 300 s * 60 = 120/min; $0.50 * 3600/300 = $6.00/hr.
    expect(await screen.findByRole('link', { name: '분당 토큰: 120' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '시간당 비용 · $: $6.00' })).toBeTruthy();
    expect(screen.queryByText('24시간 평균')).toBeNull();
  });

  it('marks the rate dials unavailable when neither the live nor the 24h window has activity', async () => {
    const usage = (await mocks.cityUsage()) as UsageBody;
    mocks.cityUsage.mockResolvedValue({
      ...usage,
      recent: emptyTotals(),
      last_24h: emptyTotals(),
    });

    render(router(<CockpitHomePage />));

    expect(await screen.findByRole('link', { name: '분당 토큰: 읽을 수 없음' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '시간당 비용 · $: 읽을 수 없음' })).toBeTruthy();
  });

  it('marks the rate dials unavailable without crashing when a skewed server omits last_24h', async () => {
    const usage = (await mocks.cityUsage()) as UsageBody;
    const { last_24h: _omitted, ...withoutLast24h } = usage;
    mocks.cityUsage.mockResolvedValue({ ...withoutLast24h, recent: emptyTotals() });

    render(router(<CockpitHomePage />));

    // The cockpit still mounts...
    expect(await screen.findByRole('status', { name: '오늘 모델 호출: 42' })).toBeTruthy();
    // ...and the empty-live + absent-24h dials read unavailable rather than a fake 0.
    expect(screen.getByRole('link', { name: '분당 토큰: 읽을 수 없음' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '시간당 비용 · $: 읽을 수 없음' })).toBeTruthy();
  });

  it('publishes a response slower than the poll cadence without starting an overlapping read', async () => {
    vi.useFakeTimers();
    const initialUsage = (await mocks.cityUsage()) as UsageBody;
    const slowUsage = deferred<UsageBody>();
    mocks.cityUsage
      .mockReset()
      .mockReturnValueOnce(slowUsage.promise)
      .mockResolvedValue(initialUsage);

    render(router(<CockpitHomePage />));
    await act(async () => undefined);
    expect(mocks.cityUsage).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(15_001));
    expect(mocks.cityUsage).toHaveBeenCalledTimes(1);

    const publishedUsage = {
      ...initialUsage,
      today: { ...initialUsage.today, invocations: 84 },
      updated_at: '2026-07-14T12:00:16Z',
    };
    await act(async () => {
      slowUsage.resolve(publishedUsage);
      await slowUsage.promise;
    });
    expect(screen.getByRole('status', { name: '오늘 모델 호출: 84' })).toBeTruthy();

    await act(() => vi.advanceTimersByTimeAsync(14_999));
    expect(mocks.cityUsage).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(mocks.cityUsage).toHaveBeenCalledTimes(2);
  });

  it('retries after a bounded deadline when a refresh never settles', async () => {
    vi.useFakeTimers();
    const initialUsage = (await mocks.cityUsage()) as UsageBody;
    const recoveredUsage = {
      ...initialUsage,
      today: { ...initialUsage.today, invocations: 126 },
      updated_at: '2026-07-14T12:01:15Z',
    };
    mocks.cityUsage
      .mockReset()
      .mockResolvedValueOnce(initialUsage)
      .mockImplementationOnce(() => new Promise<UsageBody>(() => undefined))
      .mockResolvedValue(recoveredUsage);

    render(router(<CockpitHomePage />));
    await act(async () => undefined);
    expect(screen.getByRole('status', { name: '오늘 모델 호출: 42' })).toBeTruthy();

    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(mocks.cityUsage).toHaveBeenCalledTimes(2);

    await act(() => vi.advanceTimersByTimeAsync(59_999));
    expect(mocks.cityUsage).toHaveBeenCalledTimes(2);

    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(mocks.cityUsage).toHaveBeenCalledTimes(3);
    expect(screen.getByRole('status', { name: '오늘 모델 호출: 126' })).toBeTruthy();
  });

  it('keeps instruments mounted and labels unavailable sources honestly', async () => {
    mocks.cityUsage.mockRejectedValue(new Error('usage down'));
    mocks.cityStatus.mockRejectedValue(new Error('status down'));
    mocks.runCensus.mockRejectedValue(new Error('runs down'));
    mocks.listSessions.mockRejectedValue(new Error('sessions down'));
    mocks.runSummary.mockReturnValue({
      ...availableRunSummary(),
      source: undefined,
      sseState: 'closed',
    });
    render(router(<CockpitHomePage />));
    await waitFor(() =>
      expect(screen.getByRole('status', { name: '오늘 모델 호출: 읽을 수 없음' })).toBeTruthy(),
    );
    expect(screen.getByTestId('pipeline')).toBeTruthy();
    expect(screen.getByTestId('context-meters')).toBeTruthy();
    expect(screen.getByTestId('run-rings')).toBeTruthy();
    expect(screen.getByRole('link', { name: '실시간 소식: 알 수 없음, 끊김' })).toBeTruthy();
    expect(screen.getAllByText(/읽을 수 없음|불러오지 못함/).length).toBeGreaterThan(0);
  });

  it('keeps partial usage provenance beside the available odometer reading', async () => {
    const usage = await mocks.cityUsage();
    mocks.cityUsage.mockResolvedValue({
      ...usage,
      partial: true,
      partial_reasons: ['usage history exceeded the dashboard read limit'],
    });

    render(router(<CockpitHomePage />));

    const odometer = await screen.findByRole('status', { name: '오늘 모델 호출: 42' });
    expect(odometer.textContent).toContain('usage history exceeded the dashboard read limit');
  });

  it('distinguishes an available historical reading from active recording', async () => {
    const usage = await mocks.cityUsage();
    mocks.cityUsage.mockResolvedValue({ ...usage, recording: false });

    render(router(<CockpitHomePage />));

    const odometer = await screen.findByRole('status', { name: '오늘 모델 호출: 42' });
    expect(odometer.textContent).toContain('사용량 기록 꺼짐');
  });

  it('does not present stale status-derived system readings as healthy', async () => {
    const first = render(router(<CockpitHomePage />));
    expect(await screen.findByRole('link', { name: 'Dolt 카드함: 정상, 정상' })).toBeTruthy();
    first.unmount();

    mocks.cityStatus.mockRejectedValue(new Error('status refresh failed'));
    render(router(<CockpitHomePage />));

    expect(await screen.findByText('도시 상태 오래됨 · 새로 고침 실패')).toBeTruthy();
    expect(
      screen.getByRole('link', {
        name: 'Dolt 카드함: 알 수 없음, 오래됨 · 마지막 보고 정상',
      }),
    ).toBeTruthy();
  });

  it('keeps stale status provenance latched while a retry is in flight', async () => {
    const first = render(router(<CockpitHomePage />));
    expect(await screen.findByRole('link', { name: 'Dolt 카드함: 정상, 정상' })).toBeTruthy();
    first.unmount();

    vi.useFakeTimers();
    mocks.cityStatus.mockRejectedValueOnce(new Error('status refresh failed'));
    render(router(<CockpitHomePage />));
    await act(async () => undefined);
    expect(screen.getByText('도시 상태 오래됨 · 새로 고침 실패')).toBeTruthy();

    mocks.cityStatus.mockImplementationOnce(() => new Promise(() => undefined));
    await act(() => vi.advanceTimersByTimeAsync(15_000));

    expect(screen.getByText('도시 상태 오래됨 · 새로 고침 실패')).toBeTruthy();
    expect(
      screen.getByRole('link', {
        name: 'Dolt 카드함: 알 수 없음, 오래됨 · 마지막 보고 정상',
      }),
    ).toBeTruthy();
  });

  it('uses the session list when detailed active-session counts are absent', async () => {
    const current = await mocks.cityStatus();
    const { session_counts_detail: _detail, ...withoutSessionCounts } = current;
    mocks.cityStatus.mockResolvedValue({ ...withoutSessionCounts, running: 99 });

    render(router(<CockpitHomePage />));

    expect(await screen.findByRole('link', { name: '일하는 세션: 1' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: '일하는 세션: 99' })).toBeNull();
  });

  it('reports failed store maintenance when the size ratio is within threshold', async () => {
    const current = await mocks.cityStatus();
    mocks.cityStatus.mockResolvedValue({
      ...current,
      store_health: { ...current.store_health, last_gc_status: 'failed', warning: false },
    });

    render(router(<CockpitHomePage />));

    expect(
      await screen.findByRole('link', {
        name: 'Dolt 카드함: 주의, 정비 실패',
      }),
    ).toBeTruthy();
  });

  it('marks partial status lamps unknown and reports failed store maintenance', async () => {
    const current = await mocks.cityStatus();
    mocks.cityStatus.mockResolvedValue({
      ...current,
      partial: true,
      store_health: { ...current.store_health, last_gc_status: 'failed' },
    });

    render(router(<CockpitHomePage />));

    expect(
      await screen.findByRole('link', {
        name: 'Dolt 카드함: 알 수 없음, 일부만 받음 · 마지막 보고 정비 실패',
      }),
    ).toBeTruthy();
  });

  it('freezes live instrument projections while paused', async () => {
    vi.useFakeTimers();
    const view = render(router(<CockpitHomePage />));
    await act(async () => undefined);
    expect(screen.getByRole('link', { name: '실시간 소식: 정상, 연결됨' })).toBeTruthy();
    expect(mocks.cityUsage).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '계기판 멈추기' }));
    mocks.runSummary.mockReturnValue({ ...availableRunSummary(), sseState: 'closed' });
    view.rerender(router(<CockpitHomePage />));

    await act(() => vi.advanceTimersByTimeAsync(120_000));

    expect(screen.getByRole('button', { name: '계기판 다시 움직이기' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '실시간 소식: 정상, 연결됨' })).toBeTruthy();
    expect(mocks.cityUsage).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '계기판 다시 움직이기' }));
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(mocks.cityUsage).toHaveBeenCalledTimes(2);
  });
});
