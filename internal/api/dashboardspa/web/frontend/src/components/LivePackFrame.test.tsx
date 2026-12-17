import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PACK_TAB } from '../lib/ko/packTab';
import { LivePackFrame } from './LivePackFrame';

// The pack frame re-reads its document when the shared run-summary source
// changes (beads moved). It swaps only after the new read has loaded, and
// waits while the pointer is over the frame.

const runSummary = vi.hoisted(() => ({ current: { source: {}, sseState: 'open' } as unknown }));
vi.mock('../runs/runSummarySubscription', () => ({
  useOptionalRunSummary: () => runSummary.current,
}));

function frame(rerenderKey = 'tab') {
  return (
    <LivePackFrame
      frameKey={rerenderKey}
      src="/v0/city/c/pack-tabs/tab/document"
      title="규칙"
      sandbox="allow-scripts"
      className="h-96"
    />
  );
}

function frames(): HTMLIFrameElement[] {
  return [...document.querySelectorAll('iframe')];
}

function beadsMoved() {
  runSummary.current = { source: {}, sseState: 'open' };
}

beforeEach(() => {
  runSummary.current = { source: {}, sseState: 'open' };
});
afterEach(() => cleanup());

describe('LivePackFrame', () => {
  it('loads the new read hidden and swaps only once it has loaded', () => {
    const { rerender } = render(frame());
    const first = frames()[0]!;
    expect(first.getAttribute('sandbox')).toBe('allow-scripts');

    beadsMoved();
    rerender(frame());
    expect(frames()).toHaveLength(2);
    const next = frames()[1]!;
    expect(next.className).toContain('invisible');
    expect(next.getAttribute('aria-hidden')).toBe('true');
    // The shown document stays until the new one is ready.
    expect(first.isConnected).toBe(true);

    act(() => {
      fireEvent.load(next);
    });
    expect(frames()).toEqual([next]);
    expect(next.className).not.toContain('invisible');
    expect(next.hasAttribute('aria-hidden')).toBe(false);
  });

  it('waits while the pointer is over the frame and offers the new read instead', () => {
    const { container, rerender } = render(frame());
    const box = container.querySelector('[data-live-pack-frame]')!;
    fireEvent.mouseEnter(box);

    beadsMoved();
    rerender(frame());
    expect(frames()).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: PACK_TAB.liveWaiting }));
    expect(frames()).toHaveLength(2);
    expect(screen.queryByRole('button', { name: PACK_TAB.liveWaiting })).toBeNull();
  });

  it('reads at most once per window', () => {
    vi.useFakeTimers();
    try {
      const { rerender } = render(frame());
      beadsMoved();
      rerender(frame());
      act(() => {
        fireEvent.load(frames()[1]!);
      });
      beadsMoved();
      rerender(frame());
      expect(frames()).toHaveLength(1);
      act(() => {
        vi.advanceTimersByTime(30_000);
      });
      expect(frames()).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
