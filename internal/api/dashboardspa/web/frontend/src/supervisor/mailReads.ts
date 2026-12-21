import { isPoolWorkerSender } from 'gas-city-dashboard-shared';
import type { MailListBody, Message } from 'gas-city-dashboard-shared/pc-supervisor';
import { activeCityOrThrow } from '../api/cityBase';
import { SupervisorApiError, supervisorApi } from './client';

/**
 * Operator identity needed to resolve which mailbox a viewing alias maps to
 * (plasmacity-dashboard-bhvn). The operator's mail is addressed to/from the WIRE
 * alias, not the display name, so the inbox/sent filter swaps the display alias
 * for the wire alias. `OperatorConfig` from OperatorConfigContext is structurally
 * compatible, so callers pass it directly without a downward UI-layer import.
 */
export interface MailOperatorIdentity {
  readonly operatorAlias: string;
  readonly operatorWireAlias: string;
}

export const MAIL_HISTORY_LIMITS = [100, 500, 1000] as const;
export type MailHistoryLimit = (typeof MAIL_HISTORY_LIMITS)[number];
export const DEFAULT_MAIL_HISTORY_LIMIT: MailHistoryLimit = 100;
export const MAIL_HISTORY_WINDOWS = ['24h', '7d', 'all'] as const;
export type MailHistoryWindow = (typeof MAIL_HISTORY_WINDOWS)[number];
export const DEFAULT_MAIL_HISTORY_WINDOW: MailHistoryWindow = 'all';

const MAIL_WINDOW_MS: Record<Exclude<MailHistoryWindow, 'all'>, number> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
};

export type SupervisorMailItem = Message;
/**
 * inbox: mail to the viewed mailbox that is not archived · sent: mail from it ·
 * archived: mail to it that was archived (read-only — archiving is one-way) ·
 * all: every open mail of every mailbox (agent detail, alias discovery).
 */
export type SupervisorMailBox = 'inbox' | 'sent' | 'archived' | 'all';

export type SupervisorMailList = Omit<MailListBody, 'items'> & {
  items: SupervisorMailItem[];
  upstream_total?: number;
  upstream_fetched?: number;
  fetch_limit?: number;
  /**
   * Ids of inbox messages the mailbox owner has already answered: a later
   * message from the owner sits in the same thread (or replies to it directly).
   * Only computed for the inbox box. The default "to answer" view hides these.
   */
  answered_ids?: string[];
  /**
   * Ids of inbox messages a person still has to answer: the question mail of an
   * open human gate (gate metadata `wait.mail`). They stay in 「답할 메일만」 even
   * when marked read, until the gate is resolved (ca-wqgjg1). Only computed for
   * the inbox box; missing when the gate read failed.
   */
  awaiting_ids?: string[];
  /**
   * Messages per thread among everything this read saw (both directions, every
   * box), so the list can show one row per conversation with its mail count.
   */
  thread_counts?: Record<string, number>;
};

/** At most this many thread reads per list read when checking older unread mail. */
const MAX_ANSWERED_THREAD_LOOKUPS = 20;

export async function listSupervisorMail(
  box: SupervisorMailBox,
  alias: string,
  operator: MailOperatorIdentity,
  limit: MailHistoryLimit = DEFAULT_MAIL_HISTORY_LIMIT,
  window: MailHistoryWindow = DEFAULT_MAIL_HISTORY_WINDOW,
  nowMs: number = Date.now(),
): Promise<SupervisorMailList> {
  const cityName = activeCityOrThrow('list supervisor mail');
  const api = supervisorApi();
  if (box === 'archived') return listArchivedMail(cityName, alias, operator, limit, window, nowMs);
  // The default read returns unread mail only. Read mail (including the
  // operator's own replies once the agent has read them) comes from the same
  // list with status=all, so the read chip, the sent box, and the "already
  // answered" check can see it. That second read is best-effort: when it
  // fails the unread inbox still works as before.
  const [mailList, history, awaitingIds] = await Promise.all([
    api.listMail(cityName, { limit }),
    api.listMail(cityName, { limit, status: 'all' }).catch(() => null),
    box === 'inbox' ? openGateMailIds(cityName) : Promise.resolve(null),
  ]);
  const unreadItems = mailList.items ?? [];
  const historyItems = history?.items ?? [];
  const rawItems = dedupeById([...unreadItems, ...historyItems]);
  const owner = supervisorMailAlias(alias, operator);
  const filtered = filterByClockWindow(filterByBox(rawItems, box, alias, operator), window, nowMs);
  filtered.sort(sortNewestFirst);
  const answeredIds =
    box === 'inbox'
      ? await findAnsweredMail(
          cityName,
          rawItems,
          filtered,
          owner,
          historyWindowStart(history, limit),
        )
      : undefined;
  return {
    ...mailList,
    ...(history?.partial === true ? { partial: true } : {}),
    items: filtered,
    total: filtered.length,
    upstream_total: rawItems.length,
    upstream_fetched: rawItems.length,
    fetch_limit: limit,
    ...(answeredIds === undefined ? {} : { answered_ids: [...answeredIds] }),
    ...(awaitingIds === null ? {} : { awaiting_ids: [...awaitingIds] }),
    thread_counts: threadCounts(rawItems),
  };
}

/** Gate bead metadata key naming the question mail a human gate waits on (card-thread.sh ask). */
export const GATE_WAIT_MAIL_META_KEY = 'wait.mail';
const OPEN_GATE_READ_LIMIT = 1000;

/**
 * Question mails of the open human gates (ca-wqgjg1): one bead read of open
 * gates, their `wait.mail`. A decision mail that someone (or an agent's
 * `pc mail read`) marked read is still waiting for the person while its gate is
 * open. Best-effort: null when the read fails, then the inbox works as before.
 */
async function openGateMailIds(cityName: string): Promise<Set<string> | null> {
  try {
    const gates = await supervisorApi().listBeads(cityName, {
      type: 'gate',
      status: 'open',
      limit: OPEN_GATE_READ_LIMIT,
    });
    const ids = new Set<string>();
    for (const gate of gates?.items ?? []) {
      if (gate.status === 'closed') continue;
      const mailId = gate.metadata?.[GATE_WAIT_MAIL_META_KEY]?.trim() ?? '';
      if (mailId !== '') ids.add(mailId);
    }
    return ids;
  } catch {
    return null;
  }
}

/**
 * The archive box: mail the viewed mailbox archived, read from the server's
 * status=archived list scoped to that mailbox. Archived mail is read-only, so
 * there is no unread / answered bookkeeping here.
 */
async function listArchivedMail(
  cityName: string,
  alias: string,
  operator: MailOperatorIdentity,
  limit: MailHistoryLimit,
  window: MailHistoryWindow,
  nowMs: number,
): Promise<SupervisorMailList> {
  const owner = supervisorMailAlias(alias, operator);
  const mailList = await supervisorApi().listMail(cityName, {
    limit,
    status: 'archived',
    agent: owner,
  });
  const rawItems = dedupeById(mailList.items ?? []).map((m) =>
    m.archived === true ? m : { ...m, archived: true },
  );
  const filtered = filterByClockWindow(rawItems, window, nowMs);
  filtered.sort(sortNewestFirst);
  return {
    ...mailList,
    items: filtered,
    total: filtered.length,
    upstream_total: rawItems.length,
    upstream_fetched: rawItems.length,
    fetch_limit: limit,
    thread_counts: threadCounts(rawItems),
  };
}

/** Messages per thread_id (a message without one is its own one-mail thread). */
export function threadCounts(items: ReadonlyArray<SupervisorMailItem>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const m of items) {
    const key = mailThreadKey(m);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/** The conversation a message belongs to: its thread_id, or the message itself. */
export function mailThreadKey(m: Pick<SupervisorMailItem, 'id' | 'thread_id'>): string {
  return m.thread_id && m.thread_id.length > 0 ? m.thread_id : `mail:${m.id}`;
}

/**
 * Inbox messages (addressed to `owner`) that `owner` has already answered:
 * the owner sent a message in the same thread after it, or replied to it
 * directly. Pure over the messages it is given.
 */
export function answeredMailIds(
  items: ReadonlyArray<SupervisorMailItem>,
  owner: string,
): Set<string> {
  const me = owner.toLowerCase();
  const lastReplyMs = new Map<string, number>();
  const repliedTo = new Set<string>();
  for (const m of items) {
    if (m.from.toLowerCase() !== me) continue;
    if (m.reply_to) repliedTo.add(m.reply_to);
    if (!m.thread_id) continue;
    const at = timeMs(m.created_at);
    const prev = lastReplyMs.get(m.thread_id);
    if (prev === undefined || at > prev) lastReplyMs.set(m.thread_id, at);
  }
  const answered = new Set<string>();
  for (const m of items) {
    if (m.to.toLowerCase() !== me || m.from.toLowerCase() === me) continue;
    if (repliedTo.has(m.id)) {
      answered.add(m.id);
      continue;
    }
    const last = m.thread_id ? lastReplyMs.get(m.thread_id) : undefined;
    if (last !== undefined && last > timeMs(m.created_at)) answered.add(m.id);
  }
  return answered;
}

/**
 * Oldest timestamp the status=all read still covers, or null when no thread
 * reads are needed: that read returned everything (fewer rows than the limit,
 * so every reply newer than an unread message is already in hand) or it failed
 * (then the inbox degrades to the plain unread view).
 */
function historyWindowStart(history: MailListBody | null, limit: number): number | null {
  if (history === null) return null;
  const items = history.items ?? [];
  if (items.length < limit) return null;
  let oldest = Number.POSITIVE_INFINITY;
  for (const m of items) oldest = Math.min(oldest, timeMs(m.created_at));
  return oldest;
}

async function findAnsweredMail(
  cityName: string,
  known: ReadonlyArray<SupervisorMailItem>,
  inbox: ReadonlyArray<SupervisorMailItem>,
  owner: string,
  windowStartMs: number | null,
): Promise<Set<string>> {
  const answered = answeredMailIds(known, owner);
  if (windowStartMs === null) return answered;
  // Unread mail older than the status=all window may have an answer the list
  // did not return. Read those threads (existing thread endpoint), bounded.
  const threadIds: string[] = [];
  for (const m of inbox) {
    if (m.read || answered.has(m.id) || !m.thread_id || isPoolWorkerSender(m.from)) continue;
    if (timeMs(m.created_at) >= windowStartMs) continue;
    if (threadIds.includes(m.thread_id)) continue;
    threadIds.push(m.thread_id);
    if (threadIds.length >= MAX_ANSWERED_THREAD_LOOKUPS) break;
  }
  if (threadIds.length === 0) return answered;
  const threads = await Promise.allSettled(
    threadIds.map((id) => supervisorApi().mailThread(cityName, id)),
  );
  const extra: SupervisorMailItem[] = [];
  for (const t of threads) {
    if (t.status === 'fulfilled') extra.push(...(t.value.items ?? []));
  }
  for (const id of answeredMailIds(dedupeById([...inbox, ...extra]), owner)) answered.add(id);
  return answered;
}

function timeMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Reads the whole conversation for the opened-mail panel: archived (answered)
 * messages stay in it, marked `archived`, so earlier replies keep stacking up
 * instead of dropping out when an agent archives them.
 */
export async function fetchSupervisorMailThread(
  threadId: string,
  alias: string,
  operator: MailOperatorIdentity,
  limit: MailHistoryLimit = DEFAULT_MAIL_HISTORY_LIMIT,
): Promise<SupervisorMailList> {
  const cityName = activeCityOrThrow('fetch supervisor mail thread');
  try {
    const thread = await supervisorApi().mailThread(cityName, threadId, {
      include_archived: true,
    });
    return normalizeThread(thread);
  } catch (err) {
    if (!(err instanceof SupervisorApiError) || err.status !== 404) throw err;
    const mailList = await listSupervisorMail('all', alias, operator, limit);
    const items = mailList.items.filter((mail) => mail.thread_id === threadId);
    return normalizeThread({
      ...mailList,
      items,
      total: items.length,
    });
  }
}

function normalizeThread(mailList: MailListBody): SupervisorMailList {
  const items = dedupeById(mailList.items ?? []).sort(sortOldestFirst);
  return {
    ...mailList,
    items,
    total: items.length,
  };
}

function filterByBox(
  items: ReadonlyArray<SupervisorMailItem>,
  box: SupervisorMailBox,
  alias: string,
  operator: MailOperatorIdentity,
): SupervisorMailItem[] {
  const resolvedAlias = supervisorMailAlias(alias, operator);
  if (box === 'all' || box === 'archived') return [...items];
  if (box === 'inbox') {
    return items.filter((mail) => mail.to.toLowerCase() === resolvedAlias);
  }
  return items.filter((mail) => mail.from.toLowerCase() === resolvedAlias);
}

function filterByClockWindow(
  items: ReadonlyArray<SupervisorMailItem>,
  window: MailHistoryWindow,
  nowMs: number,
): SupervisorMailItem[] {
  if (window === 'all') return [...items];
  const cutoffMs = nowMs - MAIL_WINDOW_MS[window];
  return items.filter((mail) => {
    const createdMs = Date.parse(mail.created_at);
    return Number.isFinite(createdMs) && createdMs >= cutoffMs;
  });
}

/** The mailbox (wire alias, lower-case) a viewing alias reads. */
export function supervisorMailAlias(alias: string, operator: MailOperatorIdentity): string {
  const lower = alias.toLowerCase();
  // The operator's display alias and the legacy `user`/`human` labels all read
  // the one operator mailbox (the wire alias), the same one the nav badge counts.
  if (lower === operator.operatorAlias.toLowerCase() || lower === 'user' || lower === 'human') {
    return operator.operatorWireAlias.toLowerCase();
  }
  return lower;
}

function dedupeById(items: ReadonlyArray<SupervisorMailItem>): SupervisorMailItem[] {
  const seen = new Set<string>();
  const deduped: SupervisorMailItem[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    deduped.push(item);
  }
  return deduped;
}

function sortNewestFirst(a: SupervisorMailItem, b: SupervisorMailItem): number {
  return b.created_at.localeCompare(a.created_at);
}

function sortOldestFirst(a: SupervisorMailItem, b: SupervisorMailItem): number {
  return a.created_at.localeCompare(b.created_at);
}
