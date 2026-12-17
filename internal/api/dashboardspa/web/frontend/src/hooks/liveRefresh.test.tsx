import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attentionDomainsForEvent } from '../attention/liveContributors';
import { activityEventMatches } from '../routes/Activity';
import {
  eventBead,
  isHealthEvent,
  isMailEvent,
  useRefreshOnChange,
  useThrottledCallback,
} from './liveRefresh';

describe('live event sorting', () => {
  it('reads the bead snapshot a bead event carries', () => {
    expect(eventBead({ type: 'bead.updated', payload: { bead: { id: 'a' } } })?.id).toBe('a');
    expect(eventBead({ type: 'bead.updated', payload: { id: 'raw' } })?.id).toBe('raw');
    expect(eventBead({ type: 'bead.deleted', payload: {} })).toBeUndefined();
  });

  it('counts mail.* and message beads as mail, other beads not', () => {
    expect(isMailEvent({ type: 'mail.sent' })).toBe(true);
    expect(isMailEvent({ type: 'mail.archived' })).toBe(true);
    expect(
      isMailEvent({ type: 'bead.created', payload: { bead: { id: 'm', issue_type: 'message' } } }),
    ).toBe(true);
    expect(
      isMailEvent({ type: 'bead.updated', payload: { bead: { id: 't', issue_type: 'task' } } }),
    ).toBe(false);
    expect(isMailEvent({ type: 'session.woke' })).toBe(false);
  });

  it('never refreshes health on the supervisor request audit line', () => {
    expect(isHealthEvent({ type: 'controller.started' })).toBe(true);
    expect(isHealthEvent({ type: 'pc.store.disk_warn' })).toBe(true);
    expect(isHealthEvent({ type: 'supervisor.request' })).toBe(false);
    expect(isHealthEvent({ type: 'bead.updated' })).toBe(false);
  });

  it('sorts events into the header badge domains they make stale', () => {
    expect(attentionDomainsForEvent({ type: 'mail.marked_read' })).toEqual(['mail']);
    expect(
      attentionDomainsForEvent({
        type: 'bead.created',
        payload: { bead: { id: 'm', issue_type: 'message' } },
      }),
    ).toEqual(['mail']);
    expect(
      attentionDomainsForEvent({ type: 'bead.updated', payload: { bead: { id: 't' } } }),
    ).toEqual(['beads']);
    expect(attentionDomainsForEvent({ type: 'session.woke' })).toEqual(['agents']);
    expect(attentionDomainsForEvent({ type: 'session.crashed' })).toEqual(['agents', 'activity']);
    expect(attentionDomainsForEvent({ type: 'pc.store.maintenance.failed' })).toEqual([
      'activity',
      'health',
    ]);
    expect(attentionDomainsForEvent({ type: 'supervisor.request' })).toEqual([]);
  });

  it('matches the activity log filters, skipping the request audit unless asked for', () => {
    const all = { type: null, actor: null, signal: 'all' as const };
    expect(activityEventMatches({ type: 'bead.updated', actor: 'a' }, all)).toBe(true);
    expect(activityEventMatches({ type: 'supervisor.request' }, all)).toBe(false);
    expect(
      activityEventMatches({ type: 'supervisor.request' }, { ...all, type: 'supervisor.request' }),
    ).toBe(true);
    expect(
      activityEventMatches({ type: 'session.crashedX' }, { ...all, type: 'session.crashed' }),
    ).toBe(false);
    expect(activityEventMatches({ type: 'bead.updated', actor: 'b' }, { ...all, actor: 'a' })).toBe(
      false,
    );
    expect(activityEventMatches({ type: 'session.crashed' }, { ...all, signal: 'attention' })).toBe(
      true,
    );
    expect(activityEventMatches({ type: 'bead.updated' }, { ...all, signal: 'attention' })).toBe(
      false,
    );
  });
});

describe('useThrottledCallback / useRefreshOnChange', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runs at once, then once at the window edge for a burst', () => {
    const fn = vi.fn();
    const { result } = renderHook(() => useThrottledCallback(fn, 1_000));
    act(() => result.current());
    expect(fn).toHaveBeenCalledTimes(1);
    act(() => {
      result.current();
      result.current();
      result.current();
    });
    expect(fn).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('drops a pending run on unmount', () => {
    const fn = vi.fn();
    const { result, unmount } = renderHook(() => useThrottledCallback(fn, 1_000));
    act(() => result.current());
    act(() => result.current());
    unmount();
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('re-reads on later changes of the followed value, not its first one', () => {
    const fn = vi.fn();
    const { rerender } = renderHook(({ v }: { v: unknown }) => useRefreshOnChange(v, fn, 0), {
      initialProps: { v: undefined as unknown },
    });
    rerender({ v: { gen: 1 } });
    expect(fn).not.toHaveBeenCalled();
    rerender({ v: { gen: 2 } });
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
