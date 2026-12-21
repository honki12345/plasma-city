import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SupervisorApiError,
  resetSupervisorApiForTests,
  setSupervisorApiForTests,
  type SupervisorApi,
} from './client';
import {
  answeredMailIds,
  fetchSupervisorMailThread,
  listSupervisorMail,
  type MailOperatorIdentity,
  type SupervisorMailItem,
} from './mailReads';

// Test operator identity: display alias maps to the pc wire alias for mailbox
// filtering (plasmacity-dashboard-bhvn). Mirrors the production operator config.
const operator: MailOperatorIdentity = {
  operatorAlias: 'stephanie',
  operatorWireAlias: 'human',
};

const baseApi: SupervisorApi = {
  baseUrl: '/pc-supervisor',
  health: vi.fn(),
  cityHealth: vi.fn(),
  cityStatus: vi.fn(),
  cityUsage: vi.fn(),
  runCensus: vi.fn(),
  listCities: vi.fn(),
  listAgents: vi.fn(),
  agentModels: vi.fn(),
  setAgentModel: vi.fn(),
  listRigs: vi.fn(),
  listBeads: vi.fn(),
  listEvents: vi.fn(),
  getBead: vi.fn(),
  createBead: vi.fn(),
  updateBead: vi.fn(),
  closeBead: vi.fn(),
  beadComments: vi.fn(),
  reviewBead: vi.fn(),
  workflowRules: vi.fn(),
  packTabs: vi.fn(),
  packTab: vi.fn(),
  packTabDocumentUrl: vi.fn(),
  sling: vi.fn(),
  formulaFeed: vi.fn(),
  listMail: vi.fn(),
  markMailRead: vi.fn(),
  markMailUnread: vi.fn(),
  archiveMail: vi.fn(),
  replyMail: vi.fn(),
  mailThreadAttrs: vi.fn(),
  updateMailThreadAttrs: vi.fn(),
  autoTagMailThreads: vi.fn(),
  sendMail: vi.fn(),
  mailThread: vi.fn(),
  cityEventStreamUrl: vi.fn(),
  sessionStreamUrl: vi.fn(),
  listSessions: vi.fn(),
  sessionPending: vi.fn(),
  respondSession: vi.fn(),
  sessionTranscript: vi.fn(),
  workflowRun: vi.fn(),
  formulaDetail: vi.fn(),
  mutationHeaders: () => ({ 'X-GC-Request': 'dashboard' }),
};

describe('supervisor mail reads', () => {
  afterEach(() => {
    resetSupervisorApiForTests();
  });

  it('filters the operator inbox using the supervisor wire alias while preserving Message objects', async () => {
    const listMail = vi.fn(async () => ({
      items: [
        mail({ id: 'a', from: 'mayor', to: 'human', subject: 'operator inbox' }),
        mail({ id: 'b', from: 'mechanic', to: 'mayor', subject: 'someone else' }),
        mail({ id: 'c', from: 'human', to: 'mechanic', subject: 'operator sent' }),
      ],
      total: 3,
    }));
    setSupervisorApiForTests({ ...baseApi, listMail });

    const result = await listSupervisorMail('inbox', 'stephanie', operator);

    expect(listMail).toHaveBeenCalledWith('test-city', { limit: 100 });
    expect(result.items.map((m) => m.id)).toEqual(['a']);
    expect(result.items[0]).toMatchObject({ to: 'human', subject: 'operator inbox' });
    expect(result.upstream_total).toBe(3);
  });

  it('reads the archive box from status=archived scoped to the viewed mailbox, every row marked archived (ca-a8i4rq)', async () => {
    const listMail = vi.fn(async () => ({
      items: [
        mail({
          id: 'old',
          from: 'mayor',
          to: 'human',
          subject: 'older',
          created_at: '2026-06-01T09:00:00Z',
        }),
        mail({
          id: 'new',
          from: 'reviewer',
          to: 'human',
          subject: 'newer',
          created_at: '2026-06-01T10:00:00Z',
          archived: true,
        }),
      ],
      total: 2,
    }));
    setSupervisorApiForTests({ ...baseApi, listMail });

    const result = await listSupervisorMail('archived', 'stephanie', operator);

    expect(listMail).toHaveBeenCalledTimes(1);
    expect(listMail).toHaveBeenCalledWith('test-city', {
      limit: 100,
      status: 'archived',
      agent: 'human',
    });
    expect(result.items.map((m) => m.id)).toEqual(['new', 'old']);
    expect(result.items.every((m) => m.archived === true)).toBe(true);
    expect(result.answered_ids).toBeUndefined();
  });

  it('passes an explicit supervisor mail history depth through the generated query', async () => {
    const listMail = vi.fn(async () => ({
      items: [mail({ id: 'a', from: 'mayor', to: 'human', subject: 'operator inbox' })],
      total: 1,
    }));
    setSupervisorApiForTests({ ...baseApi, listMail });

    await listSupervisorMail('inbox', 'stephanie', operator, 1000);

    expect(listMail).toHaveBeenCalledWith('test-city', { limit: 1000 });
  });

  it('filters fetched supervisor mail by a typed clock window after mailbox projection', async () => {
    const listMail = vi.fn(async () => ({
      items: [
        mail({
          id: 'recent-inbox',
          from: 'mayor',
          to: 'human',
          created_at: '2026-06-01T10:00:00.000Z',
        }),
        mail({
          id: 'old-inbox',
          from: 'mayor',
          to: 'human',
          created_at: '2026-05-30T10:00:00.000Z',
        }),
        mail({
          id: 'recent-other',
          from: 'mechanic',
          to: 'mayor',
          created_at: '2026-06-01T10:00:00.000Z',
        }),
      ],
      total: 3,
    }));
    setSupervisorApiForTests({ ...baseApi, listMail });

    const result = await listSupervisorMail(
      'inbox',
      'stephanie',
      operator,
      1000,
      '24h',
      Date.parse('2026-06-01T12:00:00.000Z'),
    );

    expect(result.items.map((m) => m.id)).toEqual(['recent-inbox']);
    expect(result.upstream_total).toBe(3);
    expect(result.upstream_fetched).toBe(3);
    expect(result.total).toBe(1);
  });

  it('loads a thread through the supervisor thread endpoint and sorts messages oldest first', async () => {
    const mailThread = vi.fn(async () => ({
      items: [
        mail({ id: 'new', created_at: '2026-06-01T10:01:00Z', thread_id: 'thread-1' }),
        mail({ id: 'old', created_at: '2026-06-01T10:00:00Z', thread_id: 'thread-1' }),
      ],
      total: 2,
    }));
    setSupervisorApiForTests({ ...baseApi, mailThread });

    const result = await fetchSupervisorMailThread('thread-1', 'stephanie', operator);

    expect(mailThread).toHaveBeenCalledWith('test-city', 'thread-1', { include_archived: true });
    expect(result.items.map((m) => m.id)).toEqual(['old', 'new']);
  });

  it('falls back to a direct supervisor list/filter when the thread endpoint is unavailable', async () => {
    const mailThread = vi.fn(async () => {
      throw new SupervisorApiError(404, 'not found', undefined);
    });
    const listMail = vi.fn(async () => ({
      items: [
        mail({ id: 'thread-hit', thread_id: 'thread-1' }),
        mail({ id: 'thread-miss', thread_id: 'thread-2' }),
      ],
      total: 2,
    }));
    setSupervisorApiForTests({ ...baseApi, listMail, mailThread });

    const result = await fetchSupervisorMailThread('thread-1', 'stephanie', operator);

    expect(mailThread).toHaveBeenCalledWith('test-city', 'thread-1', { include_archived: true });
    expect(listMail).toHaveBeenCalledWith('test-city', { limit: 100 });
    expect(result.items.map((m) => m.id)).toEqual(['thread-hit']);
  });

  it('merges read mail from the status=all list and reports the inbox mail already answered', async () => {
    const listMail = vi.fn(async (_city: string, query?: { limit?: number; status?: string }) =>
      query?.status === 'all'
        ? {
            items: [
              mail({ id: 'q', from: 'reviewer', to: 'human', thread_id: 't1' }),
              mail({ id: 'old-read', from: 'mayor', to: 'human', read: true, thread_id: 't3' }),
              mail({
                id: 'my-reply',
                from: 'human',
                to: 'reviewer',
                read: true,
                thread_id: 't1',
                created_at: '2026-06-01T10:05:00Z',
              }),
            ],
            total: 3,
          }
        : {
            items: [
              mail({ id: 'q', from: 'reviewer', to: 'human', thread_id: 't1' }),
              mail({ id: 'open', from: 'mayor', to: 'human', thread_id: 't2' }),
            ],
            total: 2,
          },
    );
    const mailThread = vi.fn();
    setSupervisorApiForTests({ ...baseApi, listMail, mailThread });

    const result = await listSupervisorMail('inbox', 'stephanie', operator);

    expect(listMail).toHaveBeenCalledWith('test-city', { limit: 100 });
    expect(listMail).toHaveBeenCalledWith('test-city', { limit: 100, status: 'all' });
    expect(result.items.map((m) => m.id).sort()).toEqual(['old-read', 'open', 'q']);
    expect(result.answered_ids).toEqual(['q']);
    // The status=all list was not truncated, so no thread reads were needed.
    expect(mailThread).not.toHaveBeenCalled();
  });

  it('reports the question mails of open human gates as awaiting, read or not (ca-wqgjg1)', async () => {
    const listMail = vi.fn(async () => ({
      items: [
        mail({
          id: 'decision',
          from: 'inbox__planner-x',
          to: 'human',
          read: true,
          thread_id: 't1',
        }),
        mail({ id: 'plain', from: 'mayor', to: 'human', read: true, thread_id: 't2' }),
      ],
      total: 2,
    }));
    const listBeads = vi.fn(async () => ({
      items: [
        { id: 'gate-1', status: 'open', metadata: { 'wait.mail': 'decision' } },
        { id: 'gate-2', status: 'open', metadata: { 'wait.kind': 'timer' } },
        { id: 'gate-3', status: 'closed', metadata: { 'wait.mail': 'plain' } },
      ],
      total: 3,
    }));
    setSupervisorApiForTests({
      ...baseApi,
      listMail,
      listBeads: listBeads as unknown as SupervisorApi['listBeads'],
    });

    const result = await listSupervisorMail('inbox', 'stephanie', operator);

    expect(listBeads).toHaveBeenCalledWith('test-city', {
      type: 'gate',
      status: 'open',
      limit: 1000,
    });
    expect(result.awaiting_ids).toEqual(['decision']);
  });

  it('leaves awaiting_ids out when the gate read fails, and skips it outside the inbox (ca-wqgjg1)', async () => {
    const listMail = vi.fn(async () => ({ items: [mail({ id: 'a' })], total: 1 }));
    const listBeads = vi.fn(async () => {
      throw new Error('boom');
    });
    setSupervisorApiForTests({
      ...baseApi,
      listMail,
      listBeads: listBeads as unknown as SupervisorApi['listBeads'],
    });

    const inbox = await listSupervisorMail('inbox', 'stephanie', operator);
    expect(inbox.items.map((m) => m.id)).toEqual(['a']);
    expect(inbox.awaiting_ids).toBeUndefined();

    listBeads.mockClear();
    const sent = await listSupervisorMail('sent', 'stephanie', operator);
    expect(sent.awaiting_ids).toBeUndefined();
    expect(listBeads).not.toHaveBeenCalled();
  });

  it('still lists unread mail when the status=all read fails', async () => {
    const listMail = vi.fn(async (_city: string, query?: { status?: string }) => {
      if (query?.status === 'all') throw new Error('boom');
      return { items: [mail({ id: 'open', thread_id: 't2' })], total: 1 };
    });
    setSupervisorApiForTests({ ...baseApi, listMail });

    const result = await listSupervisorMail('inbox', 'stephanie', operator);

    expect(result.items.map((m) => m.id)).toEqual(['open']);
    expect(result.answered_ids).toEqual([]);
  });

  it('reads the thread of unread mail older than a truncated status=all window', async () => {
    const recent = Array.from({ length: 100 }, (_, i) =>
      mail({
        id: `recent-${i}`,
        from: 'mechanic',
        to: 'mayor',
        created_at: `2026-06-02T10:${String(i % 60).padStart(2, '0')}:00Z`,
      }),
    );
    const listMail = vi.fn(async (_city: string, query?: { status?: string }) =>
      query?.status === 'all'
        ? { items: recent, total: 100 }
        : {
            items: [
              mail({ id: 'old-q', from: 'reviewer', to: 'human', thread_id: 't-old' }),
              mail({ id: 'firehose', from: 'polecat-3', to: 'human', thread_id: 't-fh' }),
            ],
            total: 2,
          },
    );
    const mailThread = vi.fn(async () => ({
      items: [
        mail({ id: 'old-q', from: 'reviewer', to: 'human', thread_id: 't-old' }),
        mail({
          id: 'old-reply',
          from: 'human',
          to: 'reviewer',
          thread_id: 't-old',
          created_at: '2026-06-01T11:00:00Z',
        }),
      ],
      total: 2,
    }));
    setSupervisorApiForTests({ ...baseApi, listMail, mailThread });

    const result = await listSupervisorMail('inbox', 'stephanie', operator);

    // Only the non-firehose candidate's thread is read.
    expect(mailThread).toHaveBeenCalledTimes(1);
    expect(mailThread).toHaveBeenCalledWith('test-city', 't-old');
    expect(result.answered_ids).toEqual(['old-q']);
  });
});

describe('answeredMailIds', () => {
  it('counts a later owner message in the same thread, or a direct reply, as answered', () => {
    const ids = answeredMailIds(
      [
        mail({ id: 'a', from: 'mayor', to: 'human', thread_id: 't1' }),
        mail({
          id: 'a-reply',
          from: 'human',
          to: 'mayor',
          thread_id: 't1',
          created_at: '2026-06-01T10:01:00Z',
        }),
        // A newer agent message after my reply still waits for an answer.
        mail({
          id: 'b',
          from: 'mayor',
          to: 'human',
          thread_id: 't1',
          created_at: '2026-06-01T10:02:00Z',
        }),
        mail({ id: 'c', from: 'reviewer', to: 'HUMAN', thread_id: 't2' }),
        mail({
          id: 'c-reply',
          from: 'Human',
          to: 'reviewer',
          reply_to: 'c',
          created_at: '2026-06-01T09:00:00Z',
        }),
        mail({ id: 'd', from: 'mechanic', to: 'human', thread_id: 't3' }),
      ],
      'human',
    );
    expect([...ids].sort()).toEqual(['a', 'c']);
  });

  it('compares timestamps by time, not by string', () => {
    const ids = answeredMailIds(
      [
        mail({
          id: 'a',
          from: 'mayor',
          to: 'human',
          thread_id: 't',
          created_at: '2026-06-01T10:00:00.5Z',
        }),
        mail({
          id: 'r',
          from: 'human',
          to: 'mayor',
          thread_id: 't',
          created_at: '2026-06-01T10:00:00Z',
        }),
      ],
      'human',
    );
    expect(ids.size).toBe(0);
  });
});

function mail(overrides: Partial<SupervisorMailItem>): SupervisorMailItem {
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
