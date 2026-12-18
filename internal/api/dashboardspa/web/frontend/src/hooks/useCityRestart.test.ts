import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CityInfo } from 'gas-city-dashboard-shared/pc-supervisor';
import {
  DOWN_POLL_MS,
  UP_POLL_MS,
  nextCityRestartState,
  useCityRestart,
  type CityRestartState,
} from './useCityRestart';

const listCities = vi.fn();

vi.mock('../supervisor/client', () => ({
  supervisorApi: () => ({ listCities }),
}));

function city(over: Partial<CityInfo> = {}): CityInfo {
  return { name: 'calabii', path: '/srv/calabii', running: true, ...over };
}

const UP: CityRestartState = { kind: 'up' };

describe('nextCityRestartState', () => {
  it('stays up while the city is running', () => {
    expect(nextCityRestartState(UP, { ok: true, city: city() }, 0, 1_000)).toEqual(UP);
  });

  it('turns a not-running city into restarting with the current phase and step', () => {
    const next = nextCityRestartState(
      UP,
      { ok: true, city: city({ running: false, status: 'adopting_sessions' }) },
      0,
      1_000,
    );
    expect(next).toEqual({ kind: 'restarting', since: 1_000, phase: 'adopting_sessions', step: 4 });
  });

  it('keeps the first-seen time while the phase moves on', () => {
    const prev: CityRestartState = {
      kind: 'restarting',
      since: 1_000,
      phase: 'adopting_sessions',
      step: 4,
    };
    const next = nextCityRestartState(
      prev,
      { ok: true, city: city({ running: false, status: 'starting_agents' }) },
      0,
      90_000,
    );
    expect(next).toEqual({ kind: 'restarting', since: 1_000, phase: 'starting_agents', step: 5 });
  });

  it('turns a city the supervisor failed to start into failed, not restarting', () => {
    const next = nextCityRestartState(
      UP,
      {
        ok: true,
        city: city({
          running: false,
          status: 'init_failed',
          error: ' bead store: dolt not found ',
        }),
      },
      0,
      1_000,
    );
    expect(next).toEqual({ kind: 'failed', since: 1_000, error: 'bead store: dolt not found' });
  });

  it('treats any reported error as failed, and keeps the first-seen time', () => {
    const prev: CityRestartState = {
      kind: 'restarting',
      since: 1_000,
      phase: 'starting_bead_store',
      step: 2,
    };
    const next = nextCityRestartState(
      prev,
      { ok: true, city: city({ running: false, status: 'starting_bead_store', error: 'boom' }) },
      0,
      50_000,
    );
    expect(next).toEqual({ kind: 'failed', since: 1_000, error: 'boom' });
    expect(
      nextCityRestartState(
        UP,
        { ok: true, city: city({ running: false, status: 'init_failed' }) },
        0,
        5,
      ),
    ).toEqual({ kind: 'failed', since: 5, error: null });
  });

  it('shows an unknown phase without a step number', () => {
    const next = nextCityRestartState(
      UP,
      { ok: true, city: city({ running: false, status: 'something_new' }) },
      0,
      1_000,
    );
    expect(next).toEqual({ kind: 'restarting', since: 1_000, phase: 'something_new', step: null });
  });

  it('ignores a single failed read and reports unreachable after two in a row', () => {
    expect(nextCityRestartState(UP, { ok: false }, 1, 1_000)).toEqual(UP);
    expect(nextCityRestartState(UP, { ok: false }, 2, 4_000)).toEqual({
      kind: 'unreachable',
      since: 4_000,
    });
  });

  it('a city missing from the list is not a restart (the city picker owns that case)', () => {
    const prev: CityRestartState = { kind: 'unreachable', since: 1_000 };
    expect(nextCityRestartState(prev, { ok: true, city: undefined }, 0, 5_000)).toEqual(UP);
  });
});

describe('useCityRestart', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    listCities.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function flush(ms = 0) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it('checks right away, then reconnects (onRecovered) once the city runs again', async () => {
    listCities.mockResolvedValue({
      items: [city({ running: false, status: 'adopting_sessions' })],
      total: 1,
    });
    const onRecovered = vi.fn();
    const { result } = renderHook(() => useCityRestart('calabii', { onRecovered }));

    await flush();
    expect(listCities).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ kind: 'restarting', phase: 'adopting_sessions' });

    // While restarting it re-checks every few seconds, not every ten.
    listCities.mockResolvedValue({ items: [city()], total: 1 });
    await flush(DOWN_POLL_MS);
    expect(listCities).toHaveBeenCalledTimes(2);
    expect(result.current).toEqual({ kind: 'up' });
    expect(onRecovered).toHaveBeenCalledTimes(1);
  });

  it('does not reconnect when the city was up all along', async () => {
    listCities.mockResolvedValue({ items: [city()], total: 1 });
    const onRecovered = vi.fn();
    const { result } = renderHook(() => useCityRestart('calabii', { onRecovered }));

    await flush();
    await flush(UP_POLL_MS);
    expect(listCities).toHaveBeenCalledTimes(2);
    expect(result.current).toEqual({ kind: 'up' });
    expect(onRecovered).not.toHaveBeenCalled();
  });

  it('reports unreachable when the supervisor stops answering, then recovers', async () => {
    listCities.mockRejectedValue(new TypeError('Failed to fetch'));
    const onRecovered = vi.fn();
    const { result } = renderHook(() => useCityRestart('calabii', { onRecovered }));

    await flush();
    expect(result.current).toEqual({ kind: 'up' });
    await flush(UP_POLL_MS);
    expect(result.current).toMatchObject({ kind: 'unreachable' });

    listCities.mockResolvedValue({ items: [city()], total: 1 });
    await flush(DOWN_POLL_MS);
    expect(result.current).toEqual({ kind: 'up' });
    expect(onRecovered).toHaveBeenCalledTimes(1);
  });

  it('does nothing without an active city', async () => {
    renderHook(() => useCityRestart(null, { onRecovered: vi.fn() }));
    await flush(UP_POLL_MS * 2);
    expect(listCities).not.toHaveBeenCalled();
  });
});
