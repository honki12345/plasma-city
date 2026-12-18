import { reportClientError } from '../lib/clientErrorReporting';
import { supervisorApi } from '../supervisor/client';
import { cityEventChannels } from './cityEventRegistry';
import type { GcEventConnState, GcEventEnvelope } from './useGcEvents';

// One city event stream per page, shared by every subscriber.
//
// The dashboard talks to the supervisor over plain HTTP/1.1 on 127.0.0.1, where
// Chrome keeps at most six connections per host — across ALL tabs. Each
// EventSource pins one of them for as long as it is open. When every screen
// (header attention badge, App-level run summary, the route itself) opened its
// own stream, one page load held two or three; three dashboard tabs used all six
// and every further request on the origin — lazy route chunks, /health, mail
// reads — queued forever with no error (2026-12-18: the mail tab showed only the
// top menu).
//
// So:
//  1. One EventSource per city per page. Subscribers are reference-counted and
//     the stream closes as soon as the last one leaves.
//  2. A hidden tab does not hold a connection. After the tab has been hidden for
//     HIDDEN_CLOSE_DELAY_MS the stream closes; a tab that starts hidden (opened
//     in the background) does not open one at all. When the tab becomes visible
//     again the stream reopens from the last event it saw (after_seq), so the
//     subscribers get the events they missed; after a long absence the replay
//     would be unbounded, so the stream starts at the head instead and every
//     subscriber is told to resync (re-read once).
//
// Screens keep their own fallback polls (LIVE_FALLBACK_POLL_MS); the visible
// polls already skip hidden tabs, so a paused stream costs nothing.

export interface CityEventSubscriber {
  /** A well-formed event envelope from the city stream. */
  onEvent(event: GcEventEnvelope): void;
  /** The shared stream's connection state changed (also called once on subscribe). */
  onState(state: GcEventConnState): void;
  /** Events may have been missed (resumed without replay): re-read once. */
  onResync?(): void;
}

/** How long a tab may stay hidden before its stream is closed. */
export const HIDDEN_CLOSE_DELAY_MS = 10_000;
/** Longest hidden spell whose missed events are replayed on return. */
export const RESUME_REPLAY_MAX_MS = 10 * 60_000;
export const CONNECTING_GRACE_MS = 2_000;
const INITIAL_RETRY_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 30_000;

interface Channel {
  readonly cityName: string;
  dispose(): void;
  readonly subscribers: Set<CityEventSubscriber>;
  source: EventSource | null;
  state: GcEventConnState;
  retryTimer: ReturnType<typeof setTimeout> | null;
  retryDelayMs: number;
  graceTimer: ReturnType<typeof setTimeout> | null;
  hideTimer: ReturnType<typeof setTimeout> | null;
  /** When the stream was closed for a hidden tab; null while not paused. */
  pausedAt: number | null;
  /** id of the last event received; the resume point for reconnects. */
  lastEventId: string | null;
  malformedReported: boolean;
  onVisibilityChange: (() => void) | null;
}

const channels = cityEventChannels as Map<string, Channel>;

/**
 * Subscribe to the city event stream. Opens the page's single EventSource for
 * the city on the first subscriber and closes it when the last one leaves.
 * Returns the unsubscribe function.
 */
export function subscribeCityEvents(
  cityName: string,
  subscriber: CityEventSubscriber,
): () => void {
  let channel = channels.get(cityName);
  if (channel === undefined) {
    channel = createChannel(cityName);
    channels.set(cityName, channel);
  }
  const ch = channel;
  ch.subscribers.add(subscriber);
  if (ch.subscribers.size === 1) start(ch);
  subscriber.onState(ch.state);

  let subscribed = true;
  return () => {
    if (!subscribed) return;
    subscribed = false;
    ch.subscribers.delete(subscriber);
    if (ch.subscribers.size === 0) stop(ch);
  };
}

export { resetCityEventHubForTests } from './cityEventRegistry';

/** Number of live EventSources the hub holds (for tests and diagnostics). */
export function openCityEventStreamCount(): number {
  let count = 0;
  for (const channel of channels.values()) if (channel.source !== null) count += 1;
  return count;
}

function createChannel(cityName: string): Channel {
  const ch: Channel = {
    cityName,
    dispose: () => {
      ch.subscribers.clear();
      stop(ch);
    },
    subscribers: new Set(),
    source: null,
    state: 'connecting',
    retryTimer: null,
    retryDelayMs: INITIAL_RETRY_DELAY_MS,
    graceTimer: null,
    hideTimer: null,
    pausedAt: null,
    lastEventId: null,
    malformedReported: false,
    onVisibilityChange: null,
  };
  return ch;
}

function start(ch: Channel): void {
  if (typeof document !== 'undefined') {
    ch.onVisibilityChange = () => handleVisibility(ch);
    document.addEventListener('visibilitychange', ch.onVisibilityChange);
  }
  if (isHidden()) {
    // Opened in a background tab: wait until someone looks at it.
    ch.pausedAt = Date.now();
    setState(ch, 'closed');
    return;
  }
  connect(ch);
}

function stop(ch: Channel): void {
  if (ch.onVisibilityChange !== null && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', ch.onVisibilityChange);
  }
  ch.onVisibilityChange = null;
  closeSource(ch);
  clearTimer(ch, 'retryTimer');
  clearTimer(ch, 'hideTimer');
  ch.retryDelayMs = INITIAL_RETRY_DELAY_MS;
  ch.pausedAt = null;
  ch.lastEventId = null;
  ch.malformedReported = false;
  ch.state = 'connecting';
  if (channels.get(ch.cityName) === ch) channels.delete(ch.cityName);
}

function handleVisibility(ch: Channel): void {
  if (ch.subscribers.size === 0) return;
  if (isHidden()) {
    if (ch.hideTimer !== null || ch.pausedAt !== null) return;
    ch.hideTimer = setTimeout(() => {
      ch.hideTimer = null;
      if (ch.subscribers.size === 0 || !isHidden()) return;
      closeSource(ch);
      clearTimer(ch, 'retryTimer');
      ch.pausedAt = Date.now();
      setState(ch, 'closed');
    }, HIDDEN_CLOSE_DELAY_MS);
    return;
  }
  clearTimer(ch, 'hideTimer');
  if (ch.pausedAt === null) return;
  const hiddenForMs = Date.now() - ch.pausedAt;
  ch.pausedAt = null;
  let resync = false;
  if (hiddenForMs > RESUME_REPLAY_MAX_MS) {
    ch.lastEventId = null;
    resync = true;
  }
  ch.retryDelayMs = INITIAL_RETRY_DELAY_MS;
  connect(ch);
  if (resync) {
    for (const subscriber of [...ch.subscribers]) subscriber.onResync?.();
  }
}

function connect(ch: Channel): void {
  const EventSourceCtor = globalThis.EventSource;
  if (typeof EventSourceCtor !== 'function') {
    setState(ch, 'closed');
    return;
  }
  // Resume after the last event seen, so a reconnect or a return from a hidden
  // spell does not drop what happened in between. First open starts at the head.
  const source = new EventSourceCtor(
    supervisorApi().cityEventStreamUrl(ch.cityName, ch.lastEventId ?? undefined),
  );
  ch.source = source;
  setState(ch, 'connecting');
  ch.graceTimer = setTimeout(() => {
    ch.graceTimer = null;
    if (ch.source !== source || source.readyState === EventSourceCtor.CLOSED) return;
    setState(ch, 'open');
  }, CONNECTING_GRACE_MS);
  source.onopen = () => {
    if (ch.source !== source) return;
    clearTimer(ch, 'graceTimer');
    ch.retryDelayMs = INITIAL_RETRY_DELAY_MS;
    setState(ch, 'open');
  };
  // pc supervisor sends events with `event: event` (the event NAME is literally
  // "event"), not the default "message". EventSource routes named events to
  // addEventListener('<name>', ...) — only unnamed events reach .onmessage.
  // Both point at the same dispatch.
  const handleData = (msg: MessageEvent<string>) => {
    if (ch.source !== source) return;
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(msg.data);
    } catch {
      setState(ch, 'degraded');
      reportMalformedOnce(ch, 'invalid JSON');
      return;
    }
    if (!isRecord(parsed) || typeof parsed.type !== 'string') {
      setState(ch, 'degraded');
      reportMalformedOnce(ch, 'missing string event type');
      return;
    }
    if (typeof msg.lastEventId === 'string' && msg.lastEventId !== '') {
      ch.lastEventId = msg.lastEventId;
    }
    setState(ch, 'open');
    const event = parsed as GcEventEnvelope;
    for (const subscriber of [...ch.subscribers]) subscriber.onEvent(event);
  };
  source.onmessage = handleData;
  source.addEventListener('event', handleData as EventListener);
  source.onerror = () => {
    if (ch.source !== source) return;
    closeSource(ch);
    setState(ch, 'closed');
    // Exponential backoff capped at 30s.
    const delay = ch.retryDelayMs;
    ch.retryTimer = setTimeout(() => {
      ch.retryTimer = null;
      ch.retryDelayMs = Math.min(ch.retryDelayMs * 2, MAX_RETRY_DELAY_MS);
      if (ch.subscribers.size === 0 || ch.pausedAt !== null) return;
      connect(ch);
    }, delay);
  };
}

function closeSource(ch: Channel): void {
  clearTimer(ch, 'graceTimer');
  const source = ch.source;
  ch.source = null;
  source?.close();
}

function setState(ch: Channel, state: GcEventConnState): void {
  if (ch.state === state) return;
  ch.state = state;
  for (const subscriber of [...ch.subscribers]) subscriber.onState(state);
}

function clearTimer(ch: Channel, key: 'retryTimer' | 'graceTimer' | 'hideTimer'): void {
  const timer = ch[key];
  if (timer === null) return;
  clearTimeout(timer);
  ch[key] = null;
}

function reportMalformedOnce(ch: Channel, reason: string): void {
  if (ch.malformedReported) return;
  ch.malformedReported = true;
  void reportClientError({
    component: 'pc-events',
    operation: 'parse event',
    message: `Malformed pc event payload: ${reason}.`,
  });
}

function isHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden === true;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
