// A stand-in for the browser EventSource so live-refresh tests can open the
// city event stream and push supervisor events (`event: event` frames) by hand.
// Install with vi.stubGlobal('EventSource', FakeEventSource) and reset
// `fakeEventSources` between tests.

export const fakeEventSources: FakeEventSource[] = [];

export class FakeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;

  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  readyState = FakeEventSource.CONNECTING;
  private readonly listeners = new Map<string, Set<EventListener>>();

  constructor(readonly url: string | URL) {
    fakeEventSources.push(this);
  }

  addEventListener(type: string, listener: EventListener): void {
    const listeners = this.listeners.get(type) ?? new Set<EventListener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  close(): void {
    this.readyState = FakeEventSource.CLOSED;
  }

  open(): void {
    this.readyState = FakeEventSource.OPEN;
    this.onopen?.(new Event('open'));
  }

  error(): void {
    this.onerror?.(new Event('error'));
  }

  /** Deliver one supervisor event envelope as the stream's named `event` frame. */
  emit(envelope: Record<string, unknown>, lastEventId = ''): void {
    const event = new MessageEvent<string>('event', { data: JSON.stringify(envelope), lastEventId });
    this.listeners.get('event')?.forEach((listener) => listener(event));
  }
}

/** Open every stream created so far that is still connecting. */
export function openAllFakeEventSources(): void {
  for (const source of fakeEventSources) {
    if (source.readyState === FakeEventSource.CONNECTING) source.open();
  }
}

/** Push one envelope to every live stream (each subscriber filters by itself). */
export function emitToAllFakeEventSources(envelope: Record<string, unknown>): void {
  for (const source of fakeEventSources) {
    if (source.readyState !== FakeEventSource.CLOSED) source.emit(envelope);
  }
}
