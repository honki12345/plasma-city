import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatApiError } from '../api/client';
import { MAIL_PRIORITY, MAIL_TAGS } from '../lib/ko/mail';
import { isInvalidMailTagError } from '../lib/mailTags';
import {
  EMPTY_THREAD_ATTRS,
  priorityOf,
  readMailThreadAttrs,
  requestMailAutoTags,
  tagCounts,
  updateMailThreadAttrs,
  withThreadAttrs,
  type MailPriority,
  type MailThreadAttrsSnapshot,
} from '../supervisor/mailThreadAttrs';

/** At most this many conversations per automatic-tag request. */
const AUTO_TAG_BATCH = 30;
/** While asked-for tags are still coming, re-read this often, this many times. */
const AUTO_TAG_POLL_MS = 20_000;
const AUTO_TAG_POLLS = 12;
/** How long the 「되돌리기」 notice stays. */
export const PRIORITY_UNDO_MS = 8_000;

export interface PriorityUndo {
  thread: string;
  prev: MailPriority;
  next: MailPriority;
  count: number;
}

/**
 * Conversation urgency and tags for the mail page (plasmacity ca-b69dn): reads them,
 * changes them optimistically, keeps the last urgency change for 「되돌리기」, and
 * asks the server to tag conversations it has not tagged yet (newest first).
 */
export function useMailThreadAttrs({
  readOnly,
  threadKeys,
}: {
  readOnly: boolean;
  /** Conversations on screen, newest first. */
  threadKeys: ReadonlyArray<string>;
}) {
  const [attrs, setAttrs] = useState<MailThreadAttrsSnapshot>(EMPTY_THREAD_ATTRS);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<PriorityUndo | null>(null);
  const attrsRef = useRef(attrs);
  attrsRef.current = attrs;

  const reload = useCallback(async () => {
    try {
      const snap = await readMailThreadAttrs();
      setAttrs(snap);
      setLoaded(true);
    } catch {
      // An older supervisor without the endpoint: the page works without them.
      setLoaded(true);
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  // Automatic tags: ask once per conversation per page visit; the server skips
  // conversations it already tagged and remembers failures.
  const askedRef = useRef<Set<string>>(new Set());
  const pollRef = useRef<{ timer: ReturnType<typeof setTimeout> | null; left: number }>({
    timer: null,
    left: 0,
  });
  const schedulePoll = useCallback(() => {
    const poll = pollRef.current;
    poll.left = AUTO_TAG_POLLS;
    if (poll.timer !== null) return;
    const tick = () => {
      poll.timer = null;
      if (poll.left <= 0) return;
      poll.left -= 1;
      void reload();
      poll.timer = setTimeout(tick, AUTO_TAG_POLL_MS);
    };
    poll.timer = setTimeout(tick, AUTO_TAG_POLL_MS);
  }, [reload]);
  useEffect(
    () => () => {
      const t = pollRef.current.timer;
      if (t !== null) clearTimeout(t);
    },
    [],
  );
  const keysSignature = threadKeys.join('\n');
  useEffect(() => {
    if (readOnly || !loaded) return;
    const want: string[] = [];
    for (const key of threadKeys) {
      if (askedRef.current.has(key)) continue;
      if (attrsRef.current.threads[key]?.auto_tagged === true) continue;
      want.push(key);
      if (want.length >= AUTO_TAG_BATCH) break;
    }
    if (want.length === 0) return;
    for (const k of want) askedRef.current.add(k);
    requestMailAutoTags(want)
      .then((queued) => {
        if (queued > 0) schedulePoll();
      })
      .catch(() => {
        // Not fatal: tags can be added by hand; the next visit asks again.
        for (const k of want) askedRef.current.delete(k);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keysSignature stands for threadKeys.
  }, [keysSignature, loaded, readOnly, schedulePoll]);

  const setPriority = useCallback(
    async (
      thread: string,
      next: MailPriority,
      count: number,
      opts: { undoable?: boolean } = {},
    ) => {
      if (readOnly) return;
      const before = attrsRef.current.threads[thread];
      const prev = priorityOf(before);
      if (prev === next) return;
      setError(null);
      setAttrs((s) =>
        withThreadAttrs(s, thread, { ...before, priority: next === 'normal' ? '' : next }),
      );
      try {
        const saved = await updateMailThreadAttrs(thread, { priority: next });
        setAttrs((s) => withThreadAttrs(s, thread, saved));
        if (opts.undoable !== false) setUndo({ thread, prev, next, count });
      } catch (err) {
        setAttrs((s) => withThreadAttrs(s, thread, before ?? {}));
        setError(formatApiError(err, MAIL_PRIORITY.failed));
      }
    },
    [readOnly],
  );

  const undoPriority = useCallback(async () => {
    const u = undo;
    if (u === null) return;
    setUndo(null);
    await setPriority(u.thread, u.prev, u.count, { undoable: false });
  }, [setPriority, undo]);

  useEffect(() => {
    if (undo === null) return;
    const t = setTimeout(() => setUndo(null), PRIORITY_UNDO_MS);
    return () => clearTimeout(t);
  }, [undo]);

  const toggleTag = useCallback(
    async (thread: string, tag: string, on: boolean) => {
      if (readOnly) return;
      const before = attrsRef.current.threads[thread];
      const current = before?.tags ?? [];
      setError(null);
      const nextTags = on
        ? [...current.filter((t) => t.toLowerCase() !== tag.toLowerCase()), tag]
        : current.filter((t) => t.toLowerCase() !== tag.toLowerCase());
      setAttrs((s) => withThreadAttrs(s, thread, { ...before, tags: nextTags }));
      try {
        const saved = await updateMailThreadAttrs(
          thread,
          on ? { addTags: [tag] } : { removeTags: [tag] },
        );
        setAttrs((s) => withThreadAttrs(s, thread, saved));
      } catch (err) {
        setAttrs((s) => withThreadAttrs(s, thread, before ?? {}));
        const msg = formatApiError(err, MAIL_TAGS.failed);
        setError(
          /too many tags/i.test(msg)
            ? MAIL_TAGS.tooMany
            : isInvalidMailTagError(msg)
              ? MAIL_TAGS.rule
              : msg,
        );
      }
    },
    [readOnly],
  );

  const counts = useMemo(() => tagCounts(attrs), [attrs]);

  return {
    attrs,
    counts,
    error,
    reload,
    setPriority,
    toggleTag,
    undo,
    undoPriority,
    dismissUndo: () => setUndo(null),
  };
}
