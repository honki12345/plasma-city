import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CityInfo } from 'gas-city-dashboard-shared/pc-supervisor';
import { setActiveCity } from '../api/cityBase';
import { NowProvider } from '../contexts/NowContext';
import { DOWN_POLL_MS } from '../hooks/useCityRestart';
import { FRAME } from '../lib/ko/frame';
import {
  CITY_RECOVERED_SHOW_MS,
  CITY_RESTART_SLOW_MS,
  CityRestartBanner,
  CityRestartNotice,
} from './CityRestartBanner';

const listCities = vi.fn();

// jsdom에는 모달 열기·닫기가 없다. 실제 배경 포커스 차단은 브라우저가 맡는다.
beforeAll(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = true;
        this.querySelector('section')?.focus();
      },
    },
    close: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = false;
      },
    },
  });
});
afterAll(() => {
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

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

  it('covers the screen with the phase and step, then shows the reconnect before reloading', async () => {
    vi.setSystemTime(1_000_000);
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

    expect(screen.getByTestId('city-restart-overlay')).toBeTruthy();
    const banner = screen.getByTestId('city-restart-banner');
    expect(banner.getAttribute('role')).toBe('status');
    expect(banner.getAttribute('data-kind')).toBe('restarting');
    expect(banner.textContent).toContain('4/5');
    expect(banner.textContent).toContain('세션 다시 붙이는 중');
    expect(banner.textContent).toContain(FRAME.cityRestartPhaseSub);
    expect(screen.getByTestId('city-restart-ring').getAttribute('data-fraction')).toBe('0.80');

    listCities.mockResolvedValue({ items: [city()], total: 1 });
    await flush(DOWN_POLL_MS);
    const done = screen.getByTestId('city-restart-banner');
    expect(done.getAttribute('data-kind')).toBe('recovered');
    expect(done.textContent).toContain('다시 연결됐어요 · 3초');
    expect(done.textContent).toContain(FRAME.cityRecoveredSub);
    expect(onRecovered).not.toHaveBeenCalled();

    await flush(CITY_RECOVERED_SHOW_MS);
    expect(screen.queryByTestId('city-restart-overlay')).toBeNull();
    expect(onRecovered).toHaveBeenCalledTimes(1);
  });

  it('shields shortcuts through recovery and keeps long errors scrollable', async () => {
    const error = 'store unavailable\n'.repeat(200).trim();
    listCities.mockResolvedValue({
      items: [city({ running: false, status: 'init_failed', error })],
      total: 1,
    });
    render(
      <NowProvider>
        <CityRestartBanner onRecovered={vi.fn()} />
      </NowProvider>,
    );
    const shortcut = vi.fn();
    window.addEventListener('keydown', shortcut, true);
    try {
      await flush();
      const dialog = screen.getByRole('dialog');
      expect(dialog.hasAttribute('open')).toBe(true);
      expect(fireEvent(dialog, new Event('cancel', { cancelable: true }))).toBe(false);
      const panel = screen.getByRole('alert');
      expect(panel.classList.contains('max-h-full')).toBe(true);
      expect(panel.classList.contains('overflow-y-auto')).toBe(true);
      expect(panel.querySelector('pre')?.textContent).toBe(error);
      for (const name of [FRAME.cityRestartCopyError, FRAME.cityRestartCopyLog]) {
        const button = screen.getByRole('button', { name });
        button.focus();
        expect(document.activeElement).toBe(button);
        expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true);
      }
      listCities.mockResolvedValue({ items: [city()], total: 1 });
      await flush(DOWN_POLL_MS);
      fireEvent.keyDown(window, { key: 'a' });
      fireEvent.keyDown(window, { key: 'Enter', metaKey: true });
      expect(shortcut).not.toHaveBeenCalled();
      await flush(CITY_RECOVERED_SHOW_MS);
      fireEvent.keyDown(window, { key: 'a' });
      expect(shortcut).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', shortcut, true);
    }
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
    expect(banner.getAttribute('data-kind')).toBe('failed');
    expect(banner.textContent).toContain(FRAME.cityInitFailedTitle);
    expect(banner.textContent).toContain('bead store: dolt not found');
    expect(banner.textContent).toContain(FRAME.cityInitFailedBody);
    expect(banner.textContent).not.toContain(FRAME.cityRestartPhaseSub);
    expect(banner.textContent).not.toContain('고장 아님');
    expect(screen.getByRole('button', { name: FRAME.cityRestartCopyError })).toBeTruthy();
    expect(screen.getByRole('button', { name: FRAME.cityRestartCopyLog })).toBeTruthy();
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

  it('shows how long it has been down while the supervisor is unreachable', () => {
    vi.setSystemTime(100_000 + 5_000);
    render(
      <NowProvider>
        <CityRestartNotice state={{ kind: 'unreachable', since: 100_000 }} />
      </NowProvider>,
    );
    const banner = screen.getByTestId('city-restart-banner');
    expect(banner.getAttribute('data-kind')).toBe('unreachable');
    expect(banner.textContent).toContain(FRAME.cityRestartUnreachable);
    expect(banner.textContent).toContain(FRAME.cityRestartUnreachableSub);
    expect(banner.textContent).toContain('0:05');
    expect(banner.textContent).not.toContain(FRAME.cityRestartSlowTitle);
  });

  it('shows the elapsed clock when the step is unknown', () => {
    vi.setSystemTime(100_000 + 80_000);
    render(
      <NowProvider>
        <CityRestartNotice
          state={{ kind: 'restarting', since: 100_000, phase: null, step: null }}
        />
      </NowProvider>,
    );
    const banner = screen.getByTestId('city-restart-banner');
    expect(banner.textContent).toContain(FRAME.cityRestartPhaseUnknown);
    expect(banner.textContent).toContain('1:20');
  });

  it('switches to the slow notice with the log path once it takes much longer than usual', async () => {
    vi.setSystemTime(100_000 + CITY_RESTART_SLOW_MS + 12_000);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(
      <NowProvider>
        <CityRestartNotice
          state={{ kind: 'restarting', since: 100_000, phase: 'starting_agents', step: 5 }}
        />
      </NowProvider>,
    );
    const banner = screen.getByTestId('city-restart-banner');
    expect(banner.getAttribute('data-kind')).toBe('slow');
    expect(banner.textContent).toContain(FRAME.cityRestartSlowTitle);
    expect(banner.textContent).toContain('6:12');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: FRAME.cityRestartCopyLog }));
    });
    expect(writeText).toHaveBeenCalledWith(FRAME.cityRestartLogPath);
    expect(screen.getByRole('button', { name: FRAME.cityRestartCopied })).toBeTruthy();
  });
});
