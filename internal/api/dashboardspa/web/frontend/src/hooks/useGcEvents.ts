import { useEffect, useRef, useState } from 'react';
import { getActiveCity } from '../api/cityBase';
import { subscribeCityEvents } from './cityEventHub';

// plasmacity-dashboard-iew: EventSource against the supervisor's `/v0/...` event
// stream on the current origin. The pc supervisor serves the SPA and the typed
// API same-origin, so the EventSource URL resolves against `location.origin`
// with no transport proxy. The dashboard no longer owns or parses city event
// DTOs.

export type GcEventConnState = 'connecting' | 'open' | 'degraded' | 'closed';
export type GcEventEnvelope = {
  type: string;
  run_id?: string;
  root_bead_id?: string;
  run?: Record<string, unknown>;
  payload?: Record<string, unknown>;
  bead?: Record<string, unknown>;
  root?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  [key: string]: unknown;
};

export interface GcEventRefreshOptions {
  matches?: (event: GcEventEnvelope) => boolean;
  /**
   * Trailing-throttle window for event-driven refreshes. A burst of matching
   * events yields at most one onMatch per window (leading + trailing). Defaults
   * to {@link DEFAULT_COALESCE_MS}; widen it for consumers whose refresh is an
   * expensive full refetch (e.g. the beads board's ~1.3MB list) so normal city
   * churn and supervisor latency spikes don't trigger a refetch per event.
   */
  coalesceMs?: number;
  /**
   * The shared stream came back after a long hidden spell without replaying
   * what it missed. Defaults to firing onMatch once (through the throttle);
   * callers whose onMatch only acts on what `matches` marked set this to
   * re-read everything instead.
   */
  onResync?: () => void;
}

const DEFAULT_COALESCE_MS = 2_500;

/**
 * Subscribe to pc events. When an event whose type starts with any of
 * `prefixes` arrives, `onMatch` is invoked. Designed for "refresh this
 * panel when its underlying data changed" — pass refresh().
 *
 * Every caller on the page shares one EventSource per city (cityEventHub): the
 * browser keeps at most six HTTP/1.1 connections per host across all tabs, so a
 * stream per hook starved the page's other requests. The hub also closes the
 * stream while the tab is hidden and reopens it when the tab is shown.
 */
export function useGcEventRefresh(
  prefixes: ReadonlyArray<string>,
  onMatch: () => void,
  options: GcEventRefreshOptions = {},
): GcEventConnState {
  const [state, setState] = useState<GcEventConnState>('connecting');
  const onMatchRef = useRef(onMatch);
  onMatchRef.current = onMatch;
  const matchesRef = useRef(options.matches);
  matchesRef.current = options.matches;
  const onResyncRef = useRef(options.onResync);
  onResyncRef.current = options.onResync;
  const coalesceMsRef = useRef(options.coalesceMs);
  coalesceMsRef.current = options.coalesceMs;
  // Stable hash of prefixes for the effect dep array.
  const prefixKey = prefixes.join(',');

  // plasmacity-dashboard-0sh (ported from upstream cd-tle7m): coalesce
  // event-driven refetches. A busy city emits many bead.*/session.*
  // events per second; firing onMatch per-event made consumers (e.g. the
  // Kanban) refetch /beads ungated (~1/sec), which both hammered the
  // supervisor's city-store read AND amplified its partial-read flicker
  // (td- beads vanish/reappear). Throttle to at most one onMatch per
  // coalesce window (leading + trailing): a burst yields one refetch now
  // and one after it settles, never a per-event storm. Consumers with an
  // expensive refresh widen the window via options.coalesceMs.
  const lastFireRef = useRef(0);
  const coalesceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (prefixes.length === 0) {
      setState('closed');
      return;
    }
    const cityName = getActiveCity();
    if (cityName === null) {
      setState('closed');
      return;
    }

    let cancelled = false;
    let deferred = false;
    const fireMatch = () => {
      if (document.hidden) {
        deferred = true;
        return;
      }
      deferred = false;
      lastFireRef.current = Date.now();
      onMatchRef.current();
    };
    // Leading + trailing throttle: fire immediately when outside the
    // window, otherwise schedule a single trailing fire at the window
    // edge. Coalesces a burst of matching events into <=1 onMatch per
    // coalesce window.
    const scheduleMatch = () => {
      const coalesceMs = coalesceMsRef.current ?? DEFAULT_COALESCE_MS;
      const elapsed = Date.now() - lastFireRef.current;
      if (elapsed >= coalesceMs) {
        if (coalesceTimerRef.current) {
          clearTimeout(coalesceTimerRef.current);
          coalesceTimerRef.current = null;
        }
        fireMatch();
      } else if (coalesceTimerRef.current === null) {
        coalesceTimerRef.current = setTimeout(() => {
          coalesceTimerRef.current = null;
          if (!cancelled) fireMatch();
        }, coalesceMs - elapsed);
      }
    };

    const resume = () => {
      if (!document.hidden && deferred) scheduleMatch();
    };
    const unsubscribe = subscribeCityEvents(cityName, {
      onState: (next) => {
        if (!cancelled) setState(next);
      },
      onEvent: (event) => {
        if (cancelled) return;
        for (const prefix of prefixes) {
          if (event.type.startsWith(prefix)) {
            if (matchesRef.current?.(event) ?? true) scheduleMatch();
            break;
          }
        }
      },
      onResync: () => {
        if (cancelled) return;
        deferred = false;
        const onResync = onResyncRef.current;
        if (onResync !== undefined) onResync();
        else scheduleMatch();
      },
    });

    document.addEventListener('visibilitychange', resume);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', resume);
      unsubscribe();
      if (coalesceTimerRef.current) {
        clearTimeout(coalesceTimerRef.current);
        coalesceTimerRef.current = null;
      }
    };
    // We re-bind only when the prefix set changes — onMatch is captured in a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefixKey]);

  return state;
}
