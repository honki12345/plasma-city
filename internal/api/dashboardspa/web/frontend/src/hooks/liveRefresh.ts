import { useCallback, useEffect, useRef } from 'react';
import type { GcEventEnvelope } from './useGcEvents';

// Glue for screens that go live on the city event stream through the existing
// useGcEventRefresh (no second transport): which events concern a screen, and
// how hard a screen may re-read when they arrive. Every useGcEventRefresh on a
// page shares one EventSource (hooks/cityEventHub), because the browser keeps at
// most six connections per host over HTTP/1.1 across all tabs. Screens that only
// follow bead changes still reuse the App-level run-summary subscription
// (useRefreshOnChange over its source) so they share its single re-read too.

/** Coalesce windows for useGcEventRefresh, by how expensive the re-read is. */
export const LIVE_COALESCE_MS = {
  /** One small list (mail). */
  quick: 2_000,
  /** A few reads (home instruments). */
  normal: 5_000,
  /** Whole-list re-reads (activity log, health, rule screens). */
  heavy: 10_000,
} as const;

/**
 * Safety-net poll while the stream is open: events carry the changes, so the
 * timer only has to catch what no event announces.
 */
export const LIVE_FALLBACK_POLL_MS = 60_000;

/** Mail moves as mail.* events, and as bead.* on message beads (bead-backed mail). */
export const MAIL_EVENT_PREFIXES: ReadonlyArray<string> = ['mail.', 'bead.'];

/** Event families that change what the health screen reports. */
export const HEALTH_EVENT_PREFIXES: ReadonlyArray<string> = [
  'controller.',
  'control.',
  'supervisor.',
  'city.',
  'pc.store.',
  'storage.',
  'beads.',
  'provider.',
  'emergency.',
  'events.rotated',
];

/**
 * supervisor.request is the supervisor's audit line for every API request it
 * serves — the dashboard's own re-reads emit it. Refreshing on it would make a
 * screen re-read forever.
 */
export function isSelfInducedEvent(event: GcEventEnvelope): boolean {
  return event.type === 'supervisor.request';
}

/** The bead snapshot a bead.* event carries (payload.bead), if any. */
export function eventBead(event: GcEventEnvelope): Record<string, unknown> | undefined {
  const payload = record(event.payload);
  const wrapped = record(payload?.bead) ?? record(event.bead);
  if (wrapped !== undefined) return wrapped;
  return typeof payload?.id === 'string' ? payload : undefined;
}

/** A mail.* event, or a bead.* event whose bead is a mail message. */
export function isMailEvent(event: GcEventEnvelope): boolean {
  if (event.type.startsWith('mail.')) return true;
  if (!event.type.startsWith('bead.')) return false;
  const bead = eventBead(event);
  const kind = bead?.issue_type ?? bead?.type;
  return kind === 'message';
}

export function isHealthEvent(event: GcEventEnvelope): boolean {
  if (isSelfInducedEvent(event)) return false;
  return HEALTH_EVENT_PREFIXES.some((prefix) => event.type.startsWith(prefix));
}

/**
 * Leading + trailing throttle: run `fn` now when the last run is at least
 * `minMs` old, otherwise once at the window edge. Pending runs are dropped on
 * unmount.
 */
export function useThrottledCallback(fn: () => void, minMs: number): () => void {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const lastRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = null;
    },
    [],
  );
  return useCallback(() => {
    const fire = () => {
      lastRef.current = Date.now();
      fnRef.current();
    };
    const elapsed = Date.now() - lastRef.current;
    if (elapsed >= minMs) {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      fire();
      return;
    }
    if (timerRef.current !== null) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      fire();
    }, minMs - elapsed);
  }, [minMs]);
}

/**
 * Re-read when `signal` changes after its first value (e.g. the shared
 * run-summary source, which the App-level bead subscription refreshes), at
 * most once per `minMs`.
 */
export function useRefreshOnChange(signal: unknown, onChange: () => void, minMs: number): void {
  const throttled = useThrottledCallback(onChange, minMs);
  const prevRef = useRef(signal);
  useEffect(() => {
    const prev = prevRef.current;
    if (Object.is(prev, signal)) return;
    prevRef.current = signal;
    // The first value is the screen's own mount read; only later changes are news.
    if (prev === undefined) return;
    throttled();
  }, [signal, throttled]);
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
