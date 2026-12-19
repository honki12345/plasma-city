import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CityInfo } from 'gas-city-dashboard-shared/pc-supervisor';
import { setActiveCity } from '../api/cityBase';
import { NowProvider } from '../contexts/NowContext';
import { DOWN_POLL_MS } from '../hooks/useCityRestart';
import { FRAME } from '../lib/ko/frame';
import { CITY_RESTART_SLOW_MS, CityRestartBanner, CityRestartNotice } from './CityRestartBanner';

const listCities = vi.fn();

vi.mock('../supervisor/client', () => ({
  supervisorApi: () => ({ listCities }),
}));

function city(over: Partial<CityInfo> = {}): CityInfo {
  return { name: 'calabii', path: '/srv/calabii', running: true, ...over };
}

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('CityRestartBanner', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    listCities.mockReset();
    setActiveCity('calabii');
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('renders nothing while the city is running', async () => {
    listCities.mockResolvedValue({ items: [city()], total: 1 });
    render(
      <NowProvider>
        <CityRestartBanner onRecovered={vi.fn()} />
      </NowProvider>,
    );
    await flush();
    expect(screen.queryByTestId('city-restart-banner')).toBeNull();
  });

  it('explains the restart with the phase and step, then reconnects by itself', async () => {
    listCities.mockResolvedValue({
      items: [city({ running: false, status: 'adopting_sessions' })],
      total: 1,
    });
    const onRecovered = vi.fn();
    render(
      <NowProvider>
        <CityRestartBanner onRecovered={onRecovered} />
      </NowProvider>,
    );
    await flush();

    const banner = screen.getByTestId('city-restart-banner');
    expect(banner.getAttribute('role')).toBe('status');
    expect(banner.textContent).toContain(FRAME.cityRestartTitle);
    expect(banner.textContent).toContain('도시가 다시 뜨는 중 · 보통 3분');
    expect(banner.textContent).toContain('세션 다시 붙이는 중(4/5단계)');

    listCities.mockResolvedValue({ items: [city()], total: 1 });
    await flush(DOWN_POLL_MS);
    expect(screen.queryByTestId('city-restart-banner')).toBeNull();
    expect(onRecovered).toHaveBeenCalledTimes(1);
  });

  it('shows a city that failed to start as a real failure with the error, not as a restart', async () => {
    listCities.mockResolvedValue({
      items: [city({ running: false, status: 'init_failed', error: 'bead store: dolt not found' })],
      total: 1,
    });
    render(
      <NowProvider>
        <CityRestartBanner onRecovered={vi.fn()} />
      </NowProvider>,
    );
    await flush();

    const banner = screen.getByTestId('city-restart-banner');
    expect(banner.getAttribute('role')).toBe('alert');
    expect(banner.textContent).toContain('도시를 띄우지 못함: bead store: dolt not found');
    expect(banner.textContent).toContain(FRAME.cityInitFailedBody);
    expect(banner.textContent).not.toContain(FRAME.cityRestartTitle);
    expect(banner.textContent).not.toContain('고장이 아닙니다');
  });
});

describe('CityRestartNotice', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('shows how long it has been down', () => {
    vi.setSystemTime(100_000 + 80_000);
    render(
      <NowProvider>
        <CityRestartNotice state={{ kind: 'unreachable', since: 100_000 }} />
      </NowProvider>,
    );
    const banner = screen.getByTestId('city-restart-banner');
    expect(banner.textContent).toContain(FRAME.cityRestartUnreachable);
    expect(banner.textContent).toContain('1분 20초 지남');
    expect(banner.textContent).not.toContain(FRAME.cityRestartSlow);
  });

  it('points at the supervisor log once it takes much longer than usual', () => {
    vi.setSystemTime(100_000 + CITY_RESTART_SLOW_MS);
    render(
      <NowProvider>
        <CityRestartNotice
          state={{ kind: 'restarting', since: 100_000, phase: 'starting_agents', step: 5 }}
        />
      </NowProvider>,
    );
    expect(screen.getByTestId('city-restart-banner').textContent).toContain(FRAME.cityRestartSlow);
  });
});
