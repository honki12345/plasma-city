import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invalidate } from '../api/cache';
import { AttentionProvider } from '../attention/context';
import type { AttentionContributor } from '../attention/compose';
import { AgentNamesProvider } from '../contexts/AgentNamesContext';
import { NowProvider } from '../contexts/NowContext';
import { buildAgentNameBook } from '../lib/agentNames';
import { READ_ONLY_CONTROL_TITLE, ReadOnlyProvider } from '../contexts/ReadOnlyContext';
import {
  MAIL,
  MAIL_COMPOSE,
  MAIL_FORWARD,
  MAIL_PRIORITY,
  MAIL_REPLY_BUTTONS,
  MAIL_REPORT,
  MAIL_TAGS,
} from '../lib/ko/mail';
import { MailPage } from './Mail';

interface FetchCall {
  method: string;
  url: string;
  body: unknown;
  gcRequest: string | null;
}

const fetchCalls: FetchCall[] = [];
// Extra inbox mail a test adds on top of the shared fixture.
const extraInboxMail: Record<string, unknown>[] = [];
const READ_ONLY_BADGE_TEXT = /^읽기 전용$/;

// Stateful read-state overrides so a mark-read/unread POST is reflected by the
// next mailbox GET — lets the bulk-mark tests assert the needs-you count (the
// same selectOperatorActionableUnread the nav badge reads) actually updates.
const markedRead = new Map<string, boolean>();
// Archived (closed) mail beads drop out of every list read, like the server.
const archived = new Set<string>();
// Bead reads by id (GET /bead/{id}): a mail bead's metadata (reply.buttons · reply.gate) and its gate.
const beadById = new Map<string, Record<string, unknown>>();
// Conversation urgency / tags the fake server holds (plasmacity ca-b69dn).
interface FakeThreadAttrs {
  priority?: string;
  tags?: string[];
  auto_tags?: string[];
  auto_tagged?: boolean;
}
const threadAttrs = new Map<string, FakeThreadAttrs>();
// Extra metadata on thread-direct's card (tc-42) and the workflow steps a request card's report reads (ca-fhac1n).
let threadCardMeta: Record<string, string> = {};
let workflowSteps: Record<string, unknown>[] = [];
// 카드에 안 묶인 대화의 보고서 메일(report.thread · mayor 답 보고서 · ca-nt6s46)
let threadReportHolders: Record<string, unknown>[] = [];
// Open human gates the bead list returns for type=gate&status=open (ca-wqgjg1).
let openGates: Record<string, unknown>[] = [];

function applyReadState(item: Record<string, unknown>): Record<string, unknown> {
  const id = item.id as string;
  return markedRead.has(id) ? { ...item, read: markedRead.get(id) } : item;
}

vi.mock('../contexts/ViewingAsContext', () => ({
  useViewingAs: () => ({
    viewingAs: { alias: 'stephanie', isOperator: true },
    setAlias: vi.fn(),
    resetToOperator: vi.fn(),
    aliasBuckets: [],
    aliasesLoading: false,
    sessionsUnavailable: false,
    loadAliases: vi.fn(),
  }),
}));

// Operator identity from /config (plasmacity-dashboard-bhvn): display alias
// `stephanie` maps to the pc wire alias `human` for mailbox filtering.
vi.mock('../contexts/OperatorConfigContext', () => ({
  useOperatorConfig: () => ({
    operatorAlias: 'stephanie',
    operatorWireAlias: 'human',
    decisionLabel: 'needs/stephanie',
  }),
}));

function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      const method = requestMethod(input, init);
      fetchCalls.push({
        method,
        url,
        body: await requestBody(input, init),
        gcRequest: requestHeader(input, init, 'X-GC-Request'),
      });
      if (
        url === '/v0/city/test-city/mail?limit=100' ||
        url === '/v0/city/test-city/mail?limit=100&status=all'
      ) {
        const withHistory = url.endsWith('&status=all');
        return jsonResponse({
          items: [
            ...extraInboxMail.map((overrides) => mail(overrides)),
            mail({
              id: 'mail-inbox',
              from: 'mayor',
              to: 'human',
              subject: 'direct supervisor inbox',
              body: 'inbox preview',
              created_at: '2026-06-01T10:00:00Z',
              thread_id: 'thread-direct',
            }),
            // Unread and addressed to the operator, but pool-worker firehose: it
            // counts as inbox unread yet must NOT count toward "needs you"
            // (plasmacity-dashboard-2j8e.5).
            mail({
              id: 'mail-firehose',
              from: '/home/ds/plasmacity/polecat-2',
              to: 'human',
              subject: 'worker firehose noise',
              body: 'status update preview',
              created_at: '2026-06-01T09:59:00Z',
              thread_id: 'thread-firehose',
            }),
            mail({
              id: 'mail-sent',
              from: 'human',
              to: 'mechanic',
              subject: 'operator sent only',
              body: 'sent preview',
              created_at: '2026-06-01T10:01:00Z',
              read: true,
              thread_id: 'thread-sent',
            }),
            mail({
              id: 'mail-other',
              from: 'mechanic',
              to: 'mayor',
              subject: 'other inbox',
              body: 'other preview',
              created_at: '2026-06-01T10:02:00Z',
              thread_id: 'thread-other',
            }),
            // Unread and addressed to the operator, but the operator already
            // answered it: their (agent-read) reply sits later in the same
            // thread and only the status=all read returns it.
            mail({
              id: 'mail-answered',
              from: 'reviewer',
              to: 'human',
              subject: 'already answered question',
              body: 'answered preview',
              created_at: '2026-06-01T09:58:00Z',
              thread_id: 'thread-answered',
            }),
            ...(withHistory
              ? [
                  mail({
                    id: 'mail-answered-reply',
                    from: 'human',
                    to: 'reviewer',
                    subject: 'Re: already answered question',
                    body: 'my earlier answer',
                    created_at: '2026-06-01T09:59:00Z',
                    read: true,
                    thread_id: 'thread-answered',
                  }),
                ]
              : []),
          ]
            .filter((item) => !archived.has(String(item.id)))
            .map(applyReadState),
          total: withHistory ? 6 : 5,
        });
      }
      if (
        url === '/v0/city/test-city/mail?limit=1000' ||
        url === '/v0/city/test-city/mail?limit=1000&status=all'
      ) {
        return jsonResponse({
          items: [
            mail({
              id: 'mail-inbox',
              from: 'mayor',
              to: 'human',
              subject: 'direct supervisor inbox',
              body: 'inbox preview',
              created_at: '2026-06-01T10:00:00Z',
              thread_id: 'thread-direct',
            }),
            mail({
              id: 'mail-sent',
              from: 'human',
              to: 'mechanic',
              subject: 'operator sent only',
              body: 'sent preview',
              created_at: '2026-06-01T10:01:00Z',
              read: true,
              thread_id: 'thread-sent',
            }),
            mail({
              id: 'mail-other',
              from: 'mechanic',
              to: 'mayor',
              subject: 'other inbox',
              body: 'other preview',
              created_at: '2026-06-01T10:02:00Z',
              thread_id: 'thread-other',
            }),
            mail({
              id: 'mail-older',
              from: 'mayor',
              to: 'human',
              subject: 'expanded history item',
              body: 'older preview',
              created_at: '2026-05-30T10:02:00Z',
              read: true,
              thread_id: 'thread-older',
            }),
          ],
          total: 4,
        });
      }
      // 보관함(ca-a8i4rq): the operator's archived mail, scoped to their mailbox.
      if (url === '/v0/city/test-city/mail?limit=100&status=archived&agent=human') {
        return jsonResponse({
          items: [
            mail({
              id: 'mail-archived',
              from: 'reviewer',
              to: 'human',
              subject: 'archived question',
              body: 'archived preview',
              created_at: '2026-05-31T10:00:00Z',
              read: true,
              thread_id: 'thread-archived',
              archived: true,
            }),
          ],
          total: 1,
        });
      }
      if (url === '/v0/city/test-city/mail/thread/thread-archived?include_archived=true') {
        return jsonResponse({
          items: [
            mail({
              id: 'mail-archived',
              from: 'reviewer',
              to: 'human',
              subject: 'archived question',
              body: 'archived body text',
              created_at: '2026-05-31T10:00:00Z',
              read: true,
              thread_id: 'thread-archived',
              archived: true,
            }),
          ],
          total: 1,
        });
      }
      if (url === '/v0/city/test-city/mail/thread/thread-other?include_archived=true') {
        return jsonResponse({
          items: [
            mail({
              id: 'mail-other',
              from: 'mechanic',
              to: 'mayor',
              subject: 'other inbox',
              body: 'other body text',
              created_at: '2026-06-01T10:02:00Z',
              thread_id: 'thread-other',
            }),
          ],
          total: 1,
        });
      }
      if (url === '/v0/city/test-city/mail/thread/thread-direct?include_archived=true') {
        return jsonResponse({
          items: [
            mail({
              id: 'thread-new',
              from: 'human',
              to: 'mayor',
              subject: 'direct supervisor inbox',
              body: 'newest in thread',
              created_at: '2026-06-01T10:02:00Z',
              thread_id: 'thread-direct',
            }),
            mail({
              id: 'thread-old',
              from: 'mayor',
              to: 'human',
              subject: 'direct supervisor inbox',
              body: 'oldest in thread',
              created_at: '2026-06-01T10:00:00Z',
              thread_id: 'thread-direct',
              archived: true,
            }),
          ],
          total: 2,
        });
      }
      if (url === '/v0/city/test-city/mail' && method === 'POST') {
        return jsonResponse(
          {
            id: 'mail-new',
            from: 'human',
            to: 'mayor',
            subject: 'status',
            body: 'all green',
            created_at: '2026-06-01T10:03:00Z',
            read: false,
            thread_id: 'thread-new',
          },
          201,
        );
      }
      const readMatch = url.match(/\/mail\/([^/]+)\/read$/);
      if (readMatch?.[1] !== undefined && method === 'POST') {
        markedRead.set(readMatch[1], true);
        return jsonResponse({ status: 'ok' });
      }
      const unreadMatch = url.match(/\/mail\/([^/]+)\/mark-unread$/);
      if (unreadMatch?.[1] !== undefined && method === 'POST') {
        markedRead.set(unreadMatch[1], false);
        return jsonResponse({ status: 'ok' });
      }
      const archiveMatch = url.match(/\/mail\/([^/]+)\/archive$/);
      if (archiveMatch?.[1] !== undefined && method === 'POST') {
        archived.add(archiveMatch[1]);
        return jsonResponse({ status: 'archived' });
      }
      if (url === '/v0/city/test-city/mail/mail-inbox/reply' && method === 'POST') {
        return jsonResponse(
          {
            id: 'mail-reply',
            from: 'human',
            to: 'mayor',
            subject: 'direct supervisor inbox',
            body: 'got it',
            created_at: '2026-06-01T10:04:00Z',
            read: false,
            thread_id: 'thread-direct',
          },
          201,
        );
      }
      const beadMatch = url.match(/^\/v0\/city\/test-city\/bead\/([^/?]+)$/);
      if (beadMatch?.[1] !== undefined && method === 'GET') {
        const id = decodeURIComponent(beadMatch[1]);
        const bead = beadById.get(id);
        if (bead === undefined) return jsonResponse({ title: 'not found', status: 404 }, 404);
        return jsonResponse({
          id,
          title: id,
          status: 'open',
          issue_type: 'message',
          created_at: '2026-06-01T10:00:00Z',
          ...bead,
        });
      }
      if (url.startsWith('/v0/city/test-city/beads?') && url.includes('type=gate')) {
        return jsonResponse({ items: openGates, total: openGates.length });
      }
      // The open thread's card: the bead whose inbox.thread names it.
      if (url.startsWith('/v0/city/test-city/beads?') && url.includes('pc.root_bead_id')) {
        return jsonResponse({ items: workflowSteps, total: workflowSteps.length });
      }
      if (
        url.startsWith('/v0/city/test-city/beads?') &&
        decodeURIComponent(url).includes('report.thread=')
      ) {
        const thread = decodeURIComponent(url).match(/report\.thread=([^&]+)/)?.[1];
        const items = threadReportHolders.filter(
          (b) => (b.metadata as Record<string, string>)['report.thread'] === thread,
        );
        return jsonResponse({ items, total: items.length });
      }
      if (url.startsWith('/v0/city/test-city/beads?') && url.includes('metadata=')) {
        const thread = decodeURIComponent(url).match(/inbox\.thread=([^&]+)/)?.[1];
        return jsonResponse({
          items:
            thread === 'thread-direct'
              ? [
                  {
                    id: 'tc-42',
                    title: 'direct card title',
                    status: 'open',
                    issue_type: 'task',
                    created_at: '2026-06-01T09:00:00Z',
                    metadata: { 'inbox.thread': 'thread-direct', ...threadCardMeta },
                  },
                ]
              : [],
          total: thread === 'thread-direct' ? 1 : 0,
        });
      }
      if (url === '/v0/city/test-city/mail/thread-attrs' && method === 'GET') {
        const tags = [...new Set([...threadAttrs.values()].flatMap((a) => a.tags ?? []))];
        return jsonResponse({ threads: Object.fromEntries(threadAttrs), tags });
      }
      if (url === '/v0/city/test-city/mail/thread-attrs' && method === 'POST') {
        const body = fetchCalls[fetchCalls.length - 1]?.body as {
          thread: string;
          priority?: string;
          add_tags?: string[];
          remove_tags?: string[];
        };
        const cur = { ...(threadAttrs.get(body.thread) ?? {}) };
        if (body.priority !== undefined)
          cur.priority = body.priority === 'normal' ? '' : body.priority;
        cur.tags = [
          ...(cur.tags ?? []).filter((t) => !(body.remove_tags ?? []).includes(t)),
          ...(body.add_tags ?? []).filter((t) => !(cur.tags ?? []).includes(t)),
        ];
        threadAttrs.set(body.thread, cur);
        return jsonResponse({ thread: body.thread, attrs: cur });
      }
      if (url === '/v0/city/test-city/mail/thread-attrs/autotag' && method === 'POST') {
        return jsonResponse({ queued: 0 });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
}

function requestUrl(input: RequestInfo | URL): string {
  const url =
    input instanceof Request ? input.url : input instanceof URL ? input.toString() : String(input);
  return stripSameOrigin(url);
}

function stripSameOrigin(url: string): string {
  const origin = window.location.origin;
  return url.startsWith(origin) ? url.slice(origin.length) : url;
}

function requestMethod(input: RequestInfo | URL, init: RequestInit | undefined): string {
  if (init?.method !== undefined) return init.method;
  if (input instanceof Request) return input.method;
  return 'GET';
}

async function requestBody(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
): Promise<unknown> {
  const raw = init?.body ?? (input instanceof Request ? await input.clone().text() : undefined);
  if (typeof raw !== 'string' || raw.length === 0) return undefined;
  return JSON.parse(raw) as unknown;
}

function requestHeader(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  name: string,
): string | null {
  const headers = new Headers(input instanceof Request ? input.headers : init?.headers);
  return headers.get(name);
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function mail(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'mail-1',
    from: 'mayor',
    to: 'human',
    subject: 'subject',
    body: 'body',
    created_at: '2026-06-01T10:00:00Z',
    read: false,
    ...overrides,
  };
}

beforeEach(() => {
  window.localStorage.clear();
  fetchCalls.length = 0;
  extraInboxMail.length = 0;
  markedRead.clear();
  archived.clear();
  beadById.clear();
  threadAttrs.clear();
  threadCardMeta = {};
  workflowSteps = [];
  threadReportHolders = [];
  openGates = [];
  invalidate('mail');
  stubFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('MailPage supervisor reads', () => {
  it('loads the operator inbox from the supervisor API instead of the dashboard GET mirror', async () => {
    renderMailPage();

    await screen.findByText('direct supervisor inbox');

    expect(fetchCalls.map((call) => call.url)).toContain('/v0/city/test-city/mail?limit=100');
    expect(fetchCalls.some((call) => call.url.startsWith('/api/city/test-city/mail'))).toBe(false);
    expect(screen.queryByText('operator sent only')).toBeNull();
    expect(screen.queryByText('other inbox')).toBeNull();
  });

  it('summarises 받은 메일 as its unread count, folding the pool-worker firehose like the nav badge (ca-a8i4rq)', async () => {
    renderMailPage();

    await screen.findByText('direct supervisor inbox');
    // Three unread to:human — the mayor, a polecat firehose message and one the
    // operator already answered in its thread. The firehose is left out (the
    // badge's selector); an earlier reply no longer hides unread mail. The
    // same number sits beside 받은 메일. No person's name.
    expect(screen.getByText('안 읽음 2개.')).toBeTruthy();
    expect(screen.getByLabelText(MAIL.boxUnreadCount(2))).toBeTruthy();
    // The summary line counts unread, not 「답할 메일 N개」.
    expect(screen.queryByText(/답할 메일 \d+개/)).toBeNull();
    expect(screen.queryByText(/훈기/)).toBeNull();
  });

  it('lists the mailboxes on the left and narrows 받은 메일 with the 「안 읽은 것만」 switch (ca-a8i4rq)', async () => {
    extraInboxMail.push({
      id: 'mail-read',
      from: 'mayor',
      to: 'human',
      subject: 'already read note',
      read: true,
      created_at: '2026-06-01T09:50:00Z',
      thread_id: 'thread-read',
    });
    renderMailPage();

    await screen.findByText('direct supervisor inbox');
    const nav = screen.getByRole('navigation', { name: MAIL.boxNav });
    expect(
      within(nav)
        .getAllByRole('button')
        .map((b) => b.textContent?.replace(/\d+$/, '')),
    ).toEqual([MAIL.boxLabel('inbox'), MAIL.boxLabel('archived'), MAIL.boxLabel('sent')]);
    expect(
      within(nav)
        .getByRole('button', { name: /받은 메일/ })
        .getAttribute('aria-current'),
    ).toBe('page');
    // ca-nakxbw: the mailboxes sit in the same left column as 「내 메일함」,
    // and the search reads as a search bar (bordered box).
    const column = nav.closest('aside');
    expect(column).not.toBeNull();
    expect(within(column as HTMLElement).getByText('내 메일함')).toBeTruthy();
    expect(
      screen.getByRole('searchbox', { name: MAIL.searchAria }).closest('[data-variant="box"]'),
    ).not.toBeNull();
    // The old read-state row and 「답할 메일」 are gone.
    expect(screen.queryByText('읽음 상태')).toBeNull();

    const toggle = screen.getByRole('switch', { name: MAIL.unreadOnly });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText('already read note')).toBeTruthy();

    fireEvent.click(toggle);

    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByText('already read note')).toBeNull();
    expect(screen.getByText('direct supervisor inbox')).toBeTruthy();

    fireEvent.click(toggle);

    expect(screen.getByText('already read note')).toBeTruthy();
  });

  it('narrows 받은 메일 with 「답할 메일만」 — unread, not the firehose, not already answered — and ANDs it with 「안 읽은 메일만」 (ca-zhfyql)', async () => {
    extraInboxMail.push({
      id: 'mail-read',
      from: 'mayor',
      to: 'human',
      subject: 'already read note',
      read: true,
      created_at: '2026-06-01T09:50:00Z',
      thread_id: 'thread-read',
    });
    renderMailPage();

    await screen.findByText('direct supervisor inbox');
    // Same switch shape side by side; the old wording is gone.
    expect(screen.queryByText('안 읽은 것만')).toBeNull();
    const unread = screen.getByRole('switch', { name: MAIL.unreadOnly });
    const answer = screen.getByRole('switch', { name: MAIL.answerOnly });
    expect(unread.textContent).toBe('안 읽은 메일만');
    expect(answer.textContent).toBe('답할 메일만');
    expect(answer.getAttribute('title')).toBe(MAIL.answerOnlyTitle);
    expect(answer.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText('already answered question')).toBeTruthy();
    expect(screen.getByText('worker firehose noise')).toBeTruthy();

    fireEvent.click(answer);

    // Only the unread mail nobody answered yet stays.
    expect(answer.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('direct supervisor inbox')).toBeTruthy();
    expect(screen.queryByText('already answered question')).toBeNull();
    expect(screen.queryByText('worker firehose noise')).toBeNull();
    expect(screen.queryByText('already read note')).toBeNull();

    // Both on: still the same narrow list (AND, not OR — the answered and
    // firehose mail are unread but must not come back).
    fireEvent.click(unread);
    expect(screen.getByText('direct supervisor inbox')).toBeTruthy();
    expect(screen.queryByText('already answered question')).toBeNull();
    expect(screen.queryByText('worker firehose noise')).toBeNull();

    // 「답할 메일만」 off with 「안 읽은 메일만」 on: every unread mail again.
    fireEvent.click(answer);
    expect(screen.getByText('already answered question')).toBeTruthy();
    expect(screen.getByText('worker firehose noise')).toBeTruthy();
    expect(screen.queryByText('already read note')).toBeNull();
  });

  it('keeps a read decision mail in 「답할 메일만」 while its human gate is open (ca-wqgjg1)', async () => {
    extraInboxMail.push(
      {
        id: 'mail-decision-read',
        from: 'inbox__planner-ca-wisp-qri8a',
        to: 'human',
        subject: '[결정] 시안선택: waiting decision',
        read: true,
        created_at: '2026-06-01T09:55:00Z',
        thread_id: 'thread-decision',
      },
      {
        id: 'mail-decision-done',
        from: 'inbox__planner-ca-wisp-qri8a',
        to: 'human',
        subject: '[결정] 시안선택: decided already',
        read: true,
        created_at: '2026-06-01T09:54:00Z',
        thread_id: 'thread-decision-done',
      },
    );
    openGates = [
      {
        id: 'gate-open',
        status: 'open',
        issue_type: 'gate',
        metadata: { 'wait.mail': 'mail-decision-read' },
      },
    ];
    renderMailPage();

    await screen.findByText('direct supervisor inbox');
    fireEvent.click(screen.getByRole('switch', { name: MAIL.answerOnly }));

    expect(await screen.findByText('[결정] 시안선택: waiting decision')).toBeTruthy();
    // A read decision whose gate is no longer open leaves like any read mail.
    expect(screen.queryByText('[결정] 시안선택: decided already')).toBeNull();
    expect(screen.getByText('direct supervisor inbox')).toBeTruthy();
    expect(screen.queryByText('already answered question')).toBeNull();
  });

  it('tells how to see everything when 「답할 메일만」 leaves nothing, and keeps both switches across boxes (ca-zhfyql · ca-epws0m)', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    await screen.findByRole('button', { name: MAIL.markRead });
    fireEvent.keyDown(window, { key: 'u', code: 'KeyU' });
    await screen.findByRole('button', { name: MAIL.markUnread });
    fireEvent.keyDown(window, { key: 'Escape' });

    fireEvent.click(screen.getByRole('switch', { name: MAIL.answerOnly }));
    expect(await screen.findByText(MAIL.noneToAnswer(false))).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: MAIL.unreadOnly }));
    expect(await screen.findByText(MAIL.noneToAnswer(true))).toBeTruthy();

    fireEvent.click(await mailBoxTab(MAIL.boxLabel('sent')));
    expect(screen.queryByRole('switch', { name: MAIL.answerOnly })).toBeNull();
    fireEvent.click(await mailBoxTab(MAIL.boxLabel('inbox')));
    expect(
      (await screen.findByRole('switch', { name: MAIL.answerOnly })).getAttribute('aria-checked'),
    ).toBe('true');
    expect(screen.getByRole('switch', { name: MAIL.unreadOnly }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(await screen.findByText(MAIL.noneToAnswer(true))).toBeTruthy();
  });

  it('keeps 「안 읽은 메일만」·「답할 메일만」 in this browser so a reload opens 받은 메일 as left (ca-epws0m)', async () => {
    extraInboxMail.push({
      id: 'mail-read',
      from: 'mayor',
      to: 'human',
      subject: 'already read note',
      read: true,
      created_at: '2026-06-01T09:50:00Z',
      thread_id: 'thread-read',
    });
    renderMailPage();

    await screen.findByText('direct supervisor inbox');
    fireEvent.click(screen.getByRole('switch', { name: MAIL.unreadOnly }));
    fireEvent.click(screen.getByRole('switch', { name: MAIL.answerOnly }));
    expect(window.localStorage.getItem('mail:unread-only')).toBe('1');
    expect(window.localStorage.getItem('mail:answer-only')).toBe('1');

    // Reload: a fresh page reads the switches back and narrows right away.
    cleanup();
    renderMailPage();
    await screen.findByText('direct supervisor inbox');
    expect(screen.getByRole('switch', { name: MAIL.unreadOnly }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.getByRole('switch', { name: MAIL.answerOnly }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.queryByText('already read note')).toBeNull();
    expect(screen.queryByText('already answered question')).toBeNull();

    // Turning a switch off clears it too, and typing a search is not reset by it.
    fireEvent.change(screen.getByRole('searchbox', { name: MAIL.searchAria }), {
      target: { value: 'direct' },
    });
    fireEvent.click(screen.getByRole('switch', { name: MAIL.unreadOnly }));
    fireEvent.click(screen.getByRole('switch', { name: MAIL.answerOnly }));
    expect(window.localStorage.getItem('mail:unread-only')).toBeNull();
    expect(window.localStorage.getItem('mail:answer-only')).toBeNull();
    expect(
      (screen.getByRole('searchbox', { name: MAIL.searchAria }) as HTMLInputElement).value,
    ).toBe('direct');
  });

  it('opens 보관함 read-only: archived mail listed with a notice, no switch, selection, reply or archive (ca-a8i4rq)', async () => {
    renderMailPage();

    fireEvent.click(await mailBoxTab(MAIL.boxLabel('archived')));

    expect(await screen.findByText('archived question')).toBeTruthy();
    expect(fetchCalls.map((call) => call.url)).toContain(
      '/v0/city/test-city/mail?limit=100&status=archived&agent=human',
    );
    expect(screen.getByText(MAIL.archivedNotice)).toBeTruthy();
    expect(screen.getAllByText(MAIL.archivedBadge).length).toBeGreaterThan(0);
    expect(screen.queryByText('direct supervisor inbox')).toBeNull();
    expect(screen.queryByRole('switch', { name: MAIL.unreadOnly })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: MAIL.selectAllAria })).toBeNull();

    fireEvent.click(screen.getByText('archived question'));

    const panel = await screen.findByRole('complementary', { name: MAIL.sidePanel });
    expect(await within(panel).findByText('archived body text')).toBeTruthy();
    expect(within(panel).queryByLabelText(MAIL.reply)).toBeNull();
    expect(within(panel).queryByRole('button', { name: MAIL.archive })).toBeNull();
    expect(within(panel).queryByRole('button', { name: MAIL.markRead })).toBeNull();
    expect(within(panel).queryByRole('button', { name: MAIL.markUnread })).toBeNull();

    // 보관함에서는 단축키 A도 아무 일도 하지 않는다(ca-qtnkng).
    fireEvent.keyDown(window, { key: 'a', code: 'KeyA' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchCalls.some((c) => c.url.endsWith('/archive'))).toBe(false);
  });

  it('drags the open mail wider with the divider keys and remembers the width (ca-a8i4rq)', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    const divider = await screen.findByRole('separator', { name: MAIL.panelResize });
    expect(divider.getAttribute('aria-valuenow')).toBeNull();

    fireEvent.keyDown(divider, { key: 'ArrowLeft' });
    fireEvent.keyDown(divider, { key: 'ArrowLeft' });

    // jsdom lays nothing out, so the first press starts from the narrowest width.
    expect(divider.getAttribute('aria-valuenow')).toBe('452');
    expect(window.localStorage.getItem('mail:side-panel-width')).toBe('452');
    expect(screen.getByTestId('mail-side-panel').style.getPropertyValue('--mail-panel-w')).toBe(
      '452px',
    );

    cleanup();
    renderMailPage();
    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    const again = await screen.findByRole('separator', { name: MAIL.panelResize });
    expect(again.getAttribute('aria-valuenow')).toBe('452');

    fireEvent.doubleClick(again);

    expect(again.getAttribute('aria-valuenow')).toBeNull();
    expect(window.localStorage.getItem('mail:side-panel-width')).toBeNull();
  });

  it('swaps the content in place when another mail is opened, without closing the panel (ca-a8i4rq)', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    const panel = await screen.findByRole('complementary', { name: MAIL.sidePanel });
    await within(panel).findByText('newest in thread');

    fireEvent.click(screen.getByText('already answered question'));

    expect(screen.getByRole('complementary', { name: MAIL.sidePanel })).toBe(panel);
    expect(
      await within(panel).findByRole('heading', { name: 'already answered question' }),
    ).toBeTruthy();
  });

  it('reads read mail and the operator replies through the existing list with status=all', async () => {
    renderMailPage();

    await screen.findByText('direct supervisor inbox');
    const urls = fetchCalls.map((call) => call.url);
    expect(urls).toContain('/v0/city/test-city/mail?limit=100');
    expect(urls).toContain('/v0/city/test-city/mail?limit=100&status=all');
  });

  it('keeps answered mail in 받은 메일, one row per conversation with its mail count', async () => {
    renderMailPage();

    // The operator's reply lives in 보낸 메일; the question stays in 받은 메일
    // with the thread's mail count beside the sender.
    expect(await screen.findByText('already answered question')).toBeTruthy();
    expect(screen.queryByText('Re: already answered question')).toBeNull();
    expect(screen.getByLabelText(MAIL.threadCount(2))).toBeTruthy();
  });

  it('expands mailbox history through the generated supervisor limit query', async () => {
    renderMailPage();

    await screen.findByText('direct supervisor inbox');
    fireEvent.change(screen.getByLabelText(MAIL.historyAria), {
      target: { value: '1000' },
    });
    // The older item is read, so it shows once the default "to answer" chip is off.
    await waitFor(() => {
      expect(fetchCalls.map((call) => call.url)).toContain('/v0/city/test-city/mail?limit=1000');
    });

    expect(await screen.findByText('expanded history item')).toBeTruthy();
    expect(fetchCalls.map((call) => call.url)).toContain('/v0/city/test-city/mail?limit=1000');
    expect((screen.getByLabelText(MAIL.historyAria) as HTMLSelectElement).value).toBe('1000');
  });

  it('exposes a clock window filter without changing the generated supervisor history query', async () => {
    renderMailPage();

    await screen.findByText('direct supervisor inbox');
    expect((screen.getByLabelText(MAIL.windowAria) as HTMLSelectElement).value).toBe('all');

    fireEvent.change(screen.getByLabelText(MAIL.windowAria), {
      target: { value: '7d' },
    });

    expect((screen.getByLabelText(MAIL.windowAria) as HTMLSelectElement).value).toBe('7d');
    expect(fetchCalls.map((call) => call.url)).toContain('/v0/city/test-city/mail?limit=100');
    expect(fetchCalls.some((call) => call.url.includes('since='))).toBe(false);
  });

  it('loads thread messages from the supervisor thread endpoint', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));

    await screen.findByText('oldest in thread');
    expect(screen.getByText('newest in thread')).toBeTruthy();
    expect(fetchCalls.map((call) => call.url)).toContain(
      '/v0/city/test-city/mail/thread/thread-direct?include_archived=true',
    );
    expect(fetchCalls.some((call) => call.url.startsWith('/api/city/test-city/mail/threads'))).toBe(
      false,
    );
  });

  it('reads the thread newest first, the reply box under it, earlier mail folded below', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));

    const history = await screen.findByRole('list', { name: MAIL.threadHistory });
    const items = within(history).getAllByRole('listitem');
    // Gmail식 순서: 맨 위 최신 메일 → 그 밑 답장 칸 → 아래로 이전 메일.
    expect(items.map((row) => row.getAttribute('aria-label') ?? row.textContent ?? '')).toEqual([
      expect.stringContaining('newest in thread'),
      MAIL.replySlot,
      expect.stringContaining('oldest in thread'),
    ]);
    expect(within(items[1]!).getByRole('button', { name: MAIL.replySend })).toBeTruthy();
    const rows = [items[0]!, items[2]!];
    // The earlier (read, archived) mail is one line: a button that opens it.
    const folded = within(rows[1]!).getByRole('button', { name: MAIL.expandMessage('mayor') });
    expect(folded.getAttribute('aria-expanded')).toBe('false');
    expect(within(rows[1]!).queryByText(MAIL.archivedBadge)).toBeNull();
    // The newest mail is on top and open.
    expect(
      within(rows[0]!)
        .getByRole('button', { name: MAIL.collapseMessage('나') })
        .getAttribute('aria-expanded'),
    ).toBe('true');

    // Opening the folded mail shows it whole, archived label included.
    fireEvent.click(folded);
    expect(within(rows[1]!).getByText(MAIL.archivedBadge)).toBeTruthy();
    // 「모두 접기」 folds every mail; 「모두 펼치기」 opens them again.
    fireEvent.click(screen.getByRole('button', { name: MAIL.collapseAll }));
    expect(within(history).getAllByRole('button', { expanded: false })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: MAIL.expandAll }));
    expect(within(history).getAllByRole('button', { expanded: true })).toHaveLength(2);
  });

  it('names the card the conversation belongs to above the thread', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));

    const panel = await screen.findByRole('complementary', { name: MAIL.sidePanel });
    const link = await within(panel).findByRole('link', { name: /tc-42 direct card title/ });
    expect(link.getAttribute('href')).toBe('/beads?bead=tc-42');
    expect(link.getAttribute('title')).toBe(MAIL.threadCardOpen('tc-42'));
  });

  it('pins the side panel head (subject, actions, close) while the thread scrolls', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));

    const panel = await screen.findByRole('complementary', { name: MAIL.sidePanel });
    const head = within(panel).getByTestId('mail-side-panel-head');
    expect(head.className).toMatch(/\blg:sticky\b/);
    expect(head.className).toMatch(/\blg:top-0\b/);
    expect(head.className).toMatch(/\bbg-surface\b/);
    expect(within(head).getByRole('heading', { level: 2 })).toBeTruthy();
    expect(within(head).getByRole('button', { name: MAIL.closePanel })).toBeTruthy();
    expect(within(head).getByRole('button', { name: MAIL.archive })).toBeTruthy();
  });

  it('opens the page with a compact one-row header instead of a display heading', async () => {
    renderMailPage();

    const title = await screen.findByRole('heading', { level: 1, name: MAIL.title });
    const header = title.closest('header');
    expect(header?.getAttribute('data-compact')).toBe('true');
    expect(header?.className).toMatch(/\bmb-4\b/);
    expect(title.className).not.toMatch(/\btext-display\b/);
  });

  it('opens a message thread from the message query parameter', async () => {
    renderMailPage('/mail?message=mail-inbox');

    await screen.findByText('oldest in thread');

    expect(screen.getByText('newest in thread')).toBeTruthy();
    expect(fetchCalls.map((call) => call.url)).toContain(
      '/v0/city/test-city/mail/thread/thread-direct?include_archived=true',
    );
  });

  it('opens a linked message that is not in 받은 메일 by looking it up across every mailbox', async () => {
    renderMailPage('/mail?message=mail-other');

    const panel = await screen.findByRole('complementary', { name: MAIL.sidePanel });
    expect(await within(panel).findByText('other body text')).toBeTruthy();
    expect(fetchCalls.map((call) => call.url)).toContain('/v0/city/test-city/mail?limit=1000');
  });

  it('sends mail through the supervisor API instead of the dashboard write mirror', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByRole('button', { name: MAIL.compose }));
    // 받는 사람은 새 메일을 열면 골라져 있는 mayor(ca-0fpck · 직접 입력 없이 칩 그대로 · ca-oh1ip3).
    fireEvent.change(screen.getByLabelText(MAIL_COMPOSE.subject), { target: { value: 'status' } });
    fireEvent.change(screen.getByLabelText(MAIL_COMPOSE.body), { target: { value: 'all green' } });
    fireEvent.click(screen.getByRole('button', { name: MAIL_COMPOSE.send }));

    await screen.findByText('direct supervisor inbox');
    expect(fetchCalls).toContainEqual({
      method: 'POST',
      url: '/v0/city/test-city/mail',
      body: {
        to: 'inbox.mayor',
        subject: 'status',
        body: 'all green',
        // notify: the recipient gets its turn now (pc mail send --notify).
        notify: true,
        from: 'human',
      },
      gcRequest: 'dashboard',
    });
    expect(fetchCalls.some((call) => call.url === '/api/city/test-city/mail-send')).toBe(false);
  });

  it('opens a new mail with the C shortcut, but not while typing or with Cmd+C', async () => {
    renderMailPage();
    await screen.findByText('direct supervisor inbox');

    // Cmd+C(복사)는 새 메일이 아니다.
    fireEvent.keyDown(window, { key: 'c', code: 'KeyC', metaKey: true });
    expect(screen.queryByLabelText(MAIL_COMPOSE.subject)).toBeNull();

    // 답장 칸에 c를 치면 글자일 뿐이다.
    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    fireEvent.keyDown(await screen.findByLabelText(MAIL.reply), { key: 'c', code: 'KeyC' });
    expect(screen.queryByLabelText(MAIL_COMPOSE.subject)).toBeNull();

    // 한글 자판(ㅊ)이어도 같은 자리 키면 새 메일 창이 열린다.
    fireEvent.keyDown(window, { key: 'ㅊ', code: 'KeyC' });
    expect(await screen.findByLabelText(MAIL_COMPOSE.subject)).toBeTruthy();
  });

  it('Esc in the new mail window closes only that window, not the open mail side panel', async () => {
    renderMailPage();
    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    await screen.findByLabelText(MAIL.reply);

    fireEvent.keyDown(window, { key: 'c', code: 'KeyC' });
    expect(await screen.findByLabelText(MAIL_COMPOSE.subject)).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByLabelText(MAIL_COMPOSE.subject)).toBeNull());
    // 뒤에 열어 둔 메일(사이드 패널)은 그대로다.
    expect(screen.getByLabelText(MAIL.reply)).toBeTruthy();

    // 한 번 더 Esc를 누르면 그때 패널이 닫힌다.
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByLabelText(MAIL.reply)).toBeNull());
  });

  it('sending a new mail keeps the open mail side panel (ca-quq4xd)', async () => {
    renderMailPage();
    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    await screen.findByLabelText(MAIL.reply);

    fireEvent.keyDown(window, { key: 'c', code: 'KeyC' });
    fireEvent.change(await screen.findByLabelText(MAIL_COMPOSE.body), {
      target: { value: 'all green' },
    });
    fireEvent.click(screen.getByRole('button', { name: MAIL_COMPOSE.send }));

    await waitFor(() => {
      expect(
        fetchCalls.some((c) => c.method === 'POST' && c.url === '/v0/city/test-city/mail'),
      ).toBe(true);
    });
    // 새 메일 창만 닫히고 뒤에 열어 둔 메일(사이드 패널)은 그대로다.
    await waitFor(() => expect(screen.queryByLabelText(MAIL_COMPOSE.subject)).toBeNull());
    expect(screen.getByLabelText(MAIL.reply)).toBeTruthy();
  });

  it('does not open a new mail with the C shortcut in read-only mode', async () => {
    renderMailPage('/mail', { readOnly: true });
    await screen.findByText('direct supervisor inbox');

    fireEvent.keyDown(window, { key: 'c', code: 'KeyC' });
    expect(screen.queryByLabelText(MAIL_COMPOSE.subject)).toBeNull();
  });

  it('lists the operator sent mail in 보낸 메일', async () => {
    renderMailPage();

    fireEvent.click(await mailBoxTab(MAIL.boxLabel('sent')));

    expect(await screen.findByText('operator sent only')).toBeTruthy();
    expect(screen.queryByText('direct supervisor inbox')).toBeNull();
  });

  it('marks unread inbox mail read through the supervisor API', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    fireEvent.click(await screen.findByRole('button', { name: MAIL.markRead }));

    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-inbox/read',
        body: undefined,
        gcRequest: 'dashboard',
      });
    });
  });

  it('marks read mail unread through the supervisor API', async () => {
    extraInboxMail.push(READ_INBOX_MAIL);
    renderMailPage();

    fireEvent.click(await screen.findByText('already read note'));
    fireEvent.click(await screen.findByRole('button', { name: MAIL.markUnread }));

    await screen.findByRole('button', { name: MAIL.markRead });
    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-read/mark-unread',
        body: undefined,
        gcRequest: 'dashboard',
      });
    });
  });

  it('marks the opened mail read and unread with the U shortcut, but not while typing (ca-ksryp)', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    const markRead = await screen.findByRole('button', { name: MAIL.markRead });
    expect(markRead.getAttribute('aria-keyshortcuts')).toBe('U');
    expect(markRead.getAttribute('title')).toBe(MAIL.markReadTitle);

    // 답장 칸에 u를 치면 글자일 뿐이다. Cmd+U도 아니다.
    fireEvent.keyDown(await screen.findByLabelText(MAIL.reply), { key: 'u', code: 'KeyU' });
    fireEvent.keyDown(window, { key: 'u', code: 'KeyU', metaKey: true });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchCalls.some((c) => c.url.endsWith('/mail-inbox/read'))).toBe(false);

    // 한글 자판(ㅕ)이어도 같은 자리 키면 읽음 표시한다.
    fireEvent.keyDown(window, { key: 'ㅕ', code: 'KeyU' });
    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-inbox/read',
        body: undefined,
        gcRequest: 'dashboard',
      });
    });

    // 한 번 더 누르면 안 읽음으로 되돌린다.
    const markUnread = await screen.findByRole('button', { name: MAIL.markUnread });
    expect(markUnread.getAttribute('title')).toBe(MAIL.markUnreadTitle);
    fireEvent.keyDown(window, { key: 'u', code: 'KeyU' });
    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-inbox/mark-unread',
        body: undefined,
        gcRequest: 'dashboard',
      });
    });
  });

  it('marks read with U after a list checkbox was clicked (a checkbox is not a typing box · ca-e9jtrp)', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    await screen.findByRole('button', { name: MAIL.markRead });
    const checkbox = screen.getByRole('checkbox', {
      name: MAIL.selectMail('direct supervisor inbox'),
    });
    checkbox.focus();
    fireEvent.keyDown(checkbox, { key: 'u', code: 'KeyU' });
    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-inbox/read',
        body: undefined,
        gcRequest: 'dashboard',
      });
    });
  });

  it('keeps the opened mail in the unread-only list after U until the panel closes (ca-e9jtrp · ca-a8i4rq)', async () => {
    renderMailPage();
    const rowBox = () =>
      screen.queryByRole('checkbox', { name: MAIL.selectMail('direct supervisor inbox') });

    // 「안 읽은 것만」으로 좁힌 뒤 연다.
    await screen.findByText('direct supervisor inbox');
    expect(await screen.findByText(MAIL.synopsisInboxUnread(2))).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: MAIL.unreadOnly }));
    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    await screen.findByRole('button', { name: MAIL.markRead });
    fireEvent.keyDown(window, { key: 'u', code: 'KeyU' });

    // 읽음으로 바뀌고 목록을 다시 읽어도(안 읽음 2개 → 1개) 열어 둔 줄은 그대로 남는다.
    await screen.findByRole('button', { name: MAIL.markUnread });
    expect(await screen.findByText(MAIL.synopsisInboxUnread(1))).toBeTruthy();
    expect(rowBox()).not.toBeNull();

    // 옆 창을 닫으면(Esc) 그때 목록에서 빠진다.
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(rowBox()).toBeNull());
  });

  it('shows the shortcut key inside the shortcut buttons without changing their names (ca-e9jtrp)', async () => {
    renderMailPage();

    const compose = await screen.findByRole('button', { name: MAIL.compose });
    expect(compose.querySelector('kbd')?.textContent).toBe('C');
    expect(compose.querySelector('kbd')?.getAttribute('aria-hidden')).toBe('true');

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    const markRead = await screen.findByRole('button', { name: MAIL.markRead });
    expect(markRead.querySelector('kbd')?.textContent).toBe('U');

    const send = screen.getByRole('button', { name: MAIL.replySend });
    expect(send.querySelector('kbd')?.textContent).toMatch(/^(⌘|Ctrl)↵$/);

    const close = screen.getByRole('button', { name: MAIL.closePanel });
    expect(close.getAttribute('aria-keyshortcuts')).toBe('Escape');
    expect(close.parentElement?.querySelector('kbd')?.textContent).toBe('Esc');
  });

  it('does not mark read with the U shortcut in read-only mode', async () => {
    renderMailPage('/mail', { readOnly: true });
    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    await screen.findByRole('button', { name: MAIL.markRead });

    fireEvent.keyDown(window, { key: 'u', code: 'KeyU' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchCalls.some((c) => c.url.endsWith('/mail-inbox/read'))).toBe(false);
  });

  it('marking read does not archive', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    fireEvent.click(await screen.findByRole('button', { name: MAIL.markRead }));

    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-inbox/read',
        body: undefined,
        gcRequest: 'dashboard',
      });
    });
    expect(fetchCalls.some((c) => c.url.endsWith('/mail-inbox/archive'))).toBe(false);
  });

  it('archives mail through the supervisor API', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    fireEvent.click(await screen.findByRole('button', { name: MAIL.archive }));

    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-inbox/archive',
        body: undefined,
        gcRequest: 'dashboard',
      });
    });
  });

  it('archives the opened mail with the A shortcut, but not while typing (ca-qtnkng)', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    const archive = await screen.findByRole('button', { name: MAIL.archive });
    expect(archive.getAttribute('aria-keyshortcuts')).toBe('A');
    expect(archive.getAttribute('title')).toBe(MAIL.archiveTitle);
    expect(archive.querySelector('kbd')?.textContent).toBe('A');

    // 답장 칸에 a를 치면 글자일 뿐이다. Cmd+A(모두 고르기)도 아니다.
    fireEvent.keyDown(await screen.findByLabelText(MAIL.reply), { key: 'a', code: 'KeyA' });
    fireEvent.keyDown(window, { key: 'a', code: 'KeyA', metaKey: true });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchCalls.some((c) => c.url.endsWith('/mail-inbox/archive'))).toBe(false);

    // 한글 자판(ㅁ)이어도 같은 자리 키면 보관한다.
    fireEvent.keyDown(window, { key: 'ㅁ', code: 'KeyA' });
    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-inbox/archive',
        body: undefined,
        gcRequest: 'dashboard',
      });
    });
  });

  it('does not archive with the A shortcut in read-only mode (ca-qtnkng)', async () => {
    renderMailPage('/mail', { readOnly: true });
    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    await screen.findByRole('button', { name: MAIL.archive });

    fireEvent.keyDown(window, { key: 'a', code: 'KeyA' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchCalls.some((c) => c.url.endsWith('/archive'))).toBe(false);
  });

  it('keeps a half-written reply when the mail is closed and opened again', async () => {
    window.localStorage.clear();
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    fireEvent.change(await screen.findByLabelText(MAIL.reply), { target: { value: '쓰던 답장' } });

    // 실수로 창을 닫았다가(Esc) 다시 연다.
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByLabelText(MAIL.reply)).toBeNull());
    fireEvent.click(await screen.findByText('direct supervisor inbox'));

    await waitFor(() =>
      expect((screen.getByLabelText(MAIL.reply) as HTMLTextAreaElement).value).toBe('쓰던 답장'),
    );
    window.localStorage.clear();
  });

  it('forwards the opened mail: 전달 opens a new mail with the original quoted', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    fireEvent.click(await screen.findByRole('button', { name: MAIL_FORWARD.button }));

    expect(((await screen.findByLabelText(MAIL_COMPOSE.subject)) as HTMLInputElement).value).toBe(
      '전달: direct supervisor inbox',
    );
    const body = (screen.getByLabelText(MAIL_COMPOSE.body) as HTMLTextAreaElement).value;
    expect(body).toContain(MAIL_FORWARD.header);
    expect(body).toContain(MAIL_FORWARD.from('mayor'));
    expect(body).toContain('inbox preview');
  });

  it('shows the asked choices as reply buttons and replies with the picked one after a confirm', async () => {
    // 결정 메일 답 버튼(ca-7hno9): 묻는 담당이 적은 선택지(reply.buttons)를 그대로 버튼으로.
    beadById.set('mail-inbox', {
      metadata: {
        'reply.buttons': JSON.stringify({
          choices: [
            { label: 'A', note: '메일 글에서 읽기', reply: 'A', recommended: false },
            { label: 'B', note: '선택지를 질문과 함께 저장', reply: 'B', recommended: true },
          ],
          quick: [
            { label: '다른 안도 보여 주세요', reply: '다른 안도 보여 주세요' },
            { label: '보류', reply: '보류' },
          ],
        }),
        'reply.gate': 'gate-1',
      },
    });
    beadById.set('gate-1', { issue_type: 'gate', status: 'open' });
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    const region = await screen.findByRole('region', { name: MAIL_REPLY_BUTTONS.region });
    const choices = within(region).getByRole('group', { name: MAIL_REPLY_BUTTONS.choices });
    expect(
      within(choices)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['A메일 글에서 읽기', `B${MAIL_REPLY_BUTTONS.recommended}선택지를 질문과 함께 저장`]);
    const quick = within(region).getByRole('group', { name: MAIL_REPLY_BUTTONS.quick });
    expect(
      within(quick)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['다른 안도 보여 주세요', '보류']);

    // 누르기만 해서는 보내지 않는다 — 한 번 확인.
    fireEvent.click(within(choices).getByRole('button', { name: /^B/ }));
    const confirm = within(region).getByRole('alertdialog', {
      name: MAIL_REPLY_BUTTONS.confirmRegion,
    });
    expect(confirm.textContent).toContain(MAIL_REPLY_BUTTONS.confirm('B'));
    expect(fetchCalls.some((c) => c.url.endsWith('/mail-inbox/reply'))).toBe(false);
    // 취소하면 확인 줄이 사라지고 보내지 않는다.
    fireEvent.click(within(confirm).getByRole('button', { name: MAIL_REPLY_BUTTONS.cancel }));
    expect(within(region).queryByRole('alertdialog')).toBeNull();

    fireEvent.click(within(quick).getByRole('button', { name: '보류' }));
    fireEvent.click(within(choices).getByRole('button', { name: /^B/ }));
    fireEvent.click(screen.getByRole('button', { name: MAIL_REPLY_BUTTONS.send }));
    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-inbox/reply',
        body: { body: 'B', notify: true, from: 'human' },
        gcRequest: 'dashboard',
      });
    });
    expect(fetchCalls.filter((c) => c.url.endsWith('/mail-inbox/reply'))).toHaveLength(1);
    await waitFor(() => expect(screen.queryByLabelText(MAIL.reply)).toBeNull());
  });

  it('keeps the Cmd+Enter reply shortcut working on a decision mail that shows reply buttons', async () => {
    // 답 버튼(#65 · ca-7hno9)과 답장 단축키(#66)가 한 메일 화면에서 함께 동작한다(ca-uoqp3).
    beadById.set('mail-inbox', {
      metadata: {
        'reply.buttons': JSON.stringify({
          choices: [{ label: 'A', reply: 'A', recommended: true }],
          quick: [{ label: '보류', reply: '보류' }],
        }),
        'reply.gate': 'gate-1',
      },
    });
    beadById.set('gate-1', { issue_type: 'gate', status: 'open' });
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    await screen.findByRole('region', { name: MAIL_REPLY_BUTTONS.region });
    const box = await screen.findByLabelText(MAIL.reply);
    fireEvent.change(box, { target: { value: 'A로 해 주세요' } });
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true });
    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-inbox/reply',
        body: { body: 'A로 해 주세요', notify: true, from: 'human' },
        gcRequest: 'dashboard',
      });
    });
    expect(fetchCalls.filter((c) => c.url.endsWith('/mail-inbox/reply'))).toHaveLength(1);
  });

  it('shows no reply buttons once the question gate is closed or the mail carries none', async () => {
    beadById.set('mail-inbox', {
      metadata: {
        'reply.buttons': JSON.stringify({ choices: [{ label: 'A', reply: 'A' }], quick: [] }),
        'reply.gate': 'gate-closed',
      },
    });
    beadById.set('gate-closed', { issue_type: 'gate', status: 'closed' });
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    await screen.findByLabelText(MAIL.reply);
    await waitFor(() =>
      expect(fetchCalls.some((c) => c.url === '/v0/city/test-city/bead/gate-closed')).toBe(true),
    );
    expect(screen.queryByRole('region', { name: MAIL_REPLY_BUTTONS.region })).toBeNull();
  });

  it('puts a follow-up approval above the previous choices and only attaches the reply there', async () => {
    threadCardMeta = {
      'inbox.workflow': 'wf-1',
      'report.version': '1',
      'report.v1': JSON.stringify({
        sections: [{ name: '지금 정할 것', text: '시안 선택', choices: [{ name: 'A', text: '문서 한 장' }] }],
      }),
    };
    beadById.set('mail-inbox', {
      metadata: {
        'reply.buttons': JSON.stringify({ choices: [{ label: '핫픽스 승인', reply: '핫픽스 승인' }], quick: [] }),
        'reply.gate': 'gate-1',
      },
    });
    beadById.set('gate-1', { issue_type: 'gate', status: 'open' });
    renderMailPage();
    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    const report = await screen.findByRole('article', { name: MAIL_REPORT.region });
    const previous = await within(report).findByRole('region', { name: '이전 질문' });
    const current = within(report).getByRole('region', { name: '정할 것' });
    expect(current.compareDocumentPosition(previous) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(current.textContent).toContain('핫픽스 승인');
    expect(within(current).getByLabelText(MAIL.reply)).toBeTruthy();
    expect(previous.textContent).toContain('문서 한 장');
    expect(within(previous).queryByLabelText(MAIL.reply)).toBeNull();
  });

  it('reads a request thread as the latest report page: turn bar, changed paragraphs in blue, choices as text, mail listed (ca-brxoax)', async () => {
    const v1 = {
      v: 1,
      change: '처음 씀',
      sections: [
        { name: '무엇이 불편했나', text: '결정 메일만 봐서는 고를 수 없었습니다.' },
        {
          name: '지금 정할 것',
          text: 'direct supervisor inbox', // 현재 질문 메일의 제목과 같은 물음
          choices: [
            { name: 'A', text: '문서 한 장', recommended: true },
            { name: 'B', text: '판마다 쌓기' },
          ],
        },
      ],
    };
    const v2 = {
      ...v1,
      v: 2,
      sections: [
        v1.sections[0],
        { name: '지금까지 정한 것', text: '보고서 한 장으로 하기로 하셨습니다.' },
        {
          ...v1.sections[1],
          choices: [...(v1.sections[1]?.choices ?? []), { name: 'C', text: '그림 보드' }],
          images: [
            '/city/.pc/mail-attachments/plan-a.png',
            '/city/.pc/mail-attachments/plan-b.png',
          ],
        },
      ],
    };
    threadCardMeta = {
      'inbox.workflow': 'wf-1',
      'report.version': '2',
      'report.v1': JSON.stringify(v1),
      'report.v2': JSON.stringify(v2),
    };
    beadById.set('mail-inbox', {
      metadata: {
        'reply.buttons': JSON.stringify({
          choices: [
            { label: 'A', reply: 'A', note: '문서 한 장', recommended: true },
            { label: 'B', reply: 'B', note: '판마다 쌓기' },
            { label: 'C', reply: 'C', note: '그림 보드' },
          ],
          quick: [{ label: '보류', reply: '보류' }],
        }),
        'reply.gate': 'gate-1',
      },
    });
    beadById.set('gate-1', { issue_type: 'gate', status: 'open' });
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    const report = await screen.findByRole('article', { name: MAIL_REPORT.region });
    // 제목은 요청 카드 제목 · 「2번째로 고쳐 씀 · 바뀐 곳 4군데」(새 칸 문단 1 + 안 C 1 + 그림 2)
    expect(within(report).getByRole('heading', { level: 2 }).textContent).toBe('direct card title');
    expect(report.textContent).toContain(MAIL_REPORT.rewritten(2));
    expect(report.textContent).toContain(MAIL_REPORT.changedCount(4));
    // 맨 위 「훈기님 차례 — …」 띠는 없음(ca-jgi5o6) — 제목이 맨 위
    expect(report.querySelector('[data-report-turn]')).toBeNull();
    expect(report.textContent).not.toContain('훈기님 차례');
    expect(report.firstElementChild?.tagName).toBe('HEADER');

    // 바뀐 문단만 파란 줄
    const changed = [...report.querySelectorAll('[data-report-changed]')].map((e) => e.textContent);
    expect(changed).toEqual(['보고서 한 장으로 하기로 하셨습니다.']);
    // 정할 것: 안은 글로 A·B·C, 그림은 있는 그대로 두 장, 답 버튼·글 칸이 그 칸 안에
    const pending = within(report).getByRole('region', { name: '정할 것' });
    expect(
      [...pending.querySelectorAll('[data-report-choice]')].map((e) =>
        e.getAttribute('data-report-choice'),
      ),
    ).toEqual(['A', 'B', 'C']);
    expect(within(pending).getAllByRole('img')).toHaveLength(2);
    expect(
      await within(pending).findByRole('region', { name: MAIL_REPLY_BUTTONS.region }),
    ).toBeTruthy();
    expect(within(pending).getByLabelText(MAIL.reply)).toBeTruthy();

    // 목록은 보이되 각 본문은 접는다. 「주고받은 메일 N통」 머리 글은 없음(ca-01zasd)
    expect(report.querySelector('details[data-report-mail]')).toBeNull();
    const mailList = within(report).getByRole('region', { name: MAIL_REPORT.mailRegion });
    expect(within(mailList).getByRole('list', { name: MAIL.threadHistory })).toBeTruthy();
    expect(within(mailList).getAllByRole('button', { expanded: false })).toHaveLength(2);
    expect(mailList.textContent).not.toContain('주고받은 메일 2통');
    expect(within(mailList).queryByRole('heading')).toBeNull();

    // 옛 판 보기는 없음(훈기님 「판 히스토리 남겨둘 필요 없음」)
    expect(within(report).queryByRole('navigation')).toBeNull();
    expect(within(report).queryByRole('button', { name: /^판 \d+$/ })).toBeNull();
  });

  it.each([false, true])('aligns on mobile reopen (PC=%s)', async (desktop) => {
    threadCardMeta = { 'inbox.workflow': 'wf-1' };
    vi.stubGlobal('matchMedia', () => ({ matches: desktop }));
    const previous = HTMLElement.prototype.scrollIntoView;
    const targets: HTMLElement[] = [];
    HTMLElement.prototype.scrollIntoView = function () {
      targets.push(this);
    };
    try {
      renderMailPage();
      for (let i = 0; i < 2; i++) {
        fireEvent.click(await screen.findByText('direct supervisor inbox'));
        const report = await screen.findByRole('article', { name: MAIL_REPORT.region });
        if (!desktop) await waitFor(() => expect(targets.at(-1)).toBe(report));
        const history = within(report).getByRole('list', { name: MAIL.threadHistory });
        fireEvent.click(within(history).getAllByRole('button', { expanded: false })[0]!);
        expect(targets.filter((el) => el === report)).toHaveLength(desktop ? 0 : 1);
        fireEvent.click(screen.getByRole('button', { name: MAIL.closePanel }));
      }
    } finally {
      HTMLElement.prototype.scrollIntoView = previous;
    }
  });

  it('builds the page from the records when no version is written: request text, scope as paragraphs, reply box below', async () => {
    threadCardMeta = {
      'inbox.workflow': 'wf-1',
      'inbox.scope': '문서 한 장 + 접기 없앰',
    };
    workflowSteps = [
      {
        id: 'st-inv',
        title: '조사',
        status: 'closed',
        issue_type: 'task',
        created_at: '2026-06-01T09:00:00Z',
        metadata: {
          'pc.root_bead_id': 'wf-1',
          'pc.step_id': 'investigate-work',
          'evidence.cause': '메일이 줄씩 쌓임',
        },
      },
    ];
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    const report = await screen.findByRole('article', { name: MAIL_REPORT.region });
    await within(report).findByText('메일이 줄씩 쌓임');
    const decided = within(report).getByRole('region', { name: '지금까지 정한 것' });
    expect([...decided.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      '문서 한 장',
      '접기 없앰',
    ]);
    // 점 목록이 아니라 문단
    expect(report.querySelector('[data-report-section] li')).toBeNull();
    // 정할 것이 없으면 답장 칸만 아래에
    expect(report.querySelector('[data-report-turn]')).toBeNull();
    const reply = within(report).getByRole('region', { name: MAIL_REPORT.replyRegion });
    expect(within(reply).getByLabelText(MAIL.reply)).toBeTruthy();
  });

  it('reads a mayor thread without a request card as the report mayor wrote: latest page, changed paragraph in blue (ca-nt6s46)', async () => {
    const v1 = {
      v: 1,
      change: '처음 씀',
      by: 'inbox.mayor',
      sections: [
        {
          name: '물어보신 것',
          text: 'mayor와 주고받은 메일이 왜 보고서로 안 나오는지 물으셨습니다.',
        },
        { name: '답', text: '보고서 화면이 질문이 있는 대화에만 보고서를 띄웠습니다.' },
      ],
    };
    const v2 = {
      ...v1,
      v: 2,
      change: '바뀐 곳: 답',
      sections: [v1.sections[0], { name: '답', text: '이제 mayor 답도 보고서로 나옵니다.' }],
    };
    threadReportHolders = [
      {
        id: 'mail-first',
        title: 'direct supervisor inbox',
        status: 'open',
        issue_type: 'message',
        created_at: '2026-06-01T09:00:00Z',
        metadata: {
          'report.thread': 'thread-direct',
          'report.version': '2',
          'report.v1': JSON.stringify(v1),
          'report.v2': JSON.stringify(v2),
        },
      },
    ];
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    const report = await screen.findByRole('article', { name: MAIL_REPORT.region });
    // 제목은 대화 제목 · 최신 판(2번째로 고쳐 씀) · 바뀐 문단만 파란 줄
    expect(within(report).getByRole('heading', { level: 2 }).textContent).toBe(
      'direct supervisor inbox',
    );
    expect(report.textContent).toContain(MAIL_REPORT.rewritten(2));
    expect(within(report).getByRole('region', { name: '물어보신 것' })).toBeTruthy();
    const changed = [...report.querySelectorAll('[data-report-changed]')].map((e) => e.textContent);
    expect(changed).toEqual(['이제 mayor 답도 보고서로 나옵니다.']);
    // 주고받은 메일은 보고서 아래 목록 · 답장 칸도 그대로
    expect(within(report).getByRole('region', { name: MAIL_REPORT.mailRegion })).toBeTruthy();
    const reply = within(report).getByRole('region', { name: MAIL_REPORT.replyRegion });
    expect(within(reply).getByLabelText(MAIL.reply)).toBeTruthy();
    expect(
      fetchCalls.some((c) => decodeURIComponent(c.url).includes('report.thread=thread-direct')),
    ).toBe(true);
  });

  it('keeps the plain conversation for a thread whose card is not a request card', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    await screen.findByRole('link', { name: /tc-42 direct card title/ });
    expect(screen.queryByRole('article', { name: MAIL_REPORT.region })).toBeNull();
    expect(screen.getByRole('list', { name: MAIL.threadHistory })).toBeTruthy();
  });

  it('sends the forward with Cmd+Enter even when the cursor is not in a text box (ca-0gata1)', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    fireEvent.click(await screen.findByRole('button', { name: MAIL_FORWARD.button }));
    await screen.findByLabelText(MAIL_COMPOSE.body);
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: MAIL_COMPOSE.send }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );

    // 전달 창을 열자마자(커서가 어느 칸에도 없음) Cmd+Enter.
    fireEvent.keyDown(document.body, { key: 'Enter', metaKey: true });
    await waitFor(() => {
      expect(
        fetchCalls.filter((c) => c.method === 'POST' && c.url === '/v0/city/test-city/mail'),
      ).toHaveLength(1);
    });
    // 뒤에 열린 메일의 답장으로는 보내지 않는다.
    expect(fetchCalls.some((c) => c.url.endsWith('/mail-inbox/reply'))).toBe(false);
  });

  it('sends the written reply with Cmd+Enter when the cursor is outside the reply box (ca-0gata1)', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    // 빈 답장이면 칸 밖에서 눌러도 보내지 않는다.
    fireEvent.keyDown(document.body, { key: 'Enter', metaKey: true });
    fireEvent.change(await screen.findByLabelText(MAIL.reply), { target: { value: '확인' } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetchCalls.some((c) => c.url.endsWith('/mail-inbox/reply'))).toBe(false);

    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true });
    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-inbox/reply',
        body: { body: '확인', notify: true, from: 'human' },
        gcRequest: 'dashboard',
      });
    });
    expect(fetchCalls.filter((c) => c.url.endsWith('/mail-inbox/reply'))).toHaveLength(1);
  });

  it('replies to a thread through the supervisor API as the operator', async () => {
    renderMailPage();

    await screen.findByText('direct supervisor inbox');
    // 「안 읽은 것만」 on, so the answered mail visibly leaves the list.
    fireEvent.click(screen.getByRole('switch', { name: MAIL.unreadOnly }));
    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    fireEvent.change(await screen.findByLabelText(MAIL.reply), {
      target: { value: 'got it' },
    });
    fireEvent.click(await screen.findByRole('button', { name: MAIL.replySend }));

    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-inbox/reply',
        // notify: the agent that asked gets its turn (pc mail reply --notify).
        body: {
          body: 'got it',
          notify: true,
          from: 'human',
        },
        gcRequest: 'dashboard',
      });
    });
    // The answered original is marked read — never archived (archive closes
    // a message for good; Gas City mail clears what was read with mark-read)…
    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-inbox/read',
        body: undefined,
        gcRequest: 'dashboard',
      });
    });
    expect(fetchCalls.some((c) => c.url.endsWith('/mail-inbox/archive'))).toBe(false);
    // …and it leaves the unread-only list, and the opened pane closes
    // so the operator is back on the mail list after sending.
    await waitFor(() => expect(screen.queryByLabelText(MAIL.reply)).toBeNull());
    await waitFor(() => {
      expect(
        screen.queryByRole('checkbox', { name: MAIL.selectMail('direct supervisor inbox') }),
      ).toBeNull();
    });
    expect(screen.getByText('already answered question')).toBeTruthy();
  });

  it('sends the reply with Cmd+Enter (Ctrl+Enter on Windows), not while Hangul is composing', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    const box = await screen.findByLabelText(MAIL.reply);

    // 빈 답장은 보내지 않는다(버튼이 꺼진 것과 같음).
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true });
    fireEvent.change(box, { target: { value: '네 알겠어요' } });
    // 한글 조합 중 Enter, 그냥 Enter(줄바꿈)는 보내지 않는다.
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true, isComposing: true });
    fireEvent.keyDown(box, { key: 'Enter' });
    // 보내기는 비동기라 한 번 기다린 뒤 아무것도 안 나갔는지 본다.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetchCalls.some((c) => c.url.endsWith('/mail-inbox/reply'))).toBe(false);

    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true });
    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-inbox/reply',
        body: { body: '네 알겠어요', notify: true, from: 'human' },
        gcRequest: 'dashboard',
      });
    });
    expect(fetchCalls.filter((c) => c.url.endsWith('/mail-inbox/reply'))).toHaveLength(1);
  });

  it('sends the reply once the Hangul syllable is composed when Cmd+Enter comes mid-composition (ca-6q7js)', async () => {
    renderMailPage();

    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    const box = await screen.findByLabelText(MAIL.reply);
    fireEvent.change(box, { target: { value: '네 알겠어' } });
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true, isComposing: true, keyCode: 229 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetchCalls.some((c) => c.url.endsWith('/mail-inbox/reply'))).toBe(false);

    fireEvent.change(box, { target: { value: '네 알겠어요' } });
    fireEvent.compositionEnd(box);
    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-inbox/reply',
        body: { body: '네 알겠어요', notify: true, from: 'human' },
        gcRequest: 'dashboard',
      });
    });
    expect(fetchCalls.filter((c) => c.url.endsWith('/mail-inbox/reply'))).toHaveLength(1);
  });

  it('disables Compose and surfaces a read-only affordance in read-only mode', async () => {
    renderMailPage('/mail', { readOnly: true });

    await screen.findByText('direct supervisor inbox');

    const compose = screen.getByRole('button', { name: MAIL.compose }) as HTMLButtonElement;
    expect(compose.disabled).toBe(true);
    expect(compose.getAttribute('title')).toBe(READ_ONLY_CONTROL_TITLE);
    // The affordance carries words, not just a dimmed control (DESIGN.md §States).
    // 배지 글자는 ReadOnlyContext 쪽 소관이라 한국어화 전후 둘 다 받는다.
    expect(screen.getByText(READ_ONLY_BADGE_TEXT)).toBeTruthy();
  });

  it('disables the thread mark/archive/reply actions in read-only mode', async () => {
    renderMailPage('/mail', { readOnly: true });

    fireEvent.click(await screen.findByText('direct supervisor inbox'));

    expect(
      (await screen.findByRole('button', { name: MAIL.markRead })) as HTMLButtonElement,
    ).toHaveProperty('disabled', true);
    expect((screen.getByRole('button', { name: MAIL.archive }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(
      (screen.getByRole('button', { name: MAIL.replySend }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('keeps Compose active when the dashboard is writable', async () => {
    renderMailPage();

    await screen.findByText('direct supervisor inbox');

    expect((screen.getByRole('button', { name: MAIL.compose }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect(screen.queryByText(READ_ONLY_BADGE_TEXT)).toBeNull();
  });

  it('marks attention mail rows without filtering out non-attention mail', async () => {
    render(
      <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <NowProvider intervalMs={1_000_000}>
          <AttentionProvider
            contributors={[
              contributor('mail', [
                {
                  id: 'mail:mail-inbox:unread',
                  domain: 'mail',
                  severity: 'attention',
                  title: 'direct supervisor inbox',
                },
              ]),
            ]}
          >
            <MailPage />
          </AttentionProvider>
        </NowProvider>
      </MemoryRouter>,
    );

    const inboxRow = (await screen.findByText('direct supervisor inbox')).closest('tr');
    expect(inboxRow?.getAttribute('data-attention-severity')).toBe('attention');
    expect(screen.queryByText('operator sent only')).toBeNull();
  });

  it('marks attention messages inside an opened thread', async () => {
    render(
      <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <NowProvider intervalMs={1_000_000}>
          <AttentionProvider
            contributors={[
              contributor('mail', [
                {
                  id: 'mail:thread-old:unread',
                  domain: 'mail',
                  severity: 'attention',
                  title: 'direct supervisor inbox',
                },
              ]),
            ]}
          >
            <MailPage />
          </AttentionProvider>
        </NowProvider>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByText('direct supervisor inbox'));

    // Folded, the earlier mail still carries its attention mark; opened, so does the mail.
    const folded = await screen.findByRole('button', { name: MAIL.expandMessage('mayor') });
    expect(folded.getAttribute('data-attention-severity')).toBe('attention');
    fireEvent.click(folded);
    const threadArticle = (await screen.findByText('oldest in thread')).closest('article');
    expect(threadArticle?.getAttribute('data-attention-severity')).toBe('attention');
  });
});

describe('MailPage agent names without the pack prefix', () => {
  beforeEach(() => {
    extraInboxMail.push({
      id: 'mail-pool-session',
      from: 'ca-wisp-6ild0',
      to: 'human',
      subject: 'review finished',
      body: 'pool session preview',
      created_at: '2026-06-01T10:03:00Z',
      thread_id: 'thread-pool-session',
    });
  });

  it('shows a pool session sender as its template without the pack prefix, the full name on hover', async () => {
    renderMailPage('/mail', { agentNames: true });

    await screen.findByText('review finished');
    const senders = await screen.findAllByText('reviewer');
    const sender = senders.find((el) => el.getAttribute('title')?.includes('ca-wisp-6ild0'));
    expect(sender?.getAttribute('title')).toBe('inbox.reviewer (ca-wisp-6ild0)');
    expect(screen.queryByText('ca-wisp-6ild0')).toBeNull();
  });

  it('finds mail by the shown sender name', async () => {
    renderMailPage('/mail', { agentNames: true });

    await screen.findAllByText('reviewer');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'reviewer' } });
    await waitFor(() => expect(screen.queryByText('direct supervisor inbox')).toBeNull());
    expect(screen.getByText('review finished')).toBeTruthy();
  });
});

describe('MailPage bulk read-state selection (plasmacity-dashboard-mp3g)', () => {
  it('select-all selects the whole visible set, and rows toggle independently', async () => {
    renderMailPage();
    await screen.findByText('direct supervisor inbox');

    const selectAll = screen.getByRole('checkbox', { name: MAIL.selectAllAria });
    fireEvent.click(selectAll);
    // Default 「전체」 view: every inbox row (escalation, polecat firehose, answered) selected.
    expect(screen.getByText(MAIL.selected(3))).toBeTruthy();

    fireEvent.click(selectAll);
    expect(screen.queryByText(/개 고름/)).toBeNull();

    fireEvent.click(
      screen.getByRole('checkbox', { name: MAIL.selectMail('direct supervisor inbox') }),
    );
    expect(screen.getByText(MAIL.selected(1))).toBeTruthy();
    // Toggling a row checkbox must not open the thread panel (no Reply field).
    expect(screen.queryByLabelText(MAIL.reply)).toBeNull();
  });

  it('bulk-marks the selected inbox mail read through the supervisor API', async () => {
    renderMailPage();
    await screen.findByText('direct supervisor inbox');

    fireEvent.click(screen.getByRole('checkbox', { name: MAIL.selectAllAria }));
    fireEvent.click(screen.getByRole('button', { name: MAIL.markRead }));

    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-inbox/read',
        body: undefined,
        gcRequest: 'dashboard',
      });
    });
    expect(fetchCalls).toContainEqual({
      method: 'POST',
      url: '/v0/city/test-city/mail/mail-firehose/read',
      body: undefined,
      gcRequest: 'dashboard',
    });
  });

  it('bulk-marks the selected read mail unread, skipping already-unread rows (no second mark)', async () => {
    extraInboxMail.push(READ_INBOX_MAIL);
    renderMailPage();
    await screen.findByText('already read note');

    fireEvent.click(screen.getByRole('checkbox', { name: MAIL.selectAllAria }));
    fireEvent.click(screen.getByRole('button', { name: MAIL.markUnread }));

    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-read/mark-unread',
        body: undefined,
        gcRequest: 'dashboard',
      });
    });
    // mail-inbox / mail-answered are already unread — bulk mark-unread must not
    // re-issue redundant writes for them.
    expect(fetchCalls.some((c) => c.url === '/v0/city/test-city/mail/mail-inbox/mark-unread')).toBe(
      false,
    );
    expect(
      fetchCalls.some((c) => c.url === '/v0/city/test-city/mail/mail-answered/mark-unread'),
    ).toBe(false);
  });

  it('updates the unread count after a bulk mark-read (same selector as the nav badge)', async () => {
    renderMailPage();
    await screen.findByText('안 읽음 2개.');

    fireEvent.click(screen.getByRole('checkbox', { name: MAIL.selectAllAria }));
    fireEvent.click(screen.getByRole('button', { name: MAIL.markRead }));

    // After the unread rows are marked read, the re-fetched mailbox has
    // nothing unread left.
    expect(await screen.findByText(MAIL.synopsisInboxNoneUnread)).toBeTruthy();
  });

  it('offers no bulk selection in the sent box, which has no read-state concept', async () => {
    renderMailPage();
    fireEvent.click(await screen.findByRole('button', { name: MAIL.boxLabel('sent') }));
    await waitFor(() => {
      expect(screen.queryByRole('checkbox', { name: MAIL.selectAllAria })).toBeNull();
    });
  });

  it('disables the bulk mark actions in read-only mode', async () => {
    renderMailPage('/mail', { readOnly: true });
    await screen.findByText('direct supervisor inbox');

    fireEvent.click(screen.getByRole('checkbox', { name: MAIL.selectAllAria }));
    expect(
      (screen.getByRole('button', { name: MAIL.markRead }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole('button', { name: MAIL.markUnread }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe('MailPage 끝 메일만 고르기·묶어서 보관 (ca-9tahz5 B안)', () => {
  function pushClosingMail() {
    extraInboxMail.push(
      {
        id: 'mail-done',
        from: 'mayor',
        to: 'human',
        subject: '[완료] done report',
        created_at: '2026-06-01T09:40:00Z',
        thread_id: 'thread-done',
      },
      {
        id: 'mail-closed',
        from: 'intake',
        to: 'human',
        subject: 'Re: [닫음] duplicate request',
        created_at: '2026-06-01T09:41:00Z',
        thread_id: 'thread-closed',
      },
      {
        id: 'mail-notice',
        from: 'mayor',
        to: 'human',
        subject: '[알림] heads up',
        created_at: '2026-06-01T09:42:00Z',
        thread_id: 'thread-notice',
      },
    );
  }
  const checkbox = (subject: string) =>
    screen.getByRole('checkbox', { name: MAIL.selectMail(subject) }) as HTMLInputElement;

  it('selects only the [완료]·[닫음] rows, replacing the selection', async () => {
    pushClosingMail();
    renderMailPage();
    await screen.findByText('[완료] done report');

    fireEvent.click(checkbox('direct supervisor inbox'));
    const pick = screen.getByRole('checkbox', { name: MAIL.selectClosingAria }) as HTMLInputElement;
    expect(pick.closest('label')?.textContent).toBe(MAIL.selectClosing(2));
    expect(pick.checked).toBe(false);
    fireEvent.click(pick);
    expect(pick.checked).toBe(true);

    expect(screen.getByText(MAIL.selected(2))).toBeTruthy();
    expect(checkbox('[완료] done report').checked).toBe(true);
    expect(checkbox('Re: [닫음] duplicate request').checked).toBe(true);
    expect(checkbox('[알림] heads up').checked).toBe(false);
    expect(checkbox('direct supervisor inbox').checked).toBe(false);
  });

  it('is a checkbox like 모두 고르기: unticking clears, changing the pick unticks it (ca-cg84hm)', async () => {
    pushClosingMail();
    renderMailPage();
    await screen.findByText('[완료] done report');

    const pick = screen.getByRole('checkbox', { name: MAIL.selectClosingAria }) as HTMLInputElement;
    fireEvent.click(pick);
    expect(pick.checked).toBe(true);

    // Adding another row makes the selection more than the closing mail: no tick.
    fireEvent.click(checkbox('[알림] heads up'));
    expect(pick.checked).toBe(false);
    fireEvent.click(checkbox('[알림] heads up'));
    expect(pick.checked).toBe(true);

    fireEvent.click(pick);
    expect(pick.checked).toBe(false);
    expect(checkbox('[완료] done report').checked).toBe(false);
    expect(checkbox('Re: [닫음] duplicate request').checked).toBe(false);
    expect(screen.queryByText(/개 고름/)).toBeNull();
  });

  it('hides the closing pick when no row is [완료]·[닫음]', async () => {
    renderMailPage();
    await screen.findByText('direct supervisor inbox');
    expect(screen.queryByRole('checkbox', { name: MAIL.selectClosingAria })).toBeNull();
  });

  it('archives the selected conversations after one more confirm', async () => {
    pushClosingMail();
    renderMailPage();
    await screen.findByText('[완료] done report');

    fireEvent.click(screen.getByRole('checkbox', { name: MAIL.selectClosingAria }));
    fireEvent.click(screen.getByRole('button', { name: MAIL.bulkArchive }));
    // Archive cannot be undone: nothing is written before the confirm.
    expect(screen.getByText(MAIL.bulkArchiveConfirm(2))).toBeTruthy();
    expect(fetchCalls.some((c) => c.url.endsWith('/archive'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: MAIL.bulkArchiveConfirmYes }));
    await waitFor(() => {
      expect(fetchCalls).toContainEqual({
        method: 'POST',
        url: '/v0/city/test-city/mail/mail-done/archive',
        body: undefined,
        gcRequest: 'dashboard',
      });
    });
    expect(fetchCalls).toContainEqual({
      method: 'POST',
      url: '/v0/city/test-city/mail/mail-closed/archive',
      body: undefined,
      gcRequest: 'dashboard',
    });
    const archivedUrls = fetchCalls.filter((c) => c.url.endsWith('/archive')).map((c) => c.url);
    expect(archivedUrls).toHaveLength(2);
    await waitFor(() => expect(screen.queryByText('[완료] done report')).toBeNull());
    expect(screen.getByText('[알림] heads up')).toBeTruthy();
    expect(screen.queryByText(/개 고름/)).toBeNull();
  });

  it('cancel leaves the mail where it is', async () => {
    pushClosingMail();
    renderMailPage();
    await screen.findByText('[완료] done report');

    fireEvent.click(screen.getByRole('checkbox', { name: MAIL.selectClosingAria }));
    fireEvent.click(screen.getByRole('button', { name: MAIL.bulkArchive }));
    fireEvent.click(screen.getByRole('button', { name: MAIL.bulkArchiveCancel }));

    expect(screen.queryByText(MAIL.bulkArchiveConfirm(2))).toBeNull();
    expect(screen.getByText(MAIL.selected(2))).toBeTruthy();
    expect(fetchCalls.some((c) => c.url.endsWith('/archive'))).toBe(false);
  });

  it('disables bulk archive in read-only mode', async () => {
    pushClosingMail();
    renderMailPage('/mail', { readOnly: true });
    await screen.findByText('[완료] done report');

    fireEvent.click(screen.getByRole('checkbox', { name: MAIL.selectClosingAria }));
    expect(
      (screen.getByRole('button', { name: MAIL.bulkArchive }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe('MailPage conversation urgency and topic tags (plasmacity ca-b69dn)', () => {
  it('bands the list by urgency, urgent on top and 낮음 folded', async () => {
    threadAttrs.set('thread-firehose', { priority: 'urgent' });
    threadAttrs.set('thread-answered', { priority: 'low' });
    renderMailPage();
    await screen.findByText('direct supervisor inbox');
    const urgent = await screen.findByRole('button', { name: /긴급\s*1$/ });
    const normal = screen.getByRole('button', { name: /보통\s*\d+$/ });
    expect(urgent.compareDocumentPosition(normal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await screen.findByText('worker firehose noise');
    // 낮음 band is folded: its row is not shown until the band is opened.
    expect(screen.queryByText('already answered question')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /낮음\s*1/ }));
    expect(await screen.findByText('already answered question')).toBeTruthy();
  });

  it('changes a conversation urgency from the row menu and offers 되돌리기', async () => {
    renderMailPage();
    await screen.findByText('direct supervisor inbox');
    fireEvent.click(
      screen.getAllByRole('button', { name: MAIL_PRIORITY.buttonTitle('normal') })[0]!,
    );
    const menu = await screen.findByRole('menu', { name: MAIL_PRIORITY.menuLabel });
    expect(within(menu).getByText(MAIL_PRIORITY.appliesTo(1))).toBeTruthy();
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: /긴급/ }));
    await waitFor(() => expect(threadAttrs.get('thread-direct')?.priority).toBe('urgent'));
    const post = fetchCalls.find(
      (c) => c.url === '/v0/city/test-city/mail/thread-attrs' && c.method === 'POST',
    );
    expect(post?.body).toEqual({ thread: 'thread-direct', priority: 'urgent' });
    expect(post?.gcRequest).not.toBeNull();
    const toast = await screen.findByRole('status');
    expect(within(toast).getByText(MAIL_PRIORITY.moved('urgent', 1))).toBeTruthy();
    // ⌘Z puts it back.
    fireEvent.keyDown(window, { key: 'z', code: 'KeyZ', metaKey: true });
    await waitFor(() => expect(threadAttrs.get('thread-direct')?.priority).toBe(''));
  });

  it('opens the urgency menu with P on the row under the mouse and picks with a digit', async () => {
    renderMailPage();
    const subject = await screen.findByText('direct supervisor inbox');
    fireEvent.mouseEnter(subject.closest('tr')!);
    fireEvent.keyDown(window, { key: 'ㅔ', code: 'KeyP' });
    const menu = await screen.findByRole('menu', { name: MAIL_PRIORITY.menuLabel });
    fireEvent.keyDown(menu, { key: '2' });
    await waitFor(() => expect(threadAttrs.get('thread-direct')?.priority).toBe('high'));
  });

  it('shows urgency and tags under the opened subject; tags are added, created and removed there', async () => {
    threadAttrs.set('thread-direct', { tags: ['배포'], auto_tags: ['배포'], auto_tagged: true });
    threadAttrs.set('thread-other', { tags: ['메일 화면'] });
    renderMailPage();
    fireEvent.click(await screen.findByText('direct supervisor inbox'));
    const bar = await screen.findByTestId('mail-thread-attrs');
    expect(within(bar).getByText(MAIL_PRIORITY.field)).toBeTruthy();
    expect(within(bar).getByText('배포')).toBeTruthy();
    // ＋ 태그 → pick an existing tag.
    fireEvent.click(within(bar).getByRole('button', { name: /＋ 태그/ }));
    const picker = await screen.findByRole('dialog', { name: MAIL_TAGS.pickerLabel });
    fireEvent.click(within(picker).getByRole('option', { name: /메일 화면/ }));
    await waitFor(() => expect(threadAttrs.get('thread-direct')?.tags).toContain('메일 화면'));
    // Type a new name → 새 태그 만들기.
    fireEvent.change(within(picker).getByLabelText(MAIL_TAGS.search), {
      target: { value: '첨부' },
    });
    fireEvent.click(within(picker).getByRole('option', { name: MAIL_TAGS.create('첨부') }));
    await waitFor(() => expect(threadAttrs.get('thread-direct')?.tags).toContain('첨부'));
    // × removes.
    fireEvent.click(within(bar).getByRole('button', { name: MAIL_TAGS.remove('배포') }));
    await waitFor(() => expect(threadAttrs.get('thread-direct')?.tags).not.toContain('배포'));
  });

  it('filters the list to one topic when a row tag is clicked', async () => {
    threadAttrs.set('thread-direct', { tags: ['배포'] });
    renderMailPage();
    await screen.findByText('direct supervisor inbox');
    await screen.findByText('worker firehose noise');
    fireEvent.click(await screen.findByRole('button', { name: MAIL_TAGS.filterBy('배포') }));
    await waitFor(() => expect(screen.queryByText('worker firehose noise')).toBeNull());
    expect(screen.getByText('direct supervisor inbox')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: MAIL_TAGS.clearFilter }));
    expect(await screen.findByText('worker firehose noise')).toBeTruthy();
  });

  it('asks for automatic topic tags for conversations on screen', async () => {
    renderMailPage();
    await screen.findByText('direct supervisor inbox');
    await waitFor(() =>
      expect(fetchCalls.some((c) => c.url === '/v0/city/test-city/mail/thread-attrs/autotag')).toBe(
        true,
      ),
    );
    const call = fetchCalls.find((c) => c.url === '/v0/city/test-city/mail/thread-attrs/autotag');
    expect((call?.body as { threads: string[] }).threads).toContain('thread-direct');
  });

  it('time view keeps the plain list without urgency bands', async () => {
    threadAttrs.set('thread-direct', { priority: 'urgent' });
    renderMailPage();
    await screen.findByText('direct supervisor inbox');
    expect(screen.getByRole('button', { name: /긴급\s*1/ })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(MAIL_PRIORITY.view), { target: { value: 'time' } });
    await waitFor(() => expect(screen.queryByRole('button', { name: /긴급\s*1/ })).toBeNull());
    expect(window.localStorage.getItem('mail:view-mode')).toBe('time');
  });

  it('gives a new mail its urgency and tags after sending', async () => {
    renderMailPage();
    await screen.findByText('direct supervisor inbox');
    fireEvent.click(screen.getByRole('button', { name: MAIL.compose }));
    const area = await screen.findByTestId('compose-thread-attrs');
    fireEvent.click(
      within(area).getByRole('button', { name: MAIL_PRIORITY.buttonTitle('normal') }),
    );
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /높음/ }));
    fireEvent.click(within(area).getByRole('button', { name: /＋ 태그/ }));
    const picker = await screen.findByRole('dialog', { name: MAIL_TAGS.pickerLabel });
    fireEvent.change(within(picker).getByLabelText(MAIL_TAGS.search), {
      target: { value: '배포' },
    });
    fireEvent.click(within(picker).getByRole('option', { name: MAIL_TAGS.create('배포') }));
    // 받는 사람은 새 메일을 열면 골라져 있는 mayor(ca-0fpck · 직접 입력 없이 칩 그대로 · ca-oh1ip3).
    fireEvent.change(screen.getByLabelText(MAIL_COMPOSE.body), { target: { value: 'all green' } });
    fireEvent.click(screen.getByRole('button', { name: MAIL_COMPOSE.send }));
    await waitFor(() =>
      expect(threadAttrs.get('thread-new')).toEqual({ priority: 'high', tags: ['배포'] }),
    );
  });
});

describe('MailPage default order inside an urgency band (ca-q7a44b)', () => {
  beforeEach(() => {
    // Newest first by time: 완료 → 알림 → 조사 결과 → Re: 질문 → 결정(oldest).
    extraInboxMail.push(
      {
        id: 'k-done',
        subject: '[완료] done report',
        created_at: '2026-06-01T12:05:00Z',
        thread_id: 'k-done',
      },
      {
        id: 'k-note',
        subject: '[알림] heads up',
        created_at: '2026-06-01T12:04:00Z',
        thread_id: 'k-note',
      },
      {
        id: 'k-find',
        subject: '[조사 결과] findings',
        created_at: '2026-06-01T12:03:00Z',
        thread_id: 'k-find',
      },
      {
        id: 'k-ask',
        subject: 'Re: [질문] which repo',
        created_at: '2026-06-01T12:02:00Z',
        thread_id: 'k-ask',
      },
      {
        id: 'k-dec',
        subject: '[결정] pick a design',
        created_at: '2026-06-01T12:01:00Z',
        thread_id: 'k-dec',
      },
    );
  });

  const order = [
    '[결정] pick a design',
    'Re: [질문] which repo',
    '[조사 결과] findings',
    '[알림] heads up',
    '[완료] done report',
  ];
  const rowIndexOf = (subject: string) =>
    screen.getAllByRole('row').findIndex((r) => within(r).queryByText(subject) !== null);

  it('puts 결정 on top and 완료 at the bottom of the band; 「시간」 header switches to newest first', async () => {
    renderMailPage();
    await screen.findByText('[완료] done report');
    const kindOrder = order.map(rowIndexOf);
    expect(kindOrder.every((i) => i >= 0)).toBe(true);
    expect([...kindOrder].sort((a, b) => a - b)).toEqual(kindOrder);
    // 완료 sits below every other row of the band (fixture mail without a kind too).
    expect(rowIndexOf('[완료] done report')).toBe(screen.getAllByRole('row').length - 1);

    fireEvent.click(screen.getByRole('button', { name: MAIL.colWhen }));
    const timeOrder = [...order].reverse().map(rowIndexOf);
    expect([...timeOrder].sort((a, b) => a - b)).toEqual(timeOrder);
  });

  it('시간순 view stays newest first', async () => {
    window.localStorage.setItem('mail:view-mode', 'time');
    renderMailPage();
    await screen.findByText('[완료] done report');
    const timeOrder = [...order].reverse().map(rowIndexOf);
    expect([...timeOrder].sort((a, b) => a - b)).toEqual(timeOrder);
  });
});

/** A mailbox tab — 「전체」 is also a read-state chip, which carries aria-pressed. */
async function mailBoxTab(name: string): Promise<HTMLElement> {
  const buttons = await screen.findAllByRole('button', { name });
  const tab = buttons.find((b) => !b.hasAttribute('aria-pressed'));
  if (tab === undefined) throw new Error(`mailbox tab ${name} not found`);
  return tab;
}

/** A read mail to the operator, for the read-state tests in 받은 메일. */
const READ_INBOX_MAIL = {
  id: 'mail-read',
  from: 'mayor',
  to: 'human',
  subject: 'already read note',
  read: true,
  created_at: '2026-06-01T09:50:00Z',
  thread_id: 'thread-read',
};

function renderMailPage(
  initialEntry = '/mail',
  options: { readOnly?: boolean; agentNames?: boolean } = {},
) {
  const page = (
    <NowProvider intervalMs={1_000_000}>
      <ReadOnlyProvider readOnly={options.readOnly ?? false}>
        <MailPage />
      </ReadOnlyProvider>
    </NowProvider>
  );
  render(
    <MemoryRouter
      initialEntries={[initialEntry]}
      future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
    >
      {options.agentNames === true ? (
        <AgentNamesProvider
          fetchBook={async () =>
            buildAgentNameBook(
              [
                { name: 'inbox.mayor', pack: 'inbox' },
                { name: 'inbox.reviewer-1', pool: 'inbox.reviewer', pack: 'inbox' },
              ],
              [{ id: 'ca-wisp-6ild0', template: 'inbox.reviewer' }],
            )
          }
        >
          {page}
        </AgentNamesProvider>
      ) : (
        page
      )}
    </MemoryRouter>,
  );
}

function contributor(
  domain: 'mail',
  items: ReturnType<AttentionContributor['getItems']>,
): AttentionContributor {
  return {
    id: `${domain}:test`,
    domain,
    getItems: () => items,
  };
}
