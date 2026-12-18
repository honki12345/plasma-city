import { act, cleanup, renderHook } from '@testing-library/react';
import { PC_EVENT_PREFIX } from 'gas-city-dashboard-shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeEventSource, fakeEventSources } from '../test/fakeEventSource';
import {
  HIDDEN_CLOSE_DELAY_MS,
  openCityEventStreamCount,
  RESUME_REPLAY_MAX_MS,
} from './cityEventHub';
import { useGcEventRefresh } from './useGcEvents';

vi.mock('../lib/clientErrorReporting', () => ({
  reportClientError: vi.fn(() => Promise.resolve({ status: 'reported' })),
}));

// The browser keeps at most six HTTP/1.1 connections per host across all tabs,
// and every EventSource pins one. These tests pin the page-wide sharing of the
// city event stream and the hidden-tab release that keep the dashboard under it.

let hidden = false;

function setHidden(next: boolean): void {
  hidden = next;
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

function liveSources(): FakeEventSource[] {
  return fakeEventSources.filter((source) => source.readyState !== FakeEventSource.CLOSED);
}

describe('city event hub', () => {
  beforeEach(() => {
    fakeEventSources.length = 0;
    hidden = false;
    vi.stubGlobal('EventSource', FakeEventSource);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    // Drop the own-property override; jsdom's prototype getter takes over again.
    delete (document as { hidden?: boolean }).hidden;
  });

  it('opens one stream for every subscriber on the page and hands each its own events', () => {
    const onBead = vi.fn();
    const onMail = vi.fn();
    const onSession = vi.fn();
    renderHook(() => useGcEventRefresh([PC_EVENT_PREFIX.bead], onBead));
    renderHook(() => useGcEventRefresh(['mail.'], onMail));
    const { result } = renderHook(() => useGcEventRefresh([PC_EVENT_PREFIX.session], onSession));

    expect(fakeEventSources).toHaveLength(1);
    expect(openCityEventStreamCount()).toBe(1);

    act(() => fakeEventSources[0]?.open());
    expect(result.current).toBe('open');

    act(() => fakeEventSources[0]?.emit({ type: 'mail.sent' }));
    expect(onMail).toHaveBeenCalledTimes(1);
    expect(onBead).not.toHaveBeenCalled();
    expect(onSession).not.toHaveBeenCalled();

    act(() => fakeEventSources[0]?.emit({ type: 'bead.updated' }));
    expect(onBead).toHaveBeenCalledTimes(1);
    expect(onMail).toHaveBeenCalledTimes(1);
  });

  it('a late subscriber joins the open stream and sees its state at once', () => {
    renderHook(() => useGcEventRefresh([PC_EVENT_PREFIX.bead], vi.fn()));
    act(() => fakeEventSources[0]?.open());

    const { result } = renderHook(() => useGcEventRefresh(['mail.'], vi.fn()));
    expect(fakeEventSources).toHaveLength(1);
    expect(result.current).toBe('open');
  });

  it('keeps the stream while anyone listens and closes it when the last subscriber leaves', () => {
    const first = renderHook(() => useGcEventRefresh([PC_EVENT_PREFIX.bead], vi.fn()));
    const second = renderHook(() => useGcEventRefresh(['mail.'], vi.fn()));
    const source = fakeEventSources[0];

    first.unmount();
    expect(source?.readyState).not.toBe(FakeEventSource.CLOSED);
    expect(openCityEventStreamCount()).toBe(1);

    second.unmount();
    expect(source?.readyState).toBe(FakeEventSource.CLOSED);
    expect(openCityEventStreamCount()).toBe(0);

    // A new screen opens a fresh stream.
    renderHook(() => useGcEventRefresh([PC_EVENT_PREFIX.bead], vi.fn()));
    expect(fakeEventSources).toHaveLength(2);
    expect(liveSources()).toHaveLength(1);
  });

  it('a route swap under a page-level subscriber reuses the same stream', () => {
    // App-level subscribers (header badge, run summary) stay mounted while the
    // routed screen changes, so swapping screens never reopens the stream.
    renderHook(() => useGcEventRefresh([PC_EVENT_PREFIX.bead], vi.fn()));
    const route = renderHook(({ prefix }: { prefix: string }) => useGcEventRefresh([prefix], vi.fn()), {
      initialProps: { prefix: 'mail.' },
    });
    route.rerender({ prefix: 'session.' });
    route.unmount();
    renderHook(() => useGcEventRefresh(['controller.'], vi.fn()));

    expect(fakeEventSources).toHaveLength(1);
    expect(liveSources()).toHaveLength(1);
  });

  it('releases the connection while the tab is hidden and resumes after the last event', () => {
    vi.useFakeTimers();
    const onMatch = vi.fn();
    const { result } = renderHook(() => useGcEventRefresh([PC_EVENT_PREFIX.bead], onMatch));
    act(() => fakeEventSources[0]?.open());
    act(() => fakeEventSources[0]?.emit({ type: 'bead.updated' }, '41'));
    expect(onMatch).toHaveBeenCalledTimes(1);

    setHidden(true);
    act(() => {
      vi.advanceTimersByTime(HIDDEN_CLOSE_DELAY_MS - 1);
    });
    expect(liveSources()).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(liveSources()).toHaveLength(0);
    expect(openCityEventStreamCount()).toBe(0);
    expect(result.current).toBe('closed');

    setHidden(false);
    expect(fakeEventSources).toHaveLength(2);
    expect(String(fakeEventSources[1]?.url)).toBe(
      `${window.location.origin}/v0/city/test-city/events/stream?after_seq=41`,
    );
    act(() => fakeEventSources[1]?.open());
    expect(result.current).toBe('open');
  });

  it('a short trip to another tab keeps the stream', () => {
    vi.useFakeTimers();
    renderHook(() => useGcEventRefresh([PC_EVENT_PREFIX.bead], vi.fn()));
    act(() => fakeEventSources[0]?.open());

    setHidden(true);
    act(() => {
      vi.advanceTimersByTime(HIDDEN_CLOSE_DELAY_MS / 2);
    });
    setHidden(false);
    act(() => {
      vi.advanceTimersByTime(HIDDEN_CLOSE_DELAY_MS * 2);
    });

    expect(fakeEventSources).toHaveLength(1);
    expect(liveSources()).toHaveLength(1);
  });

  it('a tab opened in the background waits until it is shown', () => {
    hidden = true;
    const { result } = renderHook(() => useGcEventRefresh([PC_EVENT_PREFIX.bead], vi.fn()));
    expect(fakeEventSources).toHaveLength(0);
    expect(result.current).toBe('closed');

    setHidden(false);
    expect(fakeEventSources).toHaveLength(1);
    expect(String(fakeEventSources[0]?.url)).toBe(
      `${window.location.origin}/v0/city/test-city/events/stream`,
    );
  });

  it('after a long absence starts at the head and asks every subscriber to re-read', () => {
    vi.useFakeTimers();
    const onMatch = vi.fn();
    const onResync = vi.fn();
    renderHook(() => useGcEventRefresh([PC_EVENT_PREFIX.bead], onMatch));
    renderHook(() => useGcEventRefresh(['mail.'], vi.fn(), { onResync }));
    act(() => fakeEventSources[0]?.open());
    act(() => fakeEventSources[0]?.emit({ type: 'bead.updated' }, '7'));
    expect(onMatch).toHaveBeenCalledTimes(1);

    setHidden(true);
    act(() => {
      vi.advanceTimersByTime(HIDDEN_CLOSE_DELAY_MS + RESUME_REPLAY_MAX_MS + 1);
    });
    setHidden(false);

    expect(String(fakeEventSources[1]?.url)).toBe(
      `${window.location.origin}/v0/city/test-city/events/stream`,
    );
    // Default resync: one onMatch through the throttle.
    expect(onMatch).toHaveBeenCalledTimes(2);
    expect(onResync).toHaveBeenCalledTimes(1);
  });

  it('a dropped stream reconnects after the last event it saw', () => {
    vi.useFakeTimers();
    renderHook(() => useGcEventRefresh([PC_EVENT_PREFIX.bead], vi.fn()));
    act(() => fakeEventSources[0]?.open());
    act(() => fakeEventSources[0]?.emit({ type: 'bead.updated' }, '12'));

    act(() => fakeEventSources[0]?.error());
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(fakeEventSources).toHaveLength(2);
    expect(String(fakeEventSources[1]?.url)).toBe(
      `${window.location.origin}/v0/city/test-city/events/stream?after_seq=12`,
    );
  });

  it('does not reconnect a stream nobody listens to any more', () => {
    vi.useFakeTimers();
    const { unmount } = renderHook(() => useGcEventRefresh([PC_EVENT_PREFIX.bead], vi.fn()));
    act(() => fakeEventSources[0]?.error());
    unmount();
    setHidden(true);
    setHidden(false);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(fakeEventSources).toHaveLength(1);
    expect(openCityEventStreamCount()).toBe(0);
  });
});
