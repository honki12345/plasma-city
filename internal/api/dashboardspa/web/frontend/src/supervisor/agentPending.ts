import type {
  AgentResponse,
  PendingInteraction,
  RespondSessionResponse,
  SessionRespondInputBody,
  SessionResponse,
} from 'gas-city-dashboard-shared/pc-supervisor';
import { api } from '../api/client';
import { activeCityOrThrow, cityVisit, getActiveCity } from '../api/cityBase';
import { supervisorApi } from './client';

export interface AgentPendingInteraction {
  agentName: string;
  sessionId: string;
  sessionName: string;
  pending: PendingInteraction;
}

/** Use the city index only as a negative filter: it lacks prompts/options. */
export async function listAgentPendingInteractions(
  agents: readonly AgentResponse[],
  sessions: readonly SessionResponse[],
  cityName = activeCityOrThrow('list agent pending interactions'),
  signal?: AbortSignal,
): Promise<AgentPendingInteraction[]> {
  const visit = cityVisit();
  const check = () => {
    signal?.throwIfAborted();
    if (cityVisit() !== visit || getActiveCity() !== cityName)
      throw new DOMException('City changed', 'AbortError');
  };
  check();
  const byName = new Map<string, SessionResponse | null>();
  for (const session of sessions) {
    const name = session.session_name;
    if (!name || !session.id) continue;
    const prior = byName.get(name);
    byName.set(name, prior === undefined || prior?.id === session.id ? session : null);
  }
  const candidates = agents.flatMap((agent) => {
    const sessionName = agent.session?.name;
    if (!sessionName) return [];
    const session = byName.get(sessionName);
    if (!session) return [];
    return [{ agentName: agent.name, sessionId: session.id, sessionName, state: session.state }];
  });
  const client = supervisorApi();
  let index: Set<string> | undefined;
  // The aggregate probes active and legacy empty-state sessions only. An old
  // server, a failed probe or a truncated response cannot establish absence.
  if (client.cityPending && candidates.filter((c) => c.state === 'active').length > 1) {
    try {
      const page = await client.cityPending(cityName);
      if (
        !page.partial &&
        !page.partial_errors?.length &&
        !page.next_cursor &&
        Array.isArray(page.items) &&
        page.total === page.items.length &&
        page.items.every((item) => typeof item.session_id === 'string' && item.session_id)
      ) {
        index = new Set(page.items.map((item) => item.session_id));
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
      // Fall through to the original per-session contract.
    }
    check();
  }
  const ids = [
    ...new Set(
      candidates
        .filter((c) => c.state !== 'active' || !index || index.has(c.sessionId))
        .map((c) => c.sessionId),
    ),
  ];
  const details = new Map<string, PendingInteraction>();
  // Bound compatibility fallback fan-out, even on older supervisors.
  let next = 0;
  async function worker() {
    while (next < ids.length) {
      check();
      const id = ids[next++]!;
      const response = await client.sessionPending(cityName, id);
      if (response.pending) details.set(id, response.pending);
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, ids.length) }, worker));
  check();
  return candidates.flatMap(({ agentName, sessionId, sessionName }) => {
    const pending = details.get(sessionId);
    return pending ? [{ agentName, sessionId, sessionName, pending }] : [];
  });
}

/** Recheck permission and the exact interaction, never via the shared index. */
export async function respondToAgentPendingInteraction(
  cityName: string,
  interaction: AgentPendingInteraction,
  body: SessionRespondInputBody,
): Promise<RespondSessionResponse> {
  const visit = cityVisit();
  const { sessionId, pending } = interaction;
  const stale = new Error(
    '승인 요청이 변경되었거나 응답 권한이 없습니다. 새로고침 후 다시 확인하세요.',
  );
  if (getActiveCity() !== cityName || !pending.request_id || body.request_id !== pending.request_id)
    throw stale;
  const config = await api.config();
  if (
    cityVisit() !== visit ||
    config.cityName !== cityName ||
    config.readOnly !== false ||
    getActiveCity() !== cityName
  )
    throw stale;
  const client = supervisorApi();
  const latest = await (client.freshSessionPending ?? client.sessionPending)(cityName, sessionId);
  if (
    getActiveCity() !== cityName ||
    visit !== cityVisit() ||
    !latest.supported ||
    !latest.pending ||
    latest.pending.request_id !== pending.request_id ||
    latest.pending.kind !== pending.kind ||
    latest.pending.prompt !== pending.prompt ||
    JSON.stringify(latest.pending.options) !== JSON.stringify(pending.options) ||
    JSON.stringify(latest.pending.metadata) !== JSON.stringify(pending.metadata)
  )
    throw stale;
  return client.respondSession(cityName, sessionId, body);
}

export function attachCommand(agentName: string): string {
  return `pc agent attach ${shellToken(agentName)}`;
}

function shellToken(value: string): string {
  if (/^[A-Za-z0-9_./:-]+$/.test(value)) return value;
  return `'${value.replaceAll("'", "'\\''")}'`;
}
