import type { MailThreadAttrs } from 'gas-city-dashboard-shared/pc-supervisor';
import { activeCityOrThrow } from '../api/cityBase';
import { supervisorApi } from './client';

/**
 * Urgency and topic tags per mail conversation (plasmacity ca-b69dn · 「안 B」).
 * They belong to the conversation (thread), not to one mail, so the replies and
 * the next mails of the same conversation show them too. A conversation is
 * keyed like the list groups rows: `mailThreadKey` (thread_id or mail:<id>).
 */

export type MailPriority = 'urgent' | 'high' | 'normal' | 'low';

/** Top to bottom: the order of the list's bands and of the menu. */
export const MAIL_PRIORITIES: ReadonlyArray<MailPriority> = ['urgent', 'high', 'normal', 'low'];

export type ThreadAttrs = MailThreadAttrs;

export interface MailThreadAttrsSnapshot {
  threads: Readonly<Record<string, ThreadAttrs>>;
  /** Every tag name in use, most used first. */
  tags: ReadonlyArray<string>;
}

export const EMPTY_THREAD_ATTRS: MailThreadAttrsSnapshot = { threads: {}, tags: [] };

/** The stored priority as one of the four levels (empty / unknown = normal). */
export function priorityOf(attrs: ThreadAttrs | undefined): MailPriority {
  const p = attrs?.priority ?? '';
  return p === 'urgent' || p === 'high' || p === 'low' ? p : 'normal';
}

export function tagsOf(attrs: ThreadAttrs | undefined): ReadonlyArray<string> {
  return attrs?.tags ?? [];
}

export function priorityRank(p: MailPriority): number {
  return MAIL_PRIORITIES.indexOf(p);
}

/** Keyboard digits 1–4 → level (Linear: P then 1–4). */
export function priorityFromDigit(key: string): MailPriority | null {
  const i = Number(key) - 1;
  return Number.isInteger(i) && i >= 0 && i < MAIL_PRIORITIES.length
    ? (MAIL_PRIORITIES[i] ?? null)
    : null;
}

export async function readMailThreadAttrs(): Promise<MailThreadAttrsSnapshot> {
  const out = await supervisorApi().mailThreadAttrs(activeCityOrThrow('read mail thread attrs'));
  return { threads: out.threads ?? {}, tags: out.tags ?? [] };
}

export interface ThreadAttrsChange {
  priority?: MailPriority;
  addTags?: ReadonlyArray<string>;
  removeTags?: ReadonlyArray<string>;
}

export async function updateMailThreadAttrs(
  thread: string,
  change: ThreadAttrsChange,
): Promise<ThreadAttrs> {
  const out = await supervisorApi().updateMailThreadAttrs(
    activeCityOrThrow('update mail thread attrs'),
    {
      thread,
      ...(change.priority === undefined ? {} : { priority: change.priority }),
      ...(change.addTags === undefined || change.addTags.length === 0
        ? {}
        : { add_tags: [...change.addTags] }),
      ...(change.removeTags === undefined || change.removeTags.length === 0
        ? {}
        : { remove_tags: [...change.removeTags] }),
    },
  );
  return out.attrs;
}

/** Ask for automatic topic tags; they show up on a later read. */
export async function requestMailAutoTags(threads: ReadonlyArray<string>): Promise<number> {
  if (threads.length === 0) return 0;
  const out = await supervisorApi().autoTagMailThreads(
    activeCityOrThrow('auto-tag mail threads'),
    [...threads].slice(0, 50),
  );
  return out.queued;
}

/** The same snapshot with one conversation replaced (optimistic update). */
export function withThreadAttrs(
  snap: MailThreadAttrsSnapshot,
  thread: string,
  attrs: ThreadAttrs,
): MailThreadAttrsSnapshot {
  const threads = { ...snap.threads, [thread]: attrs };
  const tags = [...snap.tags];
  for (const t of attrs.tags ?? []) {
    if (!tags.some((x) => x.toLowerCase() === t.toLowerCase())) tags.push(t);
  }
  return { threads, tags };
}

/** How many conversations carry each tag (for the picker). */
export function tagCounts(snap: MailThreadAttrsSnapshot): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const a of Object.values(snap.threads)) {
    for (const t of a.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return counts;
}
