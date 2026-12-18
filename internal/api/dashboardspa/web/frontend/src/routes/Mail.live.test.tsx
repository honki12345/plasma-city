import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invalidate } from '../api/cache';
import { NowProvider } from '../contexts/NowContext';
import { ReadOnlyProvider } from '../contexts/ReadOnlyContext';
import { FRAME } from '../lib/ko/frame';
import { MAIL } from '../lib/ko/mail';
import {
  emitToAllFakeEventSources,
  FakeEventSource,
  fakeEventSources,
  openAllFakeEventSources,
} from '../test/fakeEventSource';
import { MailPage } from './Mail';

// Mail follows the city event stream: a new mail, a reply in the opened
// thread or a read mark made elsewhere shows up without pressing 새로 고침,
// and the side panel keeps the reply being typed.

vi.mock('../contexts/ViewingAsContext', () => ({
  useViewingAs: () => ({
    viewingAs: { alias: 'operator', isOperator: true },
    setAlias: vi.fn(),
    resetToOperator: vi.fn(),
    aliasBuckets: [],
    aliasesLoading: false,
    sessionsUnavailable: false,
    loadAliases: vi.fn(),
  }),
}));

vi.mock('../contexts/OperatorConfigContext', () => ({
  useOperatorConfig: () => ({
    operatorAlias: 'operator',
    operatorWireAlias: 'human',
    decisionLabel: 'needs/operator',
  }),
}));

type Mail = Record<string, unknown>;
let inbox: Mail[] = [];
let thread: Mail[] = [];
let listReads = 0;

function mail(overrides: Mail): Mail {
  return {
    id: 'mail-1',
    from: 'mayor',
    to: 'human',
    subject: 'subject',
    body: 'body',
    created_at: '2026-06-01T10:00:00Z',
    read: false,
    thread_id: 'thread-1',
    ...overrides,
  };
}

function json(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const raw = input instanceof Request ? input.url : String(input);
      const url = raw.startsWith(window.location.origin)
        ? raw.slice(window.location.origin.length)
        : raw;
      if (url === '/v0/city/test-city/mail?limit=100') {
        listReads += 1;
        return json({ items: inbox, total: inbox.length });
      }
      if (url === '/v0/city/test-city/mail?limit=100&status=all') {
        return json({ items: inbox, total: inbox.length });
      }
      if (url === '/v0/city/test-city/mail/thread/thread-1?include_archived=true') {
        return json({ items: thread, total: thread.length });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
}

function renderMail() {
  render(
    <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
      <NowProvider intervalMs={1_000_000}>
        <ReadOnlyProvider readOnly={false}>
          <MailPage />
        </ReadOnlyProvider>
      </NowProvider>
    </MemoryRouter>,
  );
}

/** Let the coalesce window pass so the next event re-reads at once. */
async function passCoalesceWindow() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2_500);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  fakeEventSources.length = 0;
  vi.stubGlobal('EventSource', FakeEventSource);
  invalidate('mail');
  listReads = 0;
  inbox = [mail({ id: 'mail-1', subject: 'first question', body: 'first body' })];
  thread = [mail({ id: 'mail-1', subject: 'first question', body: 'first body' })];
  stubFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('MailPage live updates', () => {
  it('shows the live-connection badge for the mail stream', async () => {
    renderMail();
    await screen.findByText('first question');
    act(() => openAllFakeEventSources());
    expect(await screen.findByText(FRAME.sseLive)).toBeTruthy();
    expect(String(fakeEventSources[0]?.url)).toContain('/v0/city/test-city/events/stream');
  });

  it('lists a newly sent mail without pressing refresh', async () => {
    renderMail();
    await screen.findByText('first question');
    act(() => openAllFakeEventSources());
    await passCoalesceWindow();

    inbox = [
      mail({ id: 'mail-2', subject: 'brand new mail', created_at: '2026-06-01T11:00:00Z' }),
      ...inbox,
    ];
    act(() => emitToAllFakeEventSources({ type: 'mail.sent', seq: 10, subject: 'mail-2' }));

    expect(await screen.findByText('brand new mail')).toBeTruthy();
  });

  it('follows bead-backed mail (message beads) but not other bead churn', async () => {
    renderMail();
    await screen.findByText('first question');
    act(() => openAllFakeEventSources());
    await passCoalesceWindow();
    const before = listReads;

    act(() =>
      emitToAllFakeEventSources({
        type: 'bead.updated',
        payload: { bead: { id: 'pc-1', issue_type: 'task' } },
      }),
    );
    await passCoalesceWindow();
    expect(listReads).toBe(before);

    inbox = [mail({ id: 'mail-3', subject: 'stored as a bead' }), ...inbox];
    act(() =>
      emitToAllFakeEventSources({
        type: 'bead.created',
        payload: { bead: { id: 'pc-2', issue_type: 'message' } },
      }),
    );
    expect(await screen.findByText('stored as a bead')).toBeTruthy();
  });

  it('re-reads the opened thread in place, keeping the reply being typed', async () => {
    renderMail();
    fireEvent.click(await screen.findByText('first question'));
    const panel = await screen.findByRole('complementary', { name: MAIL.sidePanel });
    const reply = panel.querySelector('textarea') as HTMLTextAreaElement;
    fireEvent.change(reply, { target: { value: 'half-written answer' } });
    act(() => openAllFakeEventSources());
    await passCoalesceWindow();

    thread = [
      ...thread,
      mail({
        id: 'mail-1-reply',
        from: 'mechanic',
        subject: 'Re: first question',
        body: 'an answer arrived meanwhile',
        created_at: '2026-06-01T10:05:00Z',
      }),
    ];
    act(() => emitToAllFakeEventSources({ type: 'mail.replied', subject: 'mail-1-reply' }));

    expect(await screen.findByText('an answer arrived meanwhile')).toBeTruthy();
    expect((panel.querySelector('textarea') as HTMLTextAreaElement).value).toBe(
      'half-written answer',
    );
    expect(screen.queryByText(MAIL.loadingThread)).toBeNull();
  });

  it('carries a read mark made elsewhere onto the opened mail', async () => {
    renderMail();
    fireEvent.click(await screen.findByText('first question'));
    const panel = await screen.findByRole('complementary', { name: MAIL.sidePanel });
    expect(panel.textContent).toContain(MAIL.markRead);
    act(() => openAllFakeEventSources());
    await passCoalesceWindow();

    inbox = inbox.map((m) => ({ ...m, read: true }));
    act(() => emitToAllFakeEventSources({ type: 'mail.marked_read', subject: 'mail-1' }));

    await waitFor(() => expect(panel.textContent).toContain(MAIL.markUnread));
  });
});
