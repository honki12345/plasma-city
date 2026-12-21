import { api } from '../api/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentResponse, SessionResponse } from 'gas-city-dashboard-shared/pc-supervisor';
import { setActiveCity } from '../api/cityBase';
import {
  createSupervisorApi,
  resetSupervisorApiForTests,
  setSupervisorApiForTests,
} from './client';
import { listAgentPendingInteractions, respondToAgentPendingInteraction } from './agentPending';

const sessions = Array.from(
  { length: 20 },
  (_, i) => ({ id: `s${i}`, session_name: `name${i}`, state: 'active' }) as SessionResponse,
);
const agents = sessions.map(
  (s) => ({ name: s.id, session: { name: s.session_name } }) as AgentResponse,
);
const pending = { kind: 'approval', request_id: 'r', prompt: 'Details', options: ['yes'] };
const entry = { kind: pending.kind, request_id: 'r', session_id: 's2' };
const fetcher = vi.fn(async (_input: RequestInfo | URL) =>
  Response.json({ items: [entry], total: 1 }),
);
const client = createSupervisorApi({ fetch: fetcher });
beforeEach(() => {
  setActiveCity('alpha');
  setSupervisorApiForTests(client);
  vi.spyOn(client, 'sessionPending').mockImplementation(async (_, id) =>
    id === 's2' ? { supported: true, pending } : { supported: true },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  resetSupervisorApiForTests();
});

it('shares identical reads only until settlement, separating state and city', async () => {
  await Promise.all([
    client.listSessions('a'),
    client.listSessions('a'),
    client.listSessions('a', 'all'),
    client.listSessions('b'),
  ]);
  expect(fetcher).toHaveBeenCalledTimes(3);
  fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(client.listSessions('a')).rejects.toThrow();
  await client.listSessions('a');
  expect(fetcher).toHaveBeenCalledTimes(5);
});
it('uses one aggregate and one detail for 20 sessions, preserving prompt and options', async () => {
  expect(await listAgentPendingInteractions(agents, sessions)).toEqual([
    { agentName: 's2', sessionName: 'name2', sessionId: 's2', pending },
  ]);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(client.sessionPending).toHaveBeenCalledTimes(1);
});
it('falls back on partial or unavailable aggregates', async () => {
  for (const response of [
    Response.json({ items: [], total: 0, partial: true }),
    new Response(null, { status: 404 }),
  ]) {
    fetcher.mockResolvedValueOnce(response);
    expect(await listAgentPendingInteractions(agents, sessions)).toHaveLength(1);
  }
  expect(client.sessionPending).toHaveBeenCalledTimes(40);
});
it('probes non-active candidates directly and never guesses ambiguous names', async () => {
  fetcher.mockResolvedValueOnce(Response.json({ items: [], total: 0 }));
  const rows = sessions.map((s) => (s.id === 's2' ? { ...s, state: 'draining' } : s));
  expect(await listAgentPendingInteractions(agents, rows)).toHaveLength(1);
  expect(
    await listAgentPendingInteractions(agents, [...rows, { ...rows[2]!, id: 'other' }]),
  ).toEqual([]);
});
it('stops detail fan-out on navigation', async () => {
  const result = listAgentPendingInteractions(agents, sessions);
  setActiveCity('beta');
  await expect(result).rejects.toThrow();
  expect(client.sessionPending).not.toHaveBeenCalled();
});

it('cancels one view without dropping the shared city read for another', async () => {
  const controller = new AbortController();
  const first = listAgentPendingInteractions(agents, sessions, 'alpha', controller.signal);
  const other = listAgentPendingInteractions(agents, sessions);
  controller.abort();
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  expect(await other).toHaveLength(1);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(client.sessionPending).toHaveBeenCalledOnce();
});
it('rechecks writable config and the full current request before posting', async () => {
  const config = vi.spyOn(api, 'config');
  const fresh = vi
    .spyOn(client, 'freshSessionPending')
    .mockResolvedValue({ supported: true, pending });
  const post = vi
    .spyOn(client, 'respondSession')
    .mockResolvedValue({} as Awaited<ReturnType<typeof client.respondSession>>);
  const respond = () =>
    respondToAgentPendingInteraction(
      'alpha',
      { agentName: 's2', sessionName: 'name2', sessionId: 's2', pending },
      { action: 'approve', request_id: 'r' },
    );
  config.mockResolvedValue({ cityName: 'alpha', readOnly: true } as Awaited<
    ReturnType<typeof api.config>
  >);
  await expect(respond()).rejects.toThrow();
  expect(client.sessionPending).not.toHaveBeenCalled();
  config.mockResolvedValue({ cityName: 'alpha', readOnly: false } as Awaited<
    ReturnType<typeof api.config>
  >);
  fresh.mockResolvedValueOnce({
    supported: true,
    pending: { ...pending, prompt: 'different' },
  });
  await expect(respond()).rejects.toThrow();
  expect(post).not.toHaveBeenCalled();
  await respond();
  expect(post).toHaveBeenCalledOnce();
  const switched = respond();
  setActiveCity('beta');
  setActiveCity('alpha');
  await expect(switched).rejects.toThrow();
  expect(post).toHaveBeenCalledOnce();
});

it('shares a whole page walk and flags cyclic cursor responses as incomplete', async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ items: [], total: 5, next_cursor: 'a' }))
    .mockResolvedValueOnce(Response.json({ items: [], total: 5, next_cursor: 'b' }))
    .mockResolvedValueOnce(Response.json({ items: [], total: 5, next_cursor: 'a' }));
  const local = createSupervisorApi({ fetch: read });
  const results = await Promise.all([local.listSessions('alpha'), local.listSessions('alpha')]);
  expect(results.every((result) => result.partial)).toBe(true);
  expect(read).toHaveBeenCalledTimes(3);
});
it('never joins an in-flight background detail for user validation or a new visit', async () => {
  const local = createSupervisorApi({ fetch: fetcher });
  const reads = [
    local.sessionPending('alpha', 's'),
    local.sessionPending('alpha', 's'),
    local.freshSessionPending!('alpha', 's'),
  ];
  setActiveCity('beta');
  setActiveCity('alpha');
  await Promise.all([...reads, local.sessionPending('alpha', 's')]);
  expect(fetcher).toHaveBeenCalledTimes(3);
});
